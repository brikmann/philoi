import { Ionicons } from '@expo/vector-icons';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Image } from 'expo-image';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { agoraPhotoUrl } from '@/lib/api/agora';
import { fetchPlaceFeed } from '@/lib/api/place-feed';
import { fetchPlaceBusyNow, fetchPlaceUsualBusy, type BusyHour, type BusyNow } from '@/lib/api/places-faculty';
import type { PlaceLiveliness } from '@/lib/api/live26';
import type { FriendOnMap, LivePlace } from '@/lib/api/presence';
import { supabase } from '@/lib/supabase';
import type { AgoraItem } from '@/types/database';

import { V2, V2_CATEGORY, V2_CATEGORY_LABEL, V2_EMBER_GRADIENT, type PlaceCategory } from '../tokens';
import { BUSY_WORD, busyLine, busyOf, checkinsLine, lastActiveLine, liveCountShown, usualPeakLine } from './liveliness';

// THE PLACE SCREEN (spec 24 item 4, mock B). Tap a pin or a live-places row → this, full screen.
// Top to bottom:
//   header      the venue photo if the registry had one (campus_places has no photo column yet, so
//               today it is always the category colour) with "STUDY · UWATERLOO" and the name.
//   Here now    the live count, or "Under 8" · "Quiet right now" (0308's privacy floor: a number
//               only at 8+, so a small spot never reveals that exactly one person is there).
//   Usually     the busiest window today from 0317's 8-week profile ("Busy 7–10pm"). The profile
//               is per weekday-of-today only, so there is no "peak day" to show yet: the line names
//               the weekday it describes instead ("On Wednesdays").
//   Today       the same profile as hourly bars, the current hour highlighted (ticks each minute).
//   Friends     "Jordan and Aisha are here" (friends_on_map: accepted, live, not ghosted,
//               unblocked). No floor/area: presence has no such field.
//   Posted here get_place_feed (0327): anyone's post made here, each by its own audience through
//               can_see_agora_post, rooms excluded. The grid hides when there's nothing (or no 0327).
//   actions     Lock in here (→ /lock-in with the place pre-filled) · Directions (→ /directions);
//               Post from here (→ /compose with the place tagged) sits beside the Posted here heading.
//
// PRIVACY. Only friends are ever shown as people. Everyone else is place_live_counts' aggregate
// (null under 8, never painted as a number) or a 0–3 busy level. No ranks.
//
// LIVELINESS (spec 27 §2, place_liveliness). When the server has the layer, a "right now" card sits
// over the stats: "● A few people here now" (level 1+) or "Active 5 min ago" (level 0, a coarse
// bucket, no identity), then "23 check-ins today" (only at the 5+ floor). "Here now" reads the busy
// word ("A few") instead of "Under 8", and the usual peak ("Usually busiest 2–4 pm") captions the
// hourly bars, or fills the Usually card before 0317 has 8 weeks. Without the layer (liveliness
// null) every line here is exactly as it was.

const db = supabase as unknown as SupabaseClient;

const BAR_H = 52;
const LEVEL_PCT = [0.14, 0.4, 0.7, 1] as const;
const DAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const LIVE = '#35d07f';
const BAR_OFF = '#3a3150';

const CATEGORY_ICON: Record<PlaceCategory, keyof typeof Ionicons.glyphMap> = {
  study: 'library',
  gym: 'barbell',
  social: 'people',
  food: 'restaurant',
  night: 'moon',
};

const SCHOOL_SHORT: Record<string, string> = {
  'university of waterloo': 'UWaterloo',
  'wilfrid laurier university': 'Laurier',
};

/** "university of waterloo" → "UWaterloo"; an unknown campus keeps its own main word. */
function schoolLabel(campus: string | null): string | null {
  if (!campus) return null;
  const key = campus.trim().toLowerCase();
  if (SCHOOL_SHORT[key]) return SCHOOL_SHORT[key];
  const words = key
    .replace(/\b(university|college|institute|of|the)\b/g, '')
    .split(/\s+/)
    .filter(Boolean);
  return words.length ? words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : null;
}

function hourLabel(h: number): string {
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}${h < 12 ? 'a' : 'p'}`;
}

function hourWords(h: number): string {
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}${h < 12 || h === 24 ? 'am' : 'pm'}`;
}

/** "Busy 7–10pm" / "Busy around 8pm" from the longest run at the busiest level, or null when flat. */
function busyWindow(hours: BusyHour[]): string | null {
  const max = Math.max(0, ...hours.map((h) => h.level));
  if (max <= 0) return null;
  const by = new Map(hours.map((h) => [h.hour, h.level]));
  let best: [number, number] | null = null;
  for (let h = 0; h < 24; h++) {
    if (by.get(h) !== max || by.get(h - 1) === max) continue;
    let end = h;
    while (by.get(end + 1) === max) end++;
    if (!best || end - h > best[1] - best[0]) best = [h, end];
  }
  if (!best) return null;
  if (best[0] === best[1]) return `Busy around ${hourWords(best[0])}`;
  const from = hourWords(best[0]);
  const to = hourWords(best[1] + 1);
  // "7–10pm", not "7pm–10pm", when both ends share am/pm.
  return `Busy ${from.slice(-2) === to.slice(-2) ? from.slice(0, -2) : from}–${to}`;
}

const NOW_SHORT: Record<BusyNow, string> = {
  quieter: 'Quieter than usual',
  usual: 'About as busy as usual',
  busier: 'Busier than usual',
};

function friendsLine(names: string[]): string {
  const first = names.map((n) => n.trim().split(/\s+/)[0] || n);
  if (first.length === 1) return `${first[0]} is here`;
  if (first.length === 2) return `${first[0]} and ${first[1]} are here`;
  return `${first[0]}, ${first[1]} and ${first.length - 2} ${first.length - 2 === 1 ? 'other' : 'others'} are here`;
}

type PlaceData = {
  id: string;
  campus: string | null;
  hours: BusyHour[];
  now: BusyNow | null;
  posts: AgoraItem[] | null;
};

async function fetchPlaceData(placeId: string): Promise<PlaceData> {
  const [campus, hours, now, posts] = await Promise.all([
    db
      .from('campus_places')
      .select('campus')
      .eq('id', placeId)
      .maybeSingle()
      .then((r) => (r.data?.campus as string | undefined) ?? null, () => null),
    fetchPlaceUsualBusy(placeId).catch(() => [] as BusyHour[]),
    fetchPlaceBusyNow(placeId).catch(() => null),
    fetchPlaceFeed(placeId, null, 9).catch(() => null),
  ]);
  return { id: placeId, campus, hours, now, posts };
}

export function PlaceSheet({
  place,
  friends,
  verified,
  here: imHere = false,
  liveliness = null,
  onClose,
  onFriendPress,
}: {
  place: LivePlace | null;
  /** friends_on_map, all venues — filtered to this one here. */
  friends: FriendOnMap[];
  verified: boolean;
  /** Auto check-in has me at this venue: "● You're here". */
  here?: boolean;
  /** place_liveliness' row for this venue, or null when the server has no liveliness layer. */
  liveliness?: PlaceLiveliness | null;
  onClose: () => void;
  onFriendPress: (f: FriendOnMap, here: FriendOnMap[]) => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const placeId = place?.place_id ?? null;

  // Keyed by place so a swap never paints the last venue's numbers.
  const [data, setData] = useState<PlaceData | null>(null);
  useEffect(() => {
    if (!placeId) return;
    let alive = true;
    fetchPlaceData(placeId).then((d) => {
      if (alive) setData(d);
    });
    return () => {
      alive = false;
    };
  }, [placeId]);

  // The current hour, live: re-read once a minute while open.
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!placeId) return;
    const t = setInterval(() => setClock(new Date()), 60_000);
    return () => clearInterval(t);
  }, [placeId]);

  if (!place) return null;
  const here = friends.filter((f) => f.place_id === place.place_id);
  const tint = V2_CATEGORY[place.category];
  const d = data && data.id === place.place_id ? data : null;
  const school = schoolLabel(d?.campus ?? null);
  const hours = d?.hours ?? [];
  const nowHour = clock.getHours();
  const busyWin = busyWindow(hours);

  // The live count only at the 8+ floor (the server's; liveCountShown repeats it client-side).
  const liveCount = liveCountShown(place.live_count);
  const busy = liveliness ? busyOf(liveliness) : null;
  const hereSub =
    liveCount == null
      ? busy != null && busy >= 1
        ? 'Under 8 here'
        : 'Quiet right now'
      : d?.now
        ? NOW_SHORT[d.now]
        : place.level === 'busy'
          ? 'Busy right now'
          : 'Right now';
  const hereValue = liveCount != null ? liveCount.toLocaleString() : busy != null ? BUSY_WORD[busy] : 'Under 8';
  // The "right now" card's lines (none without the layer).
  const nowLine = busy == null ? null : busy >= 1 ? busyLine(busy) : lastActiveLine(liveliness?.last_active_bucket);
  const todayLine = liveliness ? checkinsLine(liveliness.checkins_today) : null;
  const peakLine = liveliness ? usualPeakLine(liveliness.usual_peak) : null;

  const byHour = new Map(hours.map((h) => [h.hour, h.level]));
  const first = hours.length ? Math.min(8, ...hours.map((h) => h.hour)) : 0;
  const last = hours.length ? Math.max(22, ...hours.map((h) => h.hour)) : 0;
  const span = hours.length ? Array.from({ length: last - first + 1 }, (_, i) => first + i) : [];

  const posts = (d?.posts ?? []).slice(0, 6);
  // Rows of three, the last padded with blanks so its tiles keep the same width.
  const postRows: (AgoraItem | null)[][] = [];
  for (let i = 0; i < posts.length; i += 3) {
    const row: (AgoraItem | null)[] = posts.slice(i, i + 3);
    while (row.length < 3) row.push(null);
    postRows.push(row);
  }

  const lockInHere = () => {
    onClose();
    router.push({
      pathname: '/lock-in',
      params: { place: place.place_id, placeName: place.name, placeCategory: place.category },
    });
  };
  // "Post from here": the composer with this place already tagged (compose.tsx reads place + placeName).
  const postFromHere = () => {
    onClose();
    router.push({ pathname: '/compose', params: { place: place.place_id, placeName: place.name } });
  };
  const directions = () => {
    onClose();
    router.push({
      pathname: '/directions',
      params: { placeId: place.place_id, label: place.name, lat: String(place.lat), lng: String(place.lng) },
    });
  };

  return (
    <Modal animationType="slide" visible onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
          {/* header: the photo slot. No venue photos in the registry yet → the category colour. */}
          <View collapsable={false} style={[styles.header, { paddingTop: insets.top }]}>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: 0.5 }]} />
            <Ionicons name={CATEGORY_ICON[place.category]} size={150} color="rgba(255,255,255,0.16)" style={styles.headerIcon} />
            <LinearGradient
              colors={['rgba(14,10,28,0)', V2.bg]}
              locations={[0.4, 1]}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
            <Pressable
              onPress={onClose}
              style={[styles.back, { top: insets.top + 8 }]}
              accessibilityRole="button"
              accessibilityLabel="Back">
              <Ionicons name="chevron-back" size={20} color={V2.ink} />
            </Pressable>
            <View style={styles.headerText}>
              <View style={styles.catRow}>
                <Text style={styles.catText}>
                  {V2_CATEGORY_LABEL[place.category]}
                  {school ? ` · ${school}` : ''}
                </Text>
                {imHere ? (
                  <View style={styles.hereTag}>
                    <View style={styles.hereDot} />
                    <Text style={styles.hereText}>You&apos;re here</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.name} numberOfLines={2}>
                {place.name}
              </Text>
            </View>
          </View>

          <View style={styles.body}>
            {/* right now (27 §2): busy level / last active, and today's check-ins */}
            {nowLine || todayLine ? (
              <View
                style={styles.nowCard}
                accessible
                accessibilityLabel={[nowLine, todayLine].filter(Boolean).join('. ')}>
                {nowLine ? (
                  <View style={styles.nowRow}>
                    <View style={[styles.liveDot, busy === 0 && styles.liveDotQuiet]} />
                    <Text style={[styles.nowText, busy === 0 && styles.nowTextQuiet]} numberOfLines={1}>
                      {nowLine}
                    </Text>
                  </View>
                ) : null}
                {todayLine ? (
                  <Text style={styles.nowSub} numberOfLines={1}>
                    {todayLine}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* the two stat cards */}
            <View style={styles.stats}>
              <View style={styles.stat} accessible accessibilityLabel={`Here now: ${hereValue.toLowerCase()}. ${hereSub}`}>
                <Text style={styles.statLabel}>Here now</Text>
                <Text style={styles.statValue} numberOfLines={1}>
                  {hereValue}
                </Text>
                <Text style={styles.statLabel} numberOfLines={1}>
                  {hereSub}
                </Text>
              </View>
              <View style={styles.stat}>
                <Text style={styles.statLabel}>Usually</Text>
                <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
                  {hours.length === 0 ? (liveliness?.usual_peak?.trim() || 'Not enough data') : (busyWin ?? 'Quiet all day')}
                </Text>
                <Text style={styles.statLabel} numberOfLines={1}>
                  {hours.length === 0 ? (peakLine ? 'Usually busiest' : 'Shows after 8 weeks') : `On ${DAY_PLURAL[clock.getDay()]}`}
                </Text>
              </View>
            </View>

            {/* today, by hour (hidden until the place has 8 weeks of history) */}
            {span.length > 0 ? (
              <View style={styles.today}>
                <View style={styles.todayHead}>
                  <Text style={styles.statLabel}>Today</Text>
                  <View style={styles.liveRow}>
                    <View style={styles.liveDot} />
                    <Text style={styles.liveText}>live</Text>
                  </View>
                </View>
                <View style={styles.bars}>
                  {span.map((h) => {
                    const level = byHour.get(h) ?? 0;
                    const isNow = h === nowHour;
                    return (
                      <View key={h} style={styles.col}>
                        <View
                          style={[
                            styles.bar,
                            { height: Math.round(BAR_H * LEVEL_PCT[level]), backgroundColor: isNow ? V2.ember : BAR_OFF },
                          ]}
                        />
                      </View>
                    );
                  })}
                </View>
                <View style={styles.ticks}>
                  {span.map((h) => {
                    const isNow = h === nowHour;
                    const show = isNow || ((h - first) % 3 === 0 && Math.abs(h - nowHour) > 1);
                    return (
                      <Text key={h} style={[styles.tick, isNow && styles.tickNow]} numberOfLines={1}>
                        {show ? (isNow ? 'now' : hourLabel(h)) : ''}
                      </Text>
                    );
                  })}
                </View>
                {peakLine ? (
                  <Text style={styles.peak} numberOfLines={1}>
                    {peakLine}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {/* friends here */}
            {!verified ? (
              <Text style={styles.quiet}>Verify your campus email to see friends here.</Text>
            ) : here.length > 0 ? (
              <Pressable
                onPress={() => onFriendPress(here[0], here)}
                style={styles.friendsRow}
                accessibilityRole="button"
                accessibilityLabel={`${friendsLine(here.map((f) => f.display_name))}. Open card`}>
                <View style={styles.faces}>
                  {here.slice(0, 3).map((f, i) => (
                    <View key={f.user_id} style={[styles.face, i > 0 && { marginLeft: -8 }]}>
                      <MatchAvatar name={f.display_name} avatarUrl={f.avatar_url} size={26} />
                    </View>
                  ))}
                </View>
                <Text style={styles.friendsText} numberOfLines={1}>
                  {friendsLine(here.map((f) => f.display_name))}
                </Text>
              </Pressable>
            ) : null}

            {/* posted here, with "Post from here" beside the heading so it shows even before anyone posts */}
            <View style={styles.postedHead}>
              <Text style={[styles.section, { marginBottom: 0 }]}>Posted here</Text>
              <Pressable
                onPress={postFromHere}
                accessibilityRole="button"
                accessibilityLabel={`Post from ${place.name}`}
                hitSlop={8}
                style={styles.postHere}>
                <Ionicons name="add" size={15} color={V2.ink} />
                <Text style={styles.postHereText}>Post from here</Text>
              </Pressable>
            </View>
            {posts.length > 0 ? (
              <>
                <View style={styles.grid}>
                  {postRows.map((row, ri) => (
                    <View key={ri} style={styles.gridRow}>
                      {row.map((p, ci) => {
                        if (!p) return <View key={`blank${ci}`} style={styles.postBlank} />;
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
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </>
            ) : null}
          </View>
        </ScrollView>

        {/* the two actions */}
        <View style={[styles.actions, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable
            onPress={lockInHere}
            accessibilityRole="button"
            accessibilityLabel={`Lock in at ${place.name}`}
            style={[styles.btnWrap, { flex: 1.15 }]}>
            <LinearGradient colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.btnInner}>
              <Ionicons name="flame" size={17} color={V2.ctaInk} />
              <Text style={styles.btnPrimaryText}>Lock in here</Text>
            </LinearGradient>
          </Pressable>
          <Pressable
            onPress={directions}
            accessibilityRole="button"
            accessibilityLabel={`Directions to ${place.name}`}
            style={[styles.btn, styles.btnSecondary]}>
            <Ionicons name="navigate" size={16} color={V2.ink} />
            <Text style={styles.btnSecondaryText}>Directions</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  header: { height: 220, backgroundColor: V2.bgDeep, overflow: 'hidden', justifyContent: 'flex-end' },
  headerIcon: { position: 'absolute', right: -18, top: 40 },
  back: {
    position: 'absolute',
    left: 14,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(14,10,28,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: { paddingHorizontal: 18, paddingBottom: 12 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  catText: { color: 'rgba(244,240,255,0.78)', fontSize: 11.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  hereTag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hereDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: LIVE },
  hereText: { color: LIVE, fontSize: 11, fontWeight: '800' },
  name: { color: V2.ink, fontSize: 26, fontWeight: '900', marginTop: 2, letterSpacing: -0.3 },
  body: { paddingHorizontal: 16, paddingTop: 12 },
  stats: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  stat: { flex: 1, backgroundColor: V2.cardSolid, borderRadius: 14, padding: 12 },
  statLabel: { color: V2.dim, fontSize: 12, fontWeight: '600' },
  statValue: { color: V2.ink, fontSize: 19, fontWeight: '900', marginVertical: 2, fontVariant: ['tabular-nums'] },
  today: { backgroundColor: V2.cardSolid, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12 },
  todayHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: LIVE },
  liveText: { color: LIVE, fontSize: 12, fontWeight: '700' },
  liveDotQuiet: { backgroundColor: V2.dim },
  nowCard: { backgroundColor: V2.cardSolid, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8, gap: 3 },
  nowRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  nowText: { color: LIVE, fontSize: 14, fontWeight: '800', flexShrink: 1 },
  nowTextQuiet: { color: V2.ink },
  nowSub: { color: V2.dim, fontSize: 12.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  peak: { color: V2.dim, fontSize: 12, fontWeight: '600', marginTop: 6 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: BAR_H, marginTop: 8 },
  col: { flex: 1, justifyContent: 'flex-end', height: BAR_H },
  bar: { borderRadius: 3, minHeight: 3 },
  ticks: { flexDirection: 'row', gap: 3, marginTop: 4 },
  tick: { flex: 1, color: V2.dim, fontSize: 9.5, textAlign: 'center', fontVariant: ['tabular-nums'] },
  tickNow: { color: V2.ink, fontWeight: '800' },
  quiet: { color: V2.dim, fontSize: 12.5, lineHeight: 17, marginBottom: 12 },
  friendsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  faces: { flexDirection: 'row' },
  face: { borderRadius: 15, borderWidth: 2, borderColor: V2.bg },
  friendsText: { color: V2.dim, fontSize: 12.5, fontWeight: '600', flex: 1 },
  section: { color: V2.ink, fontSize: 14, fontWeight: '800', marginBottom: 8 },
  postedHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  postHere: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 15,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
  },
  postHereText: { color: V2.ink, fontSize: 13, fontWeight: '800' },
  grid: { gap: 4 },
  gridRow: { flexDirection: 'row', gap: 4 },
  postBlank: { flex: 1 },
  post: {
    flex: 1,
    height: 86,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: V2.cardSolid,
    padding: 6,
  },
  postBody: { color: V2.ink, fontSize: 11, lineHeight: 14 },
  actions: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: V2.line,
    backgroundColor: V2.bg,
  },
  btnWrap: { borderRadius: 22, overflow: 'hidden' },
  btnInner: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  btn: { flex: 1, height: 46, borderRadius: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  btnSecondary: { backgroundColor: V2.cardSolid, borderWidth: 1, borderColor: V2.line },
  btnPrimaryText: { color: V2.ctaInk, fontSize: 14.5, fontWeight: '900' },
  btnSecondaryText: { color: V2.ink, fontSize: 14.5, fontWeight: '800' },
});
