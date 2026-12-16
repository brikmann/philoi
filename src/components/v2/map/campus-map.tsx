import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, type Details, type Region as MapRegion } from 'react-native-maps';

import type { FriendLiveLocation } from '@/lib/api/live-location';
import type { FriendOnMap, LivePlace } from '@/lib/api/presence';

import { clusterPlaces, groupOf, MAP_GROUP_COLOR, regionFor, type Region } from './cluster';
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
//
// Following: the camera tracks my fix while `following`; any pan/zoom gesture turns it off (the
// re-centre button turns it back on).

export type MapInsets = { top: number; bottom: number };
export type MeFix = { lat: number; lng: number } | null;

/** Opening zoom on my fix: a few blocks across. */
const FOLLOW_DELTA = 0.006;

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

function PlacePin({ place, mine, selected, onPress }: { place: LivePlace; mine: boolean; selected: boolean; onPress: () => void }) {
  const tint = MAP_GROUP_COLOR[groupOf(place.category)];
  const count = place.live_count != null ? String(place.live_count) : mine ? 'you' : null;
  const sk = `${place.name}|${count}|${mine}|${selected}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: place.lat, longitude: place.lng }}
      anchor={{ x: 0.5, y: 1 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={selected ? 30 : mine ? 20 : 10}
      accessibilityLabel={`${place.name}, ${place.live_count != null ? `${place.live_count} here` : mine ? "you're here" : 'fewer than 8 here'}`}>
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
      accessibilityLabel={`${n} spots${count != null ? `, ${count} here` : ''}. Zoom in`}>
      <View style={[styles.cluster, { borderColor: tint }]}>
        <Text style={styles.clusterN}>{n}</Text>
        <Text style={styles.clusterSub}>{count != null ? `${count} here` : 'spots'}</Text>
      </View>
    </Marker>
  );
}

function LiveFriendPin({ f, onPress }: { f: FriendLiveLocation; onPress: () => void }) {
  const sk = `${f.user_id}|${f.avatar_url ?? ''}|${f.display_name}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: f.lat, longitude: f.lng }}
      anchor={{ x: 0.5, y: 0.4 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={40}
      accessibilityLabel={`${f.display_name}, sharing live location`}>
      <View style={styles.friendWrap}>
        <View style={styles.friendFace}>
          <Avatar name={f.display_name} url={f.avatar_url} size={30} />
          <View style={styles.liveDot} />
        </View>
        <Text style={styles.friendLabel} numberOfLines={1}>
          {f.display_name.split(/\s+/)[0]}
        </Text>
      </View>
    </Marker>
  );
}

function VenueFriendsPin({ list, onPress }: { list: FriendOnMap[]; onPress: () => void }) {
  const first = list[0];
  // No "· 2m" here: updated_at is the last presence refresh, not when they arrived (spec 24), and a
  // label that changed every minute re-rendered the bitmap every minute.
  const label = `${first.display_name.split(/\s+/)[0]}${list.length > 1 ? ` +${list.length - 1}` : ''}`;
  const sk = `${list.map((f) => `${f.user_id}:${f.avatar_url ?? ''}`).join(',')}|${label}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={remountKey(sk)}
      coordinate={{ latitude: first.lat, longitude: first.lng }}
      anchor={{ x: 0.5, y: -0.15 }}
      onPress={onPress}
      tracksViewChanges={tracks}
      zIndex={35}
      accessibilityLabel={`${label} at ${first.place_name}`}>
      <View style={styles.friendWrap}>
        <View style={styles.faces}>
          {list.slice(0, 3).map((f, i) => (
            <View key={f.user_id} style={[styles.friendFace, i > 0 && { marginLeft: -10 }]}>
              <Avatar name={f.display_name} url={f.avatar_url} size={26} />
            </View>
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
  onFriendsPress: (atVenue: FriendOnMap[]) => void;
  onLiveFriendPress: (f: FriendLiveLocation) => void;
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

  const clusters = useMemo(
    () => clusterPlaces(places.map((p) => ({ ...p, id: p.place_id, count: p.live_count })), region, width),
    [places, region, width]
  );

  // Non-sharing friends, grouped per venue (one marker per venue, faces stacked).
  const venueGroups = useMemo(() => {
    const live = new Set(liveFriends.map((f) => f.user_id));
    const by = new Map<string, FriendOnMap[]>();
    for (const f of venueFriends) {
      if (live.has(f.user_id)) continue; // a live position wins over the venue
      const list = by.get(f.place_id);
      if (list) list.push(f);
      else by.set(f.place_id, [f]);
    }
    return [...by.values()].map((l) => [...l].sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
  }, [venueFriends, liveFriends]);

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
      {clusters.map((c) =>
        c.kind === 'single' ? (
          <PlacePin
            key={c.item.place_id}
            place={c.item}
            mine={c.item.place_id === myPlaceId}
            selected={c.item.place_id === selectedPlaceId}
            onPress={() => onPlacePress(c.item)}
          />
        ) : (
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
        )
      )}
      {venueGroups.map((list) => (
        <VenueFriendsPin key={`vf:${list[0].place_id}`} list={list} onPress={() => onFriendsPress(list)} />
      ))}
      {liveFriends.map((f) => (
        <LiveFriendPin key={`lf:${f.user_id}`} f={f} onPress={() => onLiveFriendPress(f)} />
      ))}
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
  friendWrap: { alignItems: 'center', maxWidth: 120 },
  faces: { flexDirection: 'row' },
  friendFace: {
    borderRadius: 999,
    borderWidth: 2.5,
    borderColor: '#ffffff',
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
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
