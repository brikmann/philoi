import { Ionicons } from '@expo/vector-icons';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Image } from 'expo-image';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { agoraPhotoUrl, fetchAgoraFeed } from '@/lib/api/agora';
import { fetchPresence, type FriendOnMap, type LivePlace } from '@/lib/api/presence';
import { supabase } from '@/lib/supabase';
import type { AgoraItem } from '@/types/database';

import { V2, V2_CATEGORY, V2_CATEGORY_LABEL, V2_EMBER_GRADIENT, V2_LABEL } from '../tokens';
import { UsualBusyStrip } from './usual-busy-strip';

// THE PLACE SHEET (FIX-E). Tap a pin or a live-places row → this. Top to bottom: category, the big
// live count, Friends here, what they're doing, recent posts tagged here, then the two full-width
// actions: Lock in here (→ /lockin with the place pre-filled) and Post from here (→ the composer
// with the spot tagged). No Directions here, on purpose: a place sheet is about being there, and
// directions belong to a person's card.
//
// PRIVACY. Only friends (friends_on_map: accepted, live, not ghosted, unblocked) are ever shown as
// people. Everyone else is the aggregate place_live_counts number, which is NULL under 8 and must
// never be painted as a number then. The activity breakdown is computed from the friends here only,
// and says so, so it can't single out a stranger.

const db = supabase as unknown as SupabaseClient;

type Breakdown = { lockedIn: number; topProgram: string | null };

async function fetchBreakdown(friends: FriendOnMap[]): Promise<Breakdown> {
  if (friends.length === 0) return { lockedIn: 0, topProgram: null };
  const [presence, programName] = await Promise.all([
    fetchPresence(friends.map((f) => f.user_id)).catch(() => []),
    (async () => {
      const tally = new Map<string, number>();
      for (const f of friends) if (f.program_id) tally.set(f.program_id, (tally.get(f.program_id) ?? 0) + 1);
      const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
      if (!top) return null;
      const { data } = await db.from('programs').select('name').eq('id', top[0]).maybeSingle();
      return (data?.name as string | undefined) ?? null;
    })().catch(() => null),
  ]);
  return { lockedIn: presence.filter((p) => p.locked_in).length, topProgram: programName };
}

/** Posts tagged at this venue, from the first page of the feed you can already see. */
async function fetchPlacePosts(placeId: string): Promise<AgoraItem[]> {
  const items = (await fetchAgoraFeed('all', null, 60)).filter((i) => i.item_type === 'post');
  if (items.length === 0) return [];
  const { data, error } = await db.rpc('get_agora_post_meta', { p_post_ids: items.map((i) => i.id) });
  if (error || !data) return [];
  const here = new Set(
    (data as { post_id: string; place_id: string | null }[]).filter((r) => r.place_id === placeId).map((r) => r.post_id)
  );
  return items.filter((i) => here.has(i.id)).slice(0, 8);
}

export function PlaceSheet({
  place,
  friends,
  verified,
  here: imHere = false,
  onClose,
  onFriendPress,
}: {
  place: LivePlace | null;
  /** friends_on_map, all venues — filtered to this one here. */
  friends: FriendOnMap[];
  verified: boolean;
  /** Auto check-in has me at this venue: "● you're here" (mock 3). */
  here?: boolean;
  onClose: () => void;
  onFriendPress: (f: FriendOnMap, here: FriendOnMap[]) => void;
}) {
  const router = useRouter();
  const placeId = place?.place_id ?? null;
  const here = placeId ? friends.filter((f) => f.place_id === placeId) : [];
  const hereKey = here.map((f) => f.user_id).join(',');

  // Keyed by place so a swap never paints the last venue's numbers.
  const [breakdown, setBreakdown] = useState<{ key: string; v: Breakdown } | null>(null);
  const [posts, setPosts] = useState<{ id: string; v: AgoraItem[] } | null>(null);

  useEffect(() => {
    if (!placeId) return;
    let alive = true;
    const key = `${placeId}|${hereKey}`;
    fetchBreakdown(friends.filter((f) => f.place_id === placeId)).then((v) => {
      if (alive) setBreakdown({ key, v });
    });
    return () => {
      alive = false;
    };
    // `friends` is read through hereKey: a refresh that returns the same people must not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeId, hereKey]);

  useEffect(() => {
    if (!placeId) return;
    let alive = true;
    fetchPlacePosts(placeId)
      .then((v) => alive && setPosts({ id: placeId, v }))
      .catch(() => alive && setPosts({ id: placeId, v: [] }));
    return () => {
      alive = false;
    };
  }, [placeId]);

  if (!place) return null;
  const tint = V2_CATEGORY[place.category];
  const b = breakdown && breakdown.key === `${place.place_id}|${hereKey}` ? breakdown.v : null;
  const recent = posts && posts.id === place.place_id ? posts.v : null;
  const others = place.live_count != null ? Math.max(0, place.live_count - here.length) : null;

  const lockInHere = () => {
    onClose();
    router.push({
      pathname: '/lock-in',
      params: { place: place.place_id, placeName: place.name, placeCategory: place.category },
    });
  };
  const postFromHere = () => {
    onClose();
    // Wave 1 owns the composer and is settling which route is the one composer; /compose is the
    // v2 (+). It reads `place` to pre-tag the spot (set_agora_post_meta after create).
    router.push({ pathname: '/compose', params: { place: place.place_id, placeName: place.name } });
  };

  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.grabBar} />
        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {/* category + name */}
          <View style={styles.catRow}>
            <View style={[styles.catDot, { backgroundColor: tint }]} />
            <Text style={[styles.catText, { color: tint }]}>{V2_CATEGORY_LABEL[place.category]}</Text>
            {imHere ? (
              <View style={styles.hereTag}>
                <View style={styles.hereDot} />
                <Text style={styles.hereText}>you&apos;re here</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.name} numberOfLines={2}>
            {place.name}
          </Text>

          {/* the big live count — a number only at 8+ (0308's privacy floor: a small venue must never
              reveal that exactly one person is there). Below it: "Under 8", which is true for 0–7 and
              singles no one out. It used to say "Quiet", which read as "empty / not registering" to a
              tester standing in the spot with a friend. */}
          <View style={styles.countRow}>
            {place.live_count != null ? (
              <>
                <Text style={[styles.count, { color: tint }]}>{place.live_count}</Text>
                <Text style={styles.countLabel}>here now</Text>
              </>
            ) : (
              <>
                <Text style={[styles.countQuiet, { color: tint }]}>Under 8</Text>
                <Text style={styles.countLabel} numberOfLines={2}>
                  {imHere ? 'here now, you included' : 'here now'} · exact counts start at 8 so no one is singled out
                </Text>
              </>
            )}
            {place.level === 'busy' ? (
              <View style={[styles.busy, { borderColor: tint }]}>
                <Text style={[styles.busyText, { color: tint }]}>Busy</Text>
              </View>
            ) : null}
          </View>

          {/* usually busy (CORE-1 §C, mock 10) — renders nothing until the place has 8 weeks of data */}
          <UsualBusyStrip placeId={place.place_id} tint={tint} />

          {/* friends here */}
          <Text style={[V2_LABEL, styles.section]}>Friends here</Text>
          {!verified ? (
            <Text style={styles.quiet}>Verify your campus email to see friends here.</Text>
          ) : here.length === 0 ? (
            <Text style={styles.quiet}>None of your friends are checked in here.</Text>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.friends}>
              {here.map((f) => (
                <Pressable
                  key={f.user_id}
                  onPress={() => onFriendPress(f, here)}
                  style={styles.friend}
                  accessibilityRole="button"
                  accessibilityLabel={`${f.display_name}, open card`}>
                  <View style={[styles.friendRing, { borderColor: tint }]}>
                    <MatchAvatar name={f.display_name} avatarUrl={f.avatar_url} size={46} live />
                  </View>
                  <Text style={styles.friendName} numberOfLines={1}>
                    {f.display_name.split(/\s+/)[0]}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
          {others != null && others > 0 ? (
            <Text style={styles.others}>
              + {others} {others === 1 ? 'other' : 'others'} on campus here
            </Text>
          ) : null}

          {/* what's happening — friends only */}
          {here.length > 0 ? (
            <>
              <Text style={[V2_LABEL, styles.section]}>Among your friends here</Text>
              <View style={styles.tiles}>
                <View style={styles.tile}>
                  <Text style={styles.tileValue}>{b ? b.lockedIn : '–'}</Text>
                  <Text style={styles.tileLabel}>locked in</Text>
                </View>
                <View style={styles.tile}>
                  <Text style={styles.tileValue}>{here.length}</Text>
                  <Text style={styles.tileLabel}>{here.length === 1 ? 'friend here' : 'friends here'}</Text>
                </View>
                <View style={[styles.tile, { flex: 1.4 }]}>
                  <Text style={styles.tileValue} numberOfLines={1}>
                    {b?.topProgram ?? '–'}
                  </Text>
                  <Text style={styles.tileLabel}>top program</Text>
                </View>
              </View>
            </>
          ) : null}

          {/* recent posts tagged here */}
          {recent && recent.length > 0 ? (
            <>
              <Text style={[V2_LABEL, styles.section]}>Posted from here</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.posts}>
                {recent.map((p) => {
                  const photo = agoraPhotoUrl(p.photo_path);
                  return (
                    <Pressable
                      key={p.id}
                      style={styles.post}
                      accessibilityRole="button"
                      accessibilityLabel={`Post by ${p.display_name}`}
                      onPress={() => {
                        onClose();
                        router.push({ pathname: '/agora/[id]', params: { id: p.id } });
                      }}>
                      {photo ? (
                        <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" />
                      ) : (
                        <Text style={styles.postBody} numberOfLines={4}>
                          {p.body ?? ''}
                        </Text>
                      )}
                      <View style={styles.postBy}>
                        <Text style={styles.postByText} numberOfLines={1}>
                          {p.display_name}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          ) : null}

          {/* the two actions */}
          <Pressable onPress={lockInHere} accessibilityRole="button" accessibilityLabel={`Lock in at ${place.name}`} style={styles.ctaWrap}>
            <LinearGradient colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.cta}>
              <Ionicons name="flame" size={18} color={V2.ctaInk} />
              <Text style={styles.ctaText}>Lock in here</Text>
            </LinearGradient>
          </Pressable>
          <Pressable onPress={postFromHere} accessibilityRole="button" accessibilityLabel={`Post from ${place.name}`} style={styles.secondary}>
            <Ionicons name="create-outline" size={17} color={V2.ink} />
            <Text style={styles.secondaryText}>Post from here</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,3,12,0.55)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '82%',
    backgroundColor: V2.cardSolid,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: V2.line,
  },
  grabBar: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginTop: 8 },
  body: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 16 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  catDot: { width: 8, height: 8, borderRadius: 4 },
  hereTag: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 6 },
  hereDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#35d07f' },
  hereText: { color: '#35d07f', fontSize: 11, fontWeight: '800' },
  catText: { fontSize: 11, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  name: { color: V2.ink, fontSize: 24, fontWeight: '900', marginTop: 4, letterSpacing: -0.3 },
  countRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6 },
  count: { fontSize: 44, fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  countQuiet: { fontSize: 30, fontWeight: '900' },
  countLabel: { color: V2.dim, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  busy: { marginLeft: 'auto', borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, alignSelf: 'center' },
  busyText: { fontSize: 11, fontWeight: '800' },
  section: { marginTop: 18, marginBottom: 8 },
  quiet: { color: V2.dim, fontSize: 13, lineHeight: 18 },
  friends: { gap: 12, paddingRight: 8 },
  friend: { alignItems: 'center', width: 58 },
  friendRing: { borderWidth: 2, borderRadius: 27, padding: 2 },
  friendName: { color: V2.ink, fontSize: 11.5, fontWeight: '700', marginTop: 4, maxWidth: 58 },
  others: { color: V2.dim, fontSize: 12.5, marginTop: 8 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, backgroundColor: V2.card, borderWidth: 1, borderColor: V2.line, borderRadius: 14, padding: 10 },
  tileValue: { color: V2.ink, fontSize: 17, fontWeight: '900' },
  tileLabel: { color: V2.dim, fontSize: 11, marginTop: 2 },
  posts: { gap: 8, paddingRight: 8 },
  post: {
    width: 96,
    height: 120,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 8,
  },
  postBody: { color: V2.ink, fontSize: 12, lineHeight: 16 },
  postBy: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 6, paddingVertical: 4, backgroundColor: 'rgba(11,7,24,0.72)' },
  postByText: { color: V2.ink, fontSize: 10.5, fontWeight: '700' },
  ctaWrap: { marginTop: 22, borderRadius: 16, overflow: 'hidden' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 15 },
  ctaText: { color: V2.ctaInk, fontSize: 16, fontWeight: '900' },
  secondary: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  secondaryText: { color: V2.ink, fontSize: 15, fontWeight: '800' },
});
