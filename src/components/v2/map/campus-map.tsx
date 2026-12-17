import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, type Details, type Region as MapRegion } from 'react-native-maps';

import { SpotifyLogo } from '@/components/integrations/spotify-attribution';
import { LISTENING_GREEN } from '@/components/integrations/profile-integration-blocks';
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

export type MapInsets = { top: number; bottom: number };
export type MeFix = { lat: number; lng: number } | null;

/** Opening zoom on my fix: a few blocks across. */
const FOLLOW_DELTA = 0.006;
const NO_LISTENING: ReadonlySet<string> = new Set();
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
  useEffect(() => {
    const t = setTimeout(() => setSettledKey(key), 1500);
    return () => clearTimeout(t);
  }, [key]);
  return settledKey !== key;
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

/** A venue pin's count text: the live number, "you" where I'm checked in under the threshold, else none. */
export function pinCountLabel(place: LivePlace, mine: boolean): string | null {
  return formatCount(place.live_count) ?? (mine ? 'you' : null);
}

function PlacePin({
  place,
  mine,
  selected,
  compact,
  onPress,
}: {
  place: LivePlace;
  mine: boolean;
  selected: boolean;
  /** Its label would overlap a busier neighbour at this zoom: a dot, the sheet still opens on tap. */
  compact: boolean;
  onPress: () => void;
}) {
  const tint = MAP_GROUP_COLOR[groupOf(place.category)];
  const count = pinCountLabel(place, mine);
  const sk = `${place.name}|${count}|${mine}|${selected}|${compact}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: place.lat, longitude: place.lng }}
      anchor={compact ? { x: 0.5, y: 0.5 } : { x: 0.5, y: 1 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={compact ? (selected || mine ? Z_DOT_KEPT : Z_DOT) : selected ? 30 : mine ? 20 : 10}
      accessibilityLabel={`${place.name}, ${place.live_count != null ? `${formatCount(place.live_count)} here` : mine ? "you're here" : 'fewer than 8 here'}`}>
      {compact ? (
        <View style={styles.dotHit}>
          <View style={[styles.dot, { backgroundColor: tint }]} />
        </View>
      ) : (
        <View style={styles.pinWrap}>
          <View style={[styles.pin, { backgroundColor: tint }, count == null && styles.pinNoCount, (mine || selected) && styles.pinRing]}>
            <Text style={styles.pinName} numberOfLines={1}>
              {place.name}
            </Text>
            {count != null ? (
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
  onPress,
}: {
  lat: number;
  lng: number;
  n: number;
  count: number | null;
  tint: string;
  onPress: () => void;
}) {
  const sk = `${n}|${count}|${tint}`;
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
    const venues = places.map((p) => ({
      ...p,
      id: p.place_id,
      count: p.live_count,
      countLabel: pinCountLabel(p, p.place_id === myPlaceId),
      priority: p.place_id === selectedPlaceId ? 1e9 : p.place_id === myPlaceId ? 1e8 : (p.live_count ?? 0),
    }));
    return layoutMap(venues, people, region, width, keep);
  }, [places, people, region, width, myPlaceId, selectedPlaceId]);
  const liveById = useMemo(() => new Map(liveFriends.map((f) => [f.user_id, f])), [liveFriends]);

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
