import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppTopBar } from '@/components/nav/app-top-bar';
import { PlacePicker, placeLiveLabel } from '@/components/v2/composer-blocks';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import {
  checkInAt,
  fetchFriendsOnMap,
  fetchMyPresence,
  fetchPlaceLiveCounts,
  PresenceUnavailableError,
  setPresenceVisibility,
  type FriendOnMap,
  type LivePlace,
  type MyPresence,
  type PresenceVisibility,
} from '@/lib/api/presence';

import { V2, V2_CATEGORY, V2_CATEGORY_LABEL } from '../tokens';
import { CampusMap, type MapMode } from './campus-map';
import { FriendQuickCard } from './friend-card';

// The v2 Map tab (05 places + 06 friends). Reads ONLY presence (0308): place_live_counts for the
// places layer, friends_on_map for bubbles, the caller's own presence row for the ghost toggle.
// Counts under 8 never render as a number ("quiet"), and the screen never reads dead: an all-quiet
// campus still shows every venue with a soft glow and an invitation to check in.

const REFRESH_MS = 60_000;

export function MapScreenV2() {
  const { session, profile } = useAuth();
  const userId = session?.user.id ?? null;
  const verified = Boolean(profile?.university_email_verified);

  const [mode, setMode] = useState<MapMode>('places');
  const [places, setPlaces] = useState<LivePlace[]>([]);
  const [friends, setFriends] = useState<FriendOnMap[]>([]);
  const [me, setMe] = useState<MyPresence>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [card, setCard] = useState<{ friend: FriendOnMap; nearby: FriendOnMap[] } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const [p, f, m] = await Promise.all([fetchPlaceLiveCounts(), fetchFriendsOnMap(), fetchMyPresence(userId)]);
      setPlaces(p);
      setFriends(f);
      setMe(m);
      setUnavailable(p.length === 0 && !m);
    } catch {
      // keep the last good frame; a blip should not blank the map
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(load, REFRESH_MS);
      return () => clearInterval(t);
    }, [load])
  );

  const visibility: PresenceVisibility = me?.visibility ?? 'campus';
  const ghost = visibility === 'off';
  const myPlace = places.find((p) => p.place_id === me?.place_id) ?? null;
  const anyLive = places.some((p) => p.level !== 'quiet');
  const ranked = useMemo(
    () =>
      [...places].sort(
        (a, b) => (b.live_count ?? 0) - (a.live_count ?? 0) || b.friends_here - a.friends_here
      ),
    [places]
  );

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      Alert.alert(
        e instanceof PresenceUnavailableError ? 'Not live yet' : 'Could not update',
        e instanceof PresenceUnavailableError ? e.message : getErrorMessage(e, 'Try again in a moment.')
      );
    } finally {
      setBusy(false);
    }
  }

  const toggleGhost = (on: boolean) => run(() => setPresenceVisibility(on ? 'off' : 'campus'));
  const setDial = (v: PresenceVisibility) => run(() => setPresenceVisibility(v));
  const checkIn = (placeId: string | null) =>
    run(async () => {
      await checkInAt(placeId);
      setPicking(false);
    });

  const selectedPlace = places.find((p) => p.place_id === selected) ?? null;

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <AppTopBar title="Map" />

      <View style={styles.mapArea} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {loading ? (
          <ActivityIndicator color={V2.dim} style={{ marginTop: 80 }} />
        ) : places.length === 0 ? (
          <View style={styles.emptyMap}>
            <Ionicons name="map" size={34} color={V2.legend} />
            <Text style={styles.emptyTitle}>{unavailable && verified ? 'The map lights up soon' : 'Verify your campus to see the map'}</Text>
            <Text style={styles.emptyBody}>
              {verified
                ? 'Live campus spots are being switched on for your school.'
                : 'Live spots and friends on campus are for verified students only. Add your campus email in Settings → Campus.'}
            </Text>
          </View>
        ) : (
          <CampusMap
            width={box.w}
            height={box.h}
            places={places}
            friends={ghost ? [] : friends}
            mode={mode}
            myPlaceId={me?.place_id ?? null}
            selectedPlaceId={selected}
            onPlacePress={(p) => {
              setSelected(p.place_id === selected ? null : p.place_id);
              setSheetOpen(true);
            }}
            onFriendsPress={(_, list) => setCard({ friend: list[0], nearby: friends })}
          />
        )}
        {mode === 'friends' && !loading && places.length > 0 && friends.length === 0 ? (
          <View style={styles.hint} pointerEvents="none">
            <Text style={styles.hintText}>
              {ghost ? "You're ghosted. Friends are hidden while you are." : 'No friends checked in right now.'}
            </Text>
          </View>
        ) : null}
        <View style={styles.toggleWrap}>
          <View style={styles.toggle}>
            {(['friends', 'places'] as const).map((m) => (
              <Pressable
                key={m}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === m }}
                onPress={() => setMode(m)}
                style={[styles.toggleItem, mode === m && styles.toggleOn]}>
                <Text style={[styles.toggleText, mode === m && styles.toggleTextOn]}>
                  {m === 'friends' ? `Friends${friends.length ? ` · ${friends.length}` : ''}` : 'Places'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>

      <View style={styles.sheet}>
        <Pressable onPress={() => setSheetOpen((o) => !o)} style={styles.grabber} accessibilityLabel="Toggle sheet">
          <View style={styles.grabBar} />
        </Pressable>

        {/* 1 · GO GHOST — always the first control (direction §6/§7). Free, never paywalled. */}
        <View style={styles.ghostRow}>
          <View style={[styles.ghostIcon, ghost && { backgroundColor: '#ffffff18' }]}>
            <Ionicons name={ghost ? 'eye-off' : 'eye'} size={18} color={ghost ? V2.ink : V2.ember2} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.ghostTitle}>Go ghost</Text>
            <Text style={styles.ghostSub}>
              {ghost
                ? 'Nobody sees you and you aren’t counted.'
                : visibility === 'friends'
                  ? 'Friends see your spot. Not counted on campus.'
                  : 'Friends see your spot. You count toward live numbers.'}
            </Text>
          </View>
          <Switch
            value={ghost}
            disabled={busy || !verified}
            onValueChange={toggleGhost}
            trackColor={{ true: V2.legend, false: V2.line }}
            thumbColor={V2.ink}
            accessibilityLabel="Go ghost"
          />
        </View>

        {sheetOpen ? (
          <ScrollView style={styles.sheetScroll} contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
            {!ghost && verified ? (
              <View style={styles.dial}>
                {(['friends', 'campus'] as const).map((v) => (
                  <Pressable
                    key={v}
                    disabled={busy}
                    onPress={() => setDial(v)}
                    style={[styles.dialItem, visibility === v && styles.dialOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: visibility === v }}>
                    <Text style={[styles.dialText, visibility === v && { color: V2.ink }]}>
                      {v === 'friends' ? 'Friends only' : 'Friends + campus count'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* 2 · your spot */}
            {verified && places.length > 0 ? (
              <View style={styles.meCard}>
                {myPlace && !picking ? (
                  <>
                    <View style={[styles.catDot, { backgroundColor: V2_CATEGORY[myPlace.category] }]} />
                    <Text style={styles.meText} numberOfLines={1}>
                      You’re at <Text style={{ color: V2.ink, fontWeight: '800' }}>{myPlace.name}</Text>
                    </Text>
                    <Pressable disabled={busy} onPress={() => setPicking(true)} style={styles.smallBtn}>
                      <Text style={styles.smallBtnText}>Move</Text>
                    </Pressable>
                    <Pressable disabled={busy} onPress={() => checkIn(null)} style={styles.smallBtn}>
                      <Text style={styles.smallBtnText}>Leave</Text>
                    </Pressable>
                  </>
                ) : picking || !myPlace ? (
                  <View style={{ flex: 1 }}>
                    <Text style={styles.meText}>{picking ? 'Where are you?' : 'Check in where you are'}</Text>
                    <PlacePicker value={me?.place_id ?? null} places={places} onChange={(id) => id && checkIn(id)} />
                    <Text style={styles.fine}>Venue only, never your exact location. Expires after 30 min idle.</Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* 3 · what's live now */}
            <View style={styles.sectionRow}>
              <Text style={styles.section}>{mode === 'friends' ? 'Friends out now' : 'Live now'}</Text>
              <View style={styles.hair} />
            </View>

            {mode === 'friends' ? (
              friends.length === 0 ? (
                <Text style={styles.quiet}>Nobody’s checked in yet. Be the first and your friends will see you here.</Text>
              ) : (
                friends.map((f) => (
                  <Pressable key={f.user_id} style={styles.row} onPress={() => setCard({ friend: f, nearby: friends })}>
                    <View style={[styles.catDot, { backgroundColor: V2_CATEGORY[f.category] }]} />
                    <Text style={styles.rowName} numberOfLines={1}>
                      {f.display_name}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {f.place_name}
                    </Text>
                  </Pressable>
                ))
              )
            ) : (
              <>
                {!anyLive ? (
                  <Text style={styles.quiet}>Campus is winding down. Check in and start the glow.</Text>
                ) : null}
                {(selectedPlace ? [selectedPlace, ...ranked.filter((p) => p !== selectedPlace)] : ranked).map((p) => {
                  const tint = V2_CATEGORY[p.category];
                  return (
                    <Pressable
                      key={p.place_id}
                      style={[styles.row, p.place_id === selected && { backgroundColor: `${tint}14` }]}
                      onPress={() => setSelected(p.place_id === selected ? null : p.place_id)}>
                      <View style={[styles.catDot, { backgroundColor: tint }, p.level === 'quiet' && { opacity: 0.45 }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowName} numberOfLines={1}>
                          {p.name}
                        </Text>
                        <Text style={styles.rowSub}>
                          {V2_CATEGORY_LABEL[p.category]}
                          {p.friends_here > 0 ? ` · ${p.friends_here} ${p.friends_here === 1 ? 'friend' : 'friends'}` : ''}
                        </Text>
                      </View>
                      <Text style={[styles.rowCount, { color: p.live_count != null ? tint : V2.dim }]}>{placeLiveLabel(p)}</Text>
                      {verified && p.place_id !== me?.place_id ? (
                        <Pressable disabled={busy} onPress={() => checkIn(p.place_id)} style={styles.hereBtn} hitSlop={6}>
                          <Text style={styles.hereText}>I’m here</Text>
                        </Pressable>
                      ) : null}
                    </Pressable>
                  );
                })}
              </>
            )}
          </ScrollView>
        ) : null}
      </View>

      <FriendQuickCard
        friend={card?.friend ?? null}
        nearby={card?.nearby ?? []}
        onClose={() => setCard(null)}
        onSelect={(f) => setCard((c) => (c ? { ...c, friend: f } : c))}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: V2.bg },
  toggleWrap: { position: 'absolute', top: 10, left: 0, right: 0, alignItems: 'center', zIndex: 5 },
  toggle: {
    flexDirection: 'row',
    backgroundColor: 'rgba(14,10,28,0.85)',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 3,
  },
  toggleItem: { paddingHorizontal: 18, paddingVertical: 7, borderRadius: 999 },
  toggleOn: { backgroundColor: V2.ember },
  toggleText: { color: V2.dim, fontSize: 13, fontWeight: '700' },
  toggleTextOn: { color: V2.ctaInk },
  mapArea: { flex: 1, overflow: 'hidden' },
  emptyMap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 32 },
  emptyTitle: { color: V2.ink, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyBody: { color: V2.dim, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  hint: { position: 'absolute', bottom: 12, left: 0, right: 0, alignItems: 'center' },
  hintText: {
    color: V2.dim,
    fontSize: 12,
    backgroundColor: 'rgba(14,10,28,0.85)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  sheet: {
    backgroundColor: '#140e26',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 16,
    maxHeight: '52%',
  },
  grabber: { alignItems: 'center', paddingVertical: 8 },
  grabBar: { width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line },
  ghostRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 10 },
  ghostIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#ff7a2f1f', alignItems: 'center', justifyContent: 'center' },
  ghostTitle: { color: V2.ink, fontSize: 15, fontWeight: '800' },
  ghostSub: { color: V2.dim, fontSize: 12, marginTop: 1 },
  sheetScroll: { flexGrow: 0 },
  dial: { flexDirection: 'row', gap: 6, marginBottom: 10 },
  dialItem: { flex: 1, borderRadius: 10, borderWidth: 1, borderColor: V2.line, paddingVertical: 8, alignItems: 'center' },
  dialOn: { borderColor: V2.legend, backgroundColor: '#b98bff1c' },
  dialText: { color: V2.dim, fontSize: 12, fontWeight: '700' },
  meCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: V2.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 12,
  },
  meText: { color: V2.dim, fontSize: 13, flex: 1 },
  fine: { color: V2.dim, fontSize: 11, marginTop: 4, opacity: 0.8 },
  smallBtn: { borderRadius: 999, borderWidth: 1, borderColor: V2.line, paddingHorizontal: 10, paddingVertical: 5 },
  smallBtnText: { color: V2.ink, fontSize: 12, fontWeight: '700' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, marginBottom: 6 },
  section: { color: V2.dim, fontSize: 10.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  hair: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: V2.line },
  quiet: { color: V2.dim, fontSize: 13, marginVertical: 6, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 12 },
  catDot: { width: 10, height: 10, borderRadius: 5 },
  rowName: { color: V2.ink, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  rowSub: { color: V2.dim, fontSize: 11.5, marginTop: 1 },
  rowMeta: { color: V2.dim, fontSize: 12.5, marginLeft: 'auto' },
  rowCount: { fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  hereBtn: { borderRadius: 999, backgroundColor: '#ff7a2f22', paddingHorizontal: 10, paddingVertical: 5 },
  hereText: { color: V2.ember2, fontSize: 11.5, fontWeight: '800' },
});
