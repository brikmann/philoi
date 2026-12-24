import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker, type Details, type Region as MapRegion } from 'react-native-maps';

import { SpotifyLogo } from '@/components/integrations/spotify-attribution';
import { LISTENING_GREEN } from '@/components/integrations/profile-integration-blocks';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import type { BusyLevel, PlaceLiveliness } from '@/lib/api/live26';
import type { FriendLiveLocation } from '@/lib/api/live-location';
import type { FriendOnMap, LivePlace } from '@/lib/api/presence';

import {
  FACE_PT,
  FACE_RING,
  FACE_TUCK,
  formatCount,
  groupOf,
  layoutMap,
  MAP_GROUP_COLOR,
  mapPeople,
  regionFor,
  stackAnchor,
  stackFaces,
  STACK_H,
  STACK_LABEL_H,
  STACK_W,
  type FriendStack,
  type MapPerson,
  type Region,
} from './cluster';
import { busyLine, busyOf, HALO_PT, LIVE_GREEN, liveCountShown } from './liveliness';
import { MAP_PROVIDER, MAP_STYLE } from './map-style';

// The v2 campus map, REAL (spec 21 §A): react-native-maps on Google tiles (one provider constant,
// map-style.ts), full bleed, with Philoi's own layers on top:
//   • venue pins from campus_places, category-coloured, with the live count (place_live_counts —
//     null under the privacy threshold of 8, never painted as a small number). Under it the badge
//     reads "you" on the venue I'm checked in at (I already know I'm there) and is hidden elsewhere:
//     the "—" it used to show read as "nobody here / not working" even with me standing in it.
//   • grid clusters when zoomed out (cluster.ts), tap → zoom into them
//   • friends sharing live location: avatar + green live dot (get_friend_live_locations)
//   • friends NOT sharing: at their checked-in venue with how long ago ("12m") (friends_on_map)
//   • me: an ember dot from the foreground engine's fix (only ever drawn on my own screen)
//   • a friend playing Spotify who shares it: a lime ring + a small Spotify badge (spec 24 §6b)
//
// Declutter (spec 24 §3a): venues and friends are laid out together in screen points
// (cluster.layoutMap): friends that would touch on screen share one stack with "+N", a checked-in
// friend's stack hangs under their venue's pin (or its cluster bubble), a stack never covers a venue
// label (the label drops to a dot; a dot under a stack waits for the next zoom level), and venue
// labels that would overlap each other collapse to a compact dot.
//
// Taps (R10: the Library pill opened Maya's card): on Android a Marker's hit area is its whole
// bitmap, so stacks are drawn as tight as their faces and label (no padding wrapper), and venue
// labels sit ABOVE friend stacks in zIndex: wherever the two could both claim a tap, the pill wins.
//
// Following: the camera tracks my fix while `following`; any pan/zoom gesture turns it off (the
// re-centre button turns it back on).
//
// LIVELINESS (spec 27 §2, place_liveliness): with no liveliness rows (a server without 0348) every
// pin draws exactly as before. With them:
//   • a busy HALO (level 1–3) under each drawn venue / cluster: map Circles, not marker content, so
//     the pulse never needs tracksViewChanges. Sized in screen points per level (HALO_PT), re-fit to
//     the zoom on every region change. It pulses only while the Map tab is focused, the app is
//     active and Reduce Motion is off; otherwise it is a still ring. Level 0 has no halo.
//   • a green live dot in the pin's count slot when the spot is busy but under the 8 floor (it never
//     says how many). The live count itself still paints only at 8+ (liveCountShown is a second,
//     client-side floor behind the server's).
//   • up to 2 friend faces on a venue's pin when that venue's checked-in friends were folded into a
//     stack hanging somewhere else at this zoom (cluster.layoutMap merges touching stacks), so the
//     spot still shows who of yours is there. Where the venue has its own stack, the stack IS its
//     faces and the pin adds none.
//
// iOS RE-RENDER (27 §2). Custom marker views are snapshots on both platforms while
// tracksViewChanges is false. Every pin's settle key (`sk`) includes everything its bitmap draws
// (count / live dot, busy level, the friend faces and their avatar URLs), so a late-arriving level or
// face flips tracksViewChanges on for SETTLE_MS. Android also remounts on a new sk (remountKey). iOS
// keeps the same native marker, so it gets one more short pulse (IOS_REPULSE_MS) just after the
// settle window, for an avatar image that finished loading after the first one. Never permanently on.

export type MapInsets = { top: number; bottom: number };
export type MeFix = { lat: number; lng: number } | null;

/** Opening zoom on my fix: a few blocks across. */
const FOLLOW_DELTA = 0.006;
/** How long a pin tracks view changes after mount or a new settle key. */
const SETTLE_MS = 1500;
/** iOS only: one more tracking pulse this long, starting IOS_REPULSE_GAP_MS after the settle window. */
const IOS_REPULSE_MS = 500;
const IOS_REPULSE_GAP_MS = 250;
/** The halo's ripple: one expansion per period, stepped at this tick (Circles are native overlays). */
const HALO_PERIOD_MS = 2400;
const HALO_TICK_MS = 100;
/** A cluster bubble's radius (CLUSTER_PT / 2 - its ring): its halo starts outside it. */
const CLUSTER_HALO_PAD_PT = 22;
/** Friend faces on a pin (27 §2: up to 2). */
const PIN_FACE_PT = 16;
const PIN_FACES_MAX = 2;
/** Layout-only count label for "busy, under the floor": the pin draws a green dot in the badge slot. */
export const LIVE_BADGE = '\u25CF';
const NO_LISTENING: ReadonlySet<string> = new Set();
const NO_FACES: readonly MapPerson[] = [];
/** zIndex bands: a compact dot < friend stacks < my / the selected dot < venue labels < cluster bubbles < me. */
const Z_DOT = 6;
const Z_DOT_KEPT = 9;
const Z_FRIENDS = 8;

/**
 * Custom-view markers on Android snapshot their children; an image that loads after the snapshot
 * never shows. Track view changes for a moment after mount / content change, then stop (cheap).
 */
// Android draws a Marker's children into a bitmap once tracksViewChanges goes false; a pin whose
// content (and so width) changed after that kept the old, clipped bitmap ("M MC u", a half-drawn
// friend; spec 24 map pass). On Android each pin is keyed by the same string, so a content change
// remounts the Marker and it settles again from scratch.
const remountKey = (key: string) => (Platform.OS === 'android' ? key : undefined);

function useSettling(key: string): boolean {
  const [settledKey, setSettledKey] = useState<string | null>(null);
  // iOS: the key a trailing pulse is on for (see the header's iOS RE-RENDER note).
  const [pulseKey, setPulseKey] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettledKey(key), SETTLE_MS);
    if (Platform.OS !== 'ios') return () => clearTimeout(t);
    const on = setTimeout(() => setPulseKey(key), SETTLE_MS + IOS_REPULSE_GAP_MS);
    const off = setTimeout(() => setPulseKey(null), SETTLE_MS + IOS_REPULSE_GAP_MS + IOS_REPULSE_MS);
    return () => {
      clearTimeout(t);
      clearTimeout(on);
      clearTimeout(off);
    };
  }, [key]);
  // A cleared `off` (the key moved on mid-pulse) leaves pulseKey on the OLD key, which never matches.
  return settledKey !== key || pulseKey === key;
}

function Avatar({ name, url, size }: { name: string; url: string | null; size: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
  return url ? (
    <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" />
  ) : (
    <View style={[styles.initials, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text style={[styles.initialsText, { fontSize: size * 0.38 }]}>{initials || '?'}</Text>
    </View>
  );
}

/**
 * A venue pin's count text: the live number (8+ only), "you" where I'm checked in under the
 * threshold, LIVE_BADGE (a green dot, no number) where the spot is busy under the floor, else none.
 */
export function pinCountLabel(place: LivePlace, mine: boolean, busy: BusyLevel = 0): string | null {
  return formatCount(liveCountShown(place.live_count)) ?? (mine ? 'you' : busy >= 1 ? LIVE_BADGE : null);
}

function pinA11y(place: LivePlace, mine: boolean, busy: BusyLevel | null): string {
  const live = liveCountShown(place.live_count);
  if (live != null) return `${place.name}, ${formatCount(live)} here`;
  if (mine) return `${place.name}, you're here`;
  if (busy == null) return `${place.name}, fewer than 8 here`;
  return `${place.name}, ${busyLine(busy).toLowerCase()}`;
}

function PlacePin({
  place,
  mine,
  selected,
  compact,
  busy,
  faces,
  onPress,
}: {
  place: LivePlace;
  mine: boolean;
  selected: boolean;
  /** Its label would overlap a busier neighbour at this zoom: a dot, the sheet still opens on tap. */
  compact: boolean;
  /** place_liveliness' level, or null when the server has no liveliness layer. */
  busy: BusyLevel | null;
  /** Up to 2 friends checked in here whose stack hangs elsewhere at this zoom. */
  faces: readonly MapPerson[];
  onPress: () => void;
}) {
  const tint = MAP_GROUP_COLOR[groupOf(place.category)];
  const count = pinCountLabel(place, mine, busy ?? 0);
  const shownFaces = compact ? [] : faces.slice(0, PIN_FACES_MAX);
  const sk = `${place.name}|${count}|${mine}|${selected}|${compact}|b${busy ?? '-'}|${shownFaces.map((f) => `${f.id}:${f.avatarUrl ?? ''}`).join(',')}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: place.lat, longitude: place.lng }}
      anchor={compact ? { x: 0.5, y: 0.5 } : { x: 0.5, y: 1 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={compact ? (selected || mine ? Z_DOT_KEPT : Z_DOT) : selected ? 30 : mine ? 20 : 10}
      accessibilityLabel={`${pinA11y(place, mine, busy)}${shownFaces.length ? `, ${shownFaces.map((f) => f.name.split(/\s+/)[0]).join(' and ')} here` : ''}`}>
      {compact ? (
        <View style={styles.dotHit}>
          <View style={[styles.dot, { backgroundColor: tint }]} />
        </View>
      ) : (
        <View style={styles.pinWrap}>
          {shownFaces.length > 0 ? (
            <View style={styles.pinFaces}>
              {shownFaces.map((f, i) => (
                <View key={f.id} style={[styles.pinFace, i > 0 && styles.pinFaceTucked, { zIndex: PIN_FACES_MAX - i }]}>
                  <Avatar name={f.name} url={f.avatarUrl} size={PIN_FACE_PT} />
                </View>
              ))}
            </View>
          ) : null}
          <View style={[styles.pin, { backgroundColor: tint }, count == null && styles.pinNoCount, (mine || selected) && styles.pinRing]}>
            <Text style={styles.pinName} numberOfLines={1}>
              {place.name}
            </Text>
            {count === LIVE_BADGE ? (
              <View style={[styles.pinCount, styles.pinLive]}>
                <View style={styles.pinLiveDot} />
              </View>
            ) : count != null ? (
              <View style={styles.pinCount}>
                <Text style={styles.pinCountText}>{count}</Text>
              </View>
            ) : null}
          </View>
          <View style={[styles.pinTail, { borderTopColor: tint }]} />
        </View>
      )}
    </Marker>
  );
}

function ClusterPin({
  lat,
  lng,
  n,
  count,
  tint,
  live,
  onPress,
}: {
  lat: number;
  lng: number;
  n: number;
  count: number | null;
  tint: string;
  /** Some spot in it is busy (level 1+): a green dot on the bubble, never a number under the floor. */
  live: boolean;
  onPress: () => void;
}) {
  const sk = `${n}|${count}|${tint}|${live ? 1 : 0}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: lat, longitude: lng }}
      anchor={{ x: 0.5, y: 0.5 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={15}
      accessibilityLabel={`${n} spots${count != null ? `, ${formatCount(count)} here` : ''}. Zoom in`}>
      <View style={[styles.cluster, { borderColor: tint }]}>
        {live ? <View style={styles.clusterLive} /> : null}
        <Text style={styles.clusterN}>{n}</Text>
        <Text style={styles.clusterSub} numberOfLines={1}>
          {count != null ? `${formatCount(count)} here` : 'spots'}
        </Text>
      </View>
    </Marker>
  );
}

/** "Ana", "Ana +2": the first name, plus how many more share the stack. */
function stackLabel(names: readonly string[]): string {
  const first = names[0]?.split(/\s+/)[0] ?? '';
  return names.length > 1 ? `${first} +${names.length - 1}` : first;
}

/**
 * One friend's face: a white ring, lime while they share what they're playing. In a stack the first
 * (the representative) sits on top and each next face tucks under the one before it.
 */
function Face({
  name,
  url,
  listening,
  live,
  spotifyBadge,
  index,
  count,
}: {
  name: string;
  url: string | null;
  listening: boolean;
  live: boolean;
  /** 'left' on the top face, 'top' on a face tucked under another (its left edge is covered). */
  spotifyBadge: 'left' | 'top' | null;
  index: number;
  count: number;
}) {
  return (
    <View style={[styles.friendFace, listening && styles.friendFaceListening, index > 0 && styles.faceTucked, { zIndex: count - index }]}>
      <Avatar name={name} url={url} size={FACE_PT} />
      {live ? <View style={styles.liveDot} /> : null}
      {spotifyBadge ? (
        <View style={[styles.spBadge, spotifyBadge === 'left' ? styles.spBadgeLeft : styles.spBadgeTop]}>
          <SpotifyLogo size={10} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Friends that share a spot at this zoom (cluster.layoutMap): up to three faces over "Ana +2",
 * hanging under their venue / cluster bubble, or centred on a live friend's point. Each face carries
 * its own live dot and lime ring; the Spotify badge goes on the first listening face drawn, and
 * stackFaces pulls a listener in front of anyone folded into "+N".
 */
function FriendStackPin({
  stack,
  listening,
  onPress,
}: {
  stack: FriendStack<MapPerson>;
  listening: ReadonlySet<string>;
  onPress: () => void;
}) {
  const faces = stackFaces(stack.members, listening);
  const firstListener = faces.findIndex((f) => listening.has(f.id));
  const label = stackLabel(stack.members.map((f) => f.name));
  const sk = `${faces.map((f) => `${f.id}:${f.avatarUrl ?? ''}:${listening.has(f.id) ? 1 : 0}:${f.live ? 1 : 0}`).join(',')}|${label}|${stack.hang}`;
  const tracks = useSettling(sk);
  const first = stack.members[0];
  const n = stack.members.length;
  const where = first.live ? 'sharing live location' : 'checked in nearby';
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: stack.lat, longitude: stack.lng }}
      anchor={stackAnchor(stack.hang)}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={Z_FRIENDS}
      accessibilityLabel={`${n > 1 ? `${first.name} and ${n - 1} more` : `${first.name}, ${where}`}${
        stack.members.some((f) => listening.has(f.id)) ? ', listening on Spotify' : ''
      }`}>
      <View style={styles.stack}>
        <View style={styles.faces}>
          {faces.map((f, i) => (
            <Face
              key={f.id}
              name={f.name}
              url={f.avatarUrl}
              listening={listening.has(f.id)}
              live={f.live}
              spotifyBadge={i === firstListener ? (i === 0 ? 'left' : 'top') : null}
              index={i}
              count={faces.length}
            />
          ))}
        </View>
        <Text style={styles.friendLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </Marker>
  );
}

function MePin({ me }: { me: NonNullable<MeFix> }) {
  return (
    <Marker
      coordinate={{ latitude: me.lat, longitude: me.lng }}
      anchor={{ x: 0.5, y: 0.5 }}
      tracksViewChanges={false}
      zIndex={50}
      accessibilityLabel="You are here">
      <View style={styles.meHalo2}>
        <View style={styles.meHalo}>
          <View style={styles.meDot} />
        </View>
      </View>
    </Marker>
  );
}

type HaloSpot = { key: string; lat: number; lng: number; level: BusyLevel; padPt: number };

/**
 * The busy halos: two map Circles per spot (a still core sized by level, and a ripple that grows
 * out of it and fades), re-fit to screen points from the current region. Native overlays, so the
 * ripple re-renders only these Circles, never a marker bitmap. Still (core only) under Reduce
 * Motion, while the app is not active, and while the Map tab is not focused.
 */
function BusyHalos({ spots, region, width, animate }: { spots: HaloSpot[]; region: Region | null; width: number; animate: boolean }) {
  const reduceMotion = useReduceMotion();
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => setAppActive(st === 'active'));
    return () => sub.remove();
  }, []);
  const run = animate && appActive && !reduceMotion && spots.length > 0;
  const [phase, setPhase] = useState(0);
  useEffect(() => {
    if (!run) return;
    const t = setInterval(() => setPhase((Date.now() % HALO_PERIOD_MS) / HALO_PERIOD_MS), HALO_TICK_MS);
    return () => clearInterval(t);
  }, [run]);
  if (!region || width <= 0 || spots.length === 0) return null;
  // metres per screen point across the visible span
  const mPerPt = (region.longitudeDelta * 111_320 * Math.cos((region.latitude * Math.PI) / 180)) / width;
  return (
    <>
      {spots.map((s) => {
        const core = (HALO_PT[s.level] + s.padPt) * mPerPt;
        const center = { latitude: s.lat, longitude: s.lng };
        // higher levels glow a little stronger
        const coreA = 0.1 + 0.05 * s.level;
        return [
          <Circle
            key={`hc:${s.key}`}
            center={center}
            radius={core}
            fillColor={`rgba(53,208,127,${coreA.toFixed(2)})`}
            strokeColor={`rgba(53,208,127,${(coreA + 0.3).toFixed(2)})`}
            strokeWidth={1.5}
            zIndex={1}
          />,
          run ? (
            <Circle
              key={`hr:${s.key}`}
              center={center}
              radius={core * (1 + 0.7 * phase)}
              fillColor={`rgba(53,208,127,${(0.18 * (1 - phase)).toFixed(3)})`}
              strokeColor={`rgba(53,208,127,${(0.5 * (1 - phase)).toFixed(3)})`}
              strokeWidth={1.5}
              zIndex={1}
            />
          ) : null,
        ];
      })}
    </>
  );
}

export function CampusMap({
  width,
  places,
  venueFriends,
  liveFriends,
  me,
  myPlaceId,
  selectedPlaceId,
  following,
  recenterKey,
  insets,
  onFollowChange,
  onPlacePress,
  onFriendsPress,
  onLiveFriendPress,
  listening = NO_LISTENING,
  focus,
  onDragChange,
  liveliness,
  animateHalos = true,
}: {
  width: number;
  places: LivePlace[];
  /** Friends checked in at a venue who are NOT sharing live location. */
  venueFriends: FriendOnMap[];
  liveFriends: FriendLiveLocation[];
  me: MeFix;
  myPlaceId: string | null;
  selectedPlaceId: string | null;
  following: boolean;
  /** Bumped by the re-centre button: centre on `me` once per value. */
  recenterKey: number;
  /** Floating chrome over the map's top and bottom edges: Google keeps its logo + centre inside. */
  insets: MapInsets;
  onFollowChange: (following: boolean) => void;
  onPlacePress: (p: LivePlace) => void;
  /** A stack of friends (checked in, live, or both), most recent first. */
  onFriendsPress: (userIds: string[]) => void;
  /** A stack of one live friend. */
  onLiveFriendPress: (f: FriendLiveLocation) => void;
  /** Friends whose Spotify is playing and shared with me (friend_activity.now_playing != null). */
  listening?: ReadonlySet<string>;
  /** Pan here once per new key (the "Friends out now" strip). */
  focus?: { lat: number; lng: number; key: number } | null;
  /** true while the user drags the map, false once it settles (the strip collapses meanwhile). */
  onDragChange?: (dragging: boolean) => void;
  /** place_liveliness by place id (27 §2). Empty / absent: no halos, no live dots, pins as before. */
  liveliness?: ReadonlyMap<string, PlaceLiveliness>;
  /** The ripple runs only while this is true (the Map tab is focused). */
  animateHalos?: boolean;
}) {
  const mapRef = useRef<MapView>(null);
  const [initial] = useState<Region | null>(() =>
    me ? { latitude: me.lat, longitude: me.lng, latitudeDelta: FOLLOW_DELTA, longitudeDelta: FOLLOW_DELTA } : regionFor(places)
  );
  const [region, setRegion] = useState<Region | null>(initial);

  // Frame the venues once they arrive if we opened with nothing to frame.
  const placesRegion = useMemo(() => regionFor(places), [places]);
  const [framed, setFramed] = useState(initial != null);
  if (!framed && placesRegion) {
    setFramed(true);
    setRegion(placesRegion);
  }
  useEffect(() => {
    if (framed && placesRegion && !initial) mapRef.current?.animateToRegion(placesRegion, 0);
    // once: when `framed` flips
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [framed]);

  // Follow mode: the camera rides my fix. The re-centre button (recenterKey) always moves it.
  const meLat = me?.lat;
  const meLng = me?.lng;
  const zoomedToMe = useRef(initial != null && me != null);
  useEffect(() => {
    if (!following || meLat == null || meLng == null) return;
    if (!zoomedToMe.current) {
      // the first fix after opening framed on the venues: zoom in on me once
      zoomedToMe.current = true;
      mapRef.current?.animateToRegion(
        { latitude: meLat, longitude: meLng, latitudeDelta: FOLLOW_DELTA, longitudeDelta: FOLLOW_DELTA },
        450
      );
      return;
    }
    mapRef.current?.animateCamera({ center: { latitude: meLat, longitude: meLng } }, { duration: 450 });
  }, [following, meLat, meLng]);
  useEffect(() => {
    if (recenterKey === 0 || meLat == null || meLng == null) return;
    mapRef.current?.animateToRegion(
      { latitude: meLat, longitude: meLng, latitudeDelta: FOLLOW_DELTA, longitudeDelta: FOLLOW_DELTA },
      450
    );
    // only on a new key: a moving fix is the follow effect's job
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterKey]);

  useEffect(() => {
    if (!focus) return;
    mapRef.current?.animateCamera({ center: { latitude: focus.lat, longitude: focus.lng } }, { duration: 450 });
    // only on a new key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key]);
  const dragging = useRef(false);

  // Venues and friends laid out together for this zoom (cluster.layoutMap): labels busiest first
  // (mine / the selected one ahead of all), friends stacked so nothing overlaps.
  const people = useMemo(() => mapPeople(venueFriends, liveFriends), [venueFriends, liveFriends]);
  const layout = useMemo(() => {
    const keep = new Set([myPlaceId, selectedPlaceId].filter((x): x is string => x != null));
    const venues = places.map((p) => {
      const busy = liveliness?.has(p.place_id) ? busyOf(liveliness.get(p.place_id)) : 0;
      const live = liveCountShown(p.live_count);
      return {
        ...p,
        id: p.place_id,
        count: live,
        countLabel: pinCountLabel(p, p.place_id === myPlaceId, busy),
        // a busier spot's label wins a tie; with no liveliness layer, busy is 0 and nothing changes
        priority: p.place_id === selectedPlaceId ? 1e9 : p.place_id === myPlaceId ? 1e8 : (live ?? 0) + busy / 10,
      };
    });
    return layoutMap(venues, people, region, width, keep);
  }, [places, people, region, width, myPlaceId, selectedPlaceId, liveliness]);
  const liveById = useMemo(() => new Map(liveFriends.map((f) => [f.user_id, f])), [liveFriends]);
  const busyAt = (placeId: string): BusyLevel | null => (liveliness?.has(placeId) ? busyOf(liveliness.get(placeId)) : null);

  // Friends checked in at a venue whose faces landed in a stack hanging somewhere else (see header).
  const foldedFaces = useMemo(() => {
    const m = new Map<string, MapPerson[]>();
    for (const st of layout.stacks) {
      for (const f of st.members) {
        if (f.placeId == null || st.key === `v:${f.placeId}`) continue;
        m.set(f.placeId, [...(m.get(f.placeId) ?? []), f]);
      }
    }
    return m;
  }, [layout.stacks]);

  // One halo per drawn spot with a level of 1+: a single venue (pin or dot), or a cluster bubble at
  // its busiest member's level.
  const halos = useMemo(() => {
    if (!liveliness || liveliness.size === 0) return [] as HaloSpot[];
    const out: HaloSpot[] = [];
    for (const c of layout.clusters) {
      if (c.kind === 'cluster') {
        const level = Math.max(0, ...c.items.map((it) => busyOf(liveliness.get(it.place_id)))) as BusyLevel;
        if (level >= 1) out.push({ key: `c:${c.key}`, lat: c.lat, lng: c.lng, level, padPt: CLUSTER_HALO_PAD_PT });
        continue;
      }
      if (layout.hidden.has(c.item.place_id)) continue;
      const level = busyOf(liveliness.get(c.item.place_id));
      if (level >= 1) out.push({ key: c.item.place_id, lat: c.item.lat, lng: c.item.lng, level, padPt: 0 });
    }
    return out;
  }, [layout, liveliness]);

  const onRegionChangeComplete = (r: MapRegion, details?: Details) => {
    setRegion(r);
    if (dragging.current) {
      dragging.current = false;
      onDragChange?.(false);
    }
    if (details?.isGesture && following) onFollowChange(false);
  };

  return (
    <MapView
      ref={mapRef}
      provider={MAP_PROVIDER}
      customMapStyle={MAP_STYLE}
      style={StyleSheet.absoluteFill}
      initialRegion={initial ?? undefined}
      mapPadding={{ top: insets.top, bottom: insets.bottom, left: 0, right: 0 }}
      onRegionChangeComplete={onRegionChangeComplete}
      onPanDrag={() => {
        if (following) onFollowChange(false);
        if (!dragging.current) {
          dragging.current = true;
          onDragChange?.(true);
        }
      }}
      showsUserLocation={false}
      showsMyLocationButton={false}
      showsPointsOfInterests={false}
      showsBuildings={false}
      showsIndoors={false}
      showsTraffic={false}
      toolbarEnabled={false}
      rotateEnabled={false}
      pitchEnabled={false}
      moveOnMarkerPress={false}>
      <BusyHalos spots={halos} region={region} width={width} animate={animateHalos} />
      {layout.clusters.map((c) => {
        if (c.kind === 'cluster') {
          return (
            <ClusterPin
              key={`cl:${c.key}`}
              lat={c.lat}
              lng={c.lng}
              n={c.items.length}
              count={c.count}
              tint={MAP_GROUP_COLOR[groupOf(c.items[0].category)]}
              live={c.items.some((it) => (busyAt(it.place_id) ?? 0) >= 1)}
              onPress={() => {
                const r = regionFor(c.items, 0.003);
                if (r) mapRef.current?.animateToRegion(r, 400);
              }}
            />
          );
        }
        // a dot a friend stack would cover waits for the next zoom level
        if (layout.hidden.has(c.item.place_id)) return null;
        return (
          <PlacePin
            key={c.item.place_id}
            place={c.item}
            mine={c.item.place_id === myPlaceId}
            selected={c.item.place_id === selectedPlaceId}
            compact={!layout.labelled.has(c.item.place_id)}
            busy={busyAt(c.item.place_id)}
            faces={foldedFaces.get(c.item.place_id) ?? NO_FACES}
            onPress={() => onPlacePress(c.item)}
          />
        );
      })}
      {layout.stacks.map((st) => {
        const solo = st.members.length === 1 ? liveById.get(st.members[0].id) : undefined;
        return (
          <FriendStackPin
            key={`fs:${st.key}`}
            stack={st}
            listening={listening}
            onPress={() => (solo ? onLiveFriendPress(solo) : onFriendsPress(st.members.map((m) => m.id)))}
          />
        );
      })}
      {me ? <MePin me={me} /> : null}
    </MapView>
  );
}

const styles = StyleSheet.create({
  pinWrap: { alignItems: 'center' },
  pin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 8,
    paddingRight: 4,
    paddingVertical: 4,
    borderRadius: 12,
    maxWidth: 170,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  pinNoCount: { paddingRight: 8 },
  pinLive: { justifyContent: 'center', height: 15 },
  pinLiveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: LIVE_GREEN, borderWidth: 1, borderColor: '#ffffff' },
  // Faces sit on the pill's top edge, inside the marker's bounds (the anchor stays the tail tip).
  pinFaces: { flexDirection: 'row', marginBottom: -5, zIndex: 2, elevation: 4 },
  pinFace: { borderRadius: 999, borderWidth: 1.5, borderColor: '#ffffff', backgroundColor: '#ffffff' },
  pinFaceTucked: { marginLeft: -5 },
  dotHit: { padding: 6 },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#ffffff' },
  pinRing: { borderWidth: 2, borderColor: '#ffffff' },
  pinName: { color: '#ffffff', fontSize: 11, fontWeight: '800', flexShrink: 1 },
  pinCount: { backgroundColor: 'rgba(0,0,0,0.30)', borderRadius: 8, paddingHorizontal: 5, minWidth: 18, alignItems: 'center' },
  pinCountText: { color: '#ffffff', fontSize: 10.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  pinTail: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  cluster: {
    minWidth: 46,
    height: 46,
    borderRadius: 23,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderWidth: 3,
  },
  clusterN: { color: '#1a1426', fontSize: 15, fontWeight: '900', lineHeight: 17 },
  clusterLive: {
    position: 'absolute',
    top: 3,
    right: 5,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: LIVE_GREEN,
    borderWidth: 1,
    borderColor: '#ffffff',
  },
  clusterSub: { color: '#6b6480', fontSize: 8.5, fontWeight: '700' },
  // Exactly STACK_H tall and no wider than STACK_W (cluster.stackBox is the collision box and
  // stackAnchor's fraction is of this height); the 4-pt side padding only keeps badges in the bitmap.
  stack: { height: STACK_H, maxWidth: STACK_W, paddingHorizontal: 4, alignItems: 'center' },
  faces: { flexDirection: 'row' },
  friendFace: {
    borderRadius: 999,
    borderWidth: FACE_RING,
    borderColor: '#ffffff',
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  friendFaceListening: { borderColor: LISTENING_GREEN },
  faceTucked: { marginLeft: -FACE_TUCK },
  spBadge: {
    position: 'absolute',
    width: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spBadgeLeft: { left: -4, bottom: -3 },
  spBadgeTop: { right: -4, top: 0 },
  liveDot: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: '#35d07f',
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  friendLabel: {
    marginTop: 2,
    height: STACK_LABEL_H,
    lineHeight: STACK_LABEL_H,
    includeFontPadding: false,
    maxWidth: STACK_W - 8,
    color: '#1a1426',
    fontSize: 10,
    fontWeight: '800',
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 5,
    borderRadius: 6,
    overflow: 'hidden',
  },
  initials: { backgroundColor: '#7b6bd6', alignItems: 'center', justifyContent: 'center' },
  initialsText: { color: '#ffffff', fontWeight: '800' },
  meHalo2: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,122,61,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  meHalo: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,122,61,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  meDot: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#ff5a1f', borderWidth: 3, borderColor: '#ffffff' },
});
