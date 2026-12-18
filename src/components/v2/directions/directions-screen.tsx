import { Ionicons } from '@expo/vector-icons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { useCampusVerified } from '@/hooks/use-campus-verified';
import { track } from '@/lib/analytics';
import { getFriendLiveLocations } from '@/lib/api/live-location';
import { fetchFriendsOnMap } from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import { fetchWalkingRoute, openDirections, type LatLng, type WalkingRoute } from '@/lib/directions';
import { requestLocation, useLocationEngine, useLocationEngineHost } from '@/lib/location/engine';

import { buildMapFriends, destination, firstName, type MapFriend } from '../map/map-friends';
import { MAP_PROVIDER, MAP_STYLE } from '../map/map-style';
import {
  agoLabel,
  ARRIVED_M,
  currentStepIndex,
  estimateWalk,
  formatDistance,
  formatMinutes,
  metres,
  OFF_ROUTE_M,
  projectOnRoute,
  REROUTE_MIN_MS,
  routeLength,
  stepStarts,
  TARGET_MOVED_M,
} from './route-geo';

// IN-APP DIRECTIONS (spec 24 item 5, mock E). Opened from a friend card's Directions (userId) or a
// place screen's Directions (placeId). A blue walking route from my fix to:
//   • the friend's LIVE point while they share it with me (friends_on_map / get_friend_live_locations,
//     re-read every 15 s), else their venue — map-friends.destination() is the one rule, so a friend
//     who stops sharing switches to their venue on the next read;
//   • the place's centroid.
// Start follows me with a next-turn banner. The route is recomputed when I'm >30 m off it or the
// target moved >50 m, never more than once per 30 s. Routes come from the `routes` edge function
// (Google Routes API, server key); when it fails the line is dashed and straight, and says so.
// "Open in Google Maps" is the old hand-off (openDirections), unchanged.

const BLUE = '#1a73e8';
const GREEN = '#188038';
const LIVE = '#35d07f';
const FRIEND_POLL_MS = 15_000;
const EVAL_MS = 3_000;

type Target = {
  lat: number;
  lng: number;
  /** What Google Maps is told the destination is called. */
  label: string;
  kind: 'live' | 'venue' | 'place';
  /** live: when their point was last updated. */
  updatedAt: string | null;
  /** venue: the venue's name. */
  venueName: string | null;
};

type RouteState =
  | { kind: 'route'; route: WalkingRoute; target: LatLng; at: number }
  | { kind: 'estimate'; target: LatLng; at: number };

function num(v: string | string[] | undefined): number | null {
  const s = Array.isArray(v) ? v[0] : v;
  if (s == null || s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function str(v: string | string[] | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s : null;
}

function lowerFirst(s: string): string {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** Google's instruction can carry a second line ("Destination will be on the right"): first line only. */
function firstLine(s: string): string {
  return s.split('\n')[0]?.trim() ?? '';
}

function maneuverIcon(m: string | null | undefined): keyof typeof Ionicons.glyphMap {
  switch (m) {
    case 'TURN_LEFT':
    case 'TURN_SHARP_LEFT':
    case 'UTURN_LEFT':
      return 'return-up-back';
    case 'TURN_RIGHT':
    case 'TURN_SHARP_RIGHT':
    case 'UTURN_RIGHT':
      return 'return-up-forward';
    case 'TURN_SLIGHT_LEFT':
    case 'FORK_LEFT':
    case 'RAMP_LEFT':
    case 'MERGE':
      return 'arrow-up';
    case 'ROUNDABOUT_LEFT':
    case 'ROUNDABOUT_RIGHT':
      return 'refresh';
    default:
      return 'arrow-up';
  }
}

/** Android snapshots a custom marker once tracksViewChanges goes false: let it settle per content. */
function useSettling(key: string): boolean {
  const [settledKey, setSettledKey] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettledKey(key), 1500);
    return () => clearTimeout(t);
  }, [key]);
  return settledKey !== key;
}

function TargetMarker({ target, friend }: { target: Target; friend: { name: string; avatarUrl: string | null } | null }) {
  const sk = `${target.kind}|${friend?.avatarUrl ?? ''}|${friend?.name ?? target.label}`;
  const tracks = useSettling(sk);
  return (
    <Marker
      key={Platform.OS === 'android' ? sk : undefined}
      coordinate={{ latitude: target.lat, longitude: target.lng }}
      anchor={friend ? { x: 0.5, y: 0.5 } : { x: 0.5, y: 1 }}
      tracksViewChanges={tracks}
      zIndex={40}
      accessibilityLabel={friend ? `${friend.name}${target.kind === 'live' ? ', live location' : ''}` : target.label}>
      {friend ? (
        <View collapsable={false} style={[styles.friendRing, { backgroundColor: target.kind === 'live' ? LIVE : '#ffffff' }]}>
          <View style={styles.friendFace}>
            <MatchAvatar name={friend.name} avatarUrl={friend.avatarUrl} size={32} />
          </View>
        </View>
      ) : (
        <View collapsable={false} style={styles.pinWrap}>
          <View style={styles.pin}>
            <Ionicons name="location" size={14} color="#ffffff" />
            <Text style={styles.pinText} numberOfLines={1}>
              {target.label}
            </Text>
          </View>
          <View style={styles.pinTail} />
        </View>
      )}
    </Marker>
  );
}

export function DirectionsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    userId?: string;
    placeId?: string;
    name?: string;
    label?: string;
    lat?: string;
    lng?: string;
  }>();
  const friendId = str(params.userId);
  const paramLat = num(params.lat);
  const paramLng = num(params.lng);
  const paramLabel = str(params.label) ?? 'your destination';
  const paramName = str(params.name);

  const { session } = useAuth();
  const { verified } = useCampusVerified();
  // Ref-counted: keeps the one GPS watcher running even if this opened without the Map underneath.
  useLocationEngineHost(session?.user.id ?? null, verified);
  const engine = useLocationEngine();
  const origin: LatLng | null = engine.status === 'granted' && engine.fix ? { lat: engine.fix.lat, lng: engine.fix.lng } : null;

  // ── the friend, re-read while this is open ──
  const [friend, setFriend] = useState<MapFriend | null>(null);
  const [friendGone, setFriendGone] = useState(false);
  useEffect(() => {
    if (!friendId) return;
    let alive = true;
    const load = async () => {
      try {
        const [venue, live] = await Promise.all([fetchFriendsOnMap(), getFriendLiveLocations().catch(() => [])]);
        if (!alive) return;
        const f = buildMapFriends(venue, live).find((x) => x.userId === friendId) ?? null;
        if (f) {
          setFriend(f);
          setFriendGone(false);
        } else {
          // Not sharing and not checked in anywhere I can see: keep the last known point, say so.
          setFriendGone(true);
        }
      } catch {
        // offline: keep what we had
      }
    };
    void load();
    const t = setInterval(() => void load(), FRIEND_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [friendId]);

  const friendDest = friend ? destination(friend) : null;
  const target: Target | null = friendDest
    ? {
        lat: friendDest.lat,
        lng: friendDest.lng,
        label: friendDest.label,
        kind: friendDest.kind,
        updatedAt: friendDest.kind === 'live' ? (friend?.live?.updatedAt ?? null) : null,
        venueName: friendDest.kind === 'venue' ? (friend?.place?.name ?? null) : null,
      }
    : paramLat != null && paramLng != null
      ? {
          lat: paramLat,
          lng: paramLng,
          label: paramLabel,
          kind: friendId ? 'venue' : 'place',
          updatedAt: null,
          venueName: friendId ? paramLabel : null,
        }
      : null;
  const who = friend ? firstName(friend.name) : (paramName ?? null);

  // ── the route ──
  const [navigating, setNavigating] = useState(false);
  const [routeState, setRouteState] = useState<RouteState | null>(null);
  const latest = useRef<{ origin: LatLng | null; target: LatLng | null; navigating: boolean }>({
    origin: null,
    target: null,
    navigating: false,
  });
  const routeRef = useRef<RouteState | null>(null);
  const lastFetchAt = useRef(0);
  const inflight = useRef(false);
  // Unmount only. A per-effect `alive` flag would drop a reroute whenever the fix moved mid-fetch
  // (the cleanup runs on every dep change), and the 30 s throttle would then hold the stale line.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const tLat = target?.lat;
  const tLng = target?.lng;
  const oLat = origin?.lat;
  const oLng = origin?.lng;
  useEffect(() => {
    latest.current = {
      origin: oLat != null && oLng != null ? { lat: oLat, lng: oLng } : null,
      target: tLat != null && tLng != null ? { lat: tLat, lng: tLng } : null,
      navigating,
    };
  }, [oLat, oLng, tLat, tLng, navigating]);

  useEffect(() => {
    const evaluate = async () => {
      const { origin: o, target: t, navigating: nav } = latest.current;
      if (!o || !t || inflight.current) return;
      const prev = routeRef.current;
      let reason: string | null = null;
      if (!prev) reason = 'open';
      else if (metres(prev.target, t) > TARGET_MOVED_M) reason = 'target_moved';
      else if (prev.kind === 'route' && projectOnRoute(o, prev.route.points).offM > OFF_ROUTE_M) reason = 'off_route';
      else if (prev.kind === 'estimate') reason = 'retry';
      if (!reason) return;
      if (prev && Date.now() - lastFetchAt.current < REROUTE_MIN_MS) return;
      inflight.current = true;
      lastFetchAt.current = Date.now();
      const route = await fetchWalkingRoute(o, t);
      inflight.current = false;
      if (!mounted.current) return;
      track('directions_route_fetched', {
        source: route ? (route.cached ? 'cache' : 'routes_api') : 'estimate',
        upstream: route ? !route.cached : false,
        reason,
        navigating: nav,
      });
      // A failed retry keeps a real route we already have (it's still a better line than a guess).
      if (!route && prev?.kind === 'route' && reason === 'retry') return;
      const next: RouteState = route
        ? { kind: 'route', route, target: t, at: Date.now() }
        : { kind: 'estimate', target: t, at: Date.now() };
      routeRef.current = next;
      setRouteState(next);
    };
    void evaluate();
    const timer = setInterval(() => void evaluate(), EVAL_MS);
    return () => clearInterval(timer);
    // Re-run at once when the fix or the target first appears / changes; the interval covers the rest.
  }, [oLat, oLng, tLat, tLng]);

  // ── a clock for "updated 20s ago" ──
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(t);
  }, []);

  // ── keep the screen on while navigating ──
  useEffect(() => {
    if (!navigating) return;
    activateKeepAwakeAsync('philoi-directions').catch(() => {});
    return () => {
      deactivateKeepAwake('philoi-directions').catch(() => {});
    };
  }, [navigating]);

  // ── progress along the route ──
  const route = routeState?.kind === 'route' ? routeState.route : null;
  const routeLen = useMemo(() => (route ? routeLength(route.points) : 0), [route]);
  const starts = useMemo(() => (route ? stepStarts(route.steps, route.points) : []), [route]);
  const progress = route && origin ? projectOnRoute(origin, route.points) : null;
  const along = progress ? Math.min(progress.alongM, routeLen) : 0;

  let durationS: number | null = null;
  let distanceM: number | null = null;
  const estimate = routeState?.kind === 'estimate';
  if (route) {
    const left = routeLen > 0 ? Math.max(0, 1 - along / routeLen) : 1;
    durationS = route.durationS * left;
    distanceM = route.distanceM * left;
  } else if (estimate && origin && target) {
    const e = estimateWalk(origin, target);
    durationS = e.durationS;
    distanceM = e.distanceM;
  }
  const arrived = !!(origin && target && metres(origin, target) <= ARRIVED_M);

  // ── the camera ──
  const mapRef = useRef<MapView>(null);
  const [cardH, setCardH] = useState(220);
  // react-native-maps 1.27 (Android) calls GoogleMap.setPadding on every mapPadding change once the
  // view has a size, even before the GoogleMap exists: the card's onLayout changed cardH in that
  // window and the NPE took down the whole React host (blank screen, app restart). So mapPadding is
  // only passed after onMapReady.
  const [mapReady, setMapReady] = useState(false);
  const routeAt = routeState?.at ?? 0;
  useEffect(() => {
    if (navigating || !routeAt || !mapReady) return;
    const { origin: o, target: t } = latest.current;
    const pts = routeRef.current?.kind === 'route' ? routeRef.current.route.points : [];
    const coords = [...pts, ...(o ? [o] : []), ...(t ? [t] : [])].map((p) => ({ latitude: p.lat, longitude: p.lng }));
    if (coords.length < 2) return;
    mapRef.current?.fitToCoordinates(coords, {
      edgePadding: { top: insets.top + 70, bottom: cardH + 30, left: 50, right: 50 },
      animated: true,
    });
    // per new route, when Start ends, and when the card changes height
  }, [routeAt, navigating, insets.top, cardH, mapReady]);
  useEffect(() => {
    if (!navigating || !mapReady || oLat == null || oLng == null) return;
    mapRef.current?.animateCamera({ center: { latitude: oLat, longitude: oLng }, zoom: 18 }, { duration: 500 });
  }, [navigating, mapReady, oLat, oLng]);

  // ── the banner (Start only) ──
  let banner: { icon: keyof typeof Ionicons.glyphMap; main: string; sub: string | null } | null = null;
  if (navigating) {
    if (arrived) {
      banner = { icon: 'flag', main: "You've arrived", sub: who && target?.kind !== 'place' ? `${who} should be right around you` : null };
    } else if (route && route.steps.length > 0) {
      const i = currentStepIndex(along, starts);
      const cur = route.steps[i];
      const next = route.steps[i + 1];
      const curText = firstLine(cur.instruction) || `Head toward ${who ?? target?.label ?? 'your destination'}`;
      if (next && starts[i + 1] != null) {
        const toNext = Math.max(0, starts[i + 1] - along);
        banner = {
          icon: maneuverIcon(toNext < 40 ? next.maneuver : cur.maneuver),
          main: toNext < 40 ? firstLine(next.instruction) || curText : curText,
          sub: toNext < 40 ? `In ${formatDistance(toNext)}` : `Then ${lowerFirst(firstLine(next.instruction))} in ${formatDistance(toNext)}`,
        };
      } else {
        banner = { icon: maneuverIcon(cur.maneuver), main: curText, sub: distanceM != null ? `${formatDistance(distanceM)} to go` : null };
      }
    } else if (target) {
      banner = {
        icon: 'navigate',
        main: `Head toward ${who ?? target.label}`,
        sub: distanceM != null ? `${formatDistance(distanceM)} away · straight-line estimate` : null,
      };
    }
  }

  // ── the card's lines ──
  const toLine = !target
    ? null
    : target.kind === 'place'
      ? `To ${target.label}`
      : friendId && !friend
        ? friendGone
          ? `To ${who ?? 'them'} · last known spot`
          : `To ${who ?? target.label}`
        : target.kind === 'live'
          ? `To ${who ?? target.label} · live location${target.updatedAt ? `, updated ${agoLabel(target.updatedAt, now)}` : ''}`
          : `To ${who ?? 'them'} · at ${target.venueName ?? target.label}`;

  let note: string | null = null;
  if (estimate) note = "Couldn't load a walking route, so this is a straight-line estimate.";
  else if (friendId && !friend) note = null;
  else if (target?.kind === 'live' && who) note = `The route updates as ${who} moves. If ${who} stops sharing, it switches to their venue.`;
  else if (target?.kind === 'venue' && who) note = `${who} isn't sharing live location with you, so this goes to their venue.`;

  const needsLocation = engine.status === 'denied' || engine.status === 'undetermined' || (engine.status === 'granted' && !engine.precise);
  const locating = !needsLocation && !origin;

  const openGoogle = () => {
    if (target) void openDirections({ lat: target.lat, lng: target.lng, label: target.label });
  };

  // The first frame only; the camera effects take over after.
  const [initialRegion] = useState(() => {
    const c = target ?? origin;
    return c ? { latitude: c.lat, longitude: c.lng, latitudeDelta: 0.008, longitudeDelta: 0.008 } : undefined;
  });

  const line: LatLng[] = route ? route.points : estimate && origin && target ? [origin, target] : [];

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <MapView
        ref={mapRef}
        provider={MAP_PROVIDER}
        customMapStyle={MAP_STYLE}
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        onMapReady={() => setMapReady(true)}
        mapPadding={mapReady ? { top: insets.top + 60, bottom: cardH, left: 0, right: 0 } : undefined}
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
        {line.length >= 2 ? (
          <Polyline
            coordinates={line.map((p) => ({ latitude: p.lat, longitude: p.lng }))}
            strokeColor={BLUE}
            strokeWidth={6}
            lineCap="round"
            lineJoin="round"
            lineDashPattern={estimate ? [10, 10] : undefined}
            zIndex={5}
          />
        ) : null}
        {target ? (
          <TargetMarker
            target={target}
            friend={friendId ? { name: friend?.name ?? who ?? target.label, avatarUrl: friend?.avatarUrl ?? null } : null}
          />
        ) : null}
        {origin ? (
          <Marker
            coordinate={{ latitude: origin.lat, longitude: origin.lng }}
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
            zIndex={50}
            accessibilityLabel="You are here">
            <View collapsable={false} style={styles.meHalo}>
              <View style={styles.meDot} />
            </View>
          </Marker>
        ) : null}
      </MapView>

      {banner ? (
        <View style={[styles.banner, { top: insets.top + 8 }]} accessibilityLiveRegion="polite" accessibilityRole="summary">
          <Ionicons name={banner.icon} size={24} color={BLUE} />
          <View style={{ flex: 1 }}>
            <Text style={styles.bannerMain} numberOfLines={2}>
              {banner.main}
            </Text>
            {banner.sub ? (
              <Text style={styles.bannerSub} numberOfLines={1}>
                {banner.sub}
              </Text>
            ) : null}
          </View>
        </View>
      ) : (
        <Pressable
          onPress={() => router.back()}
          style={[styles.back, { top: insets.top + 8 }]}
          accessibilityRole="button"
          accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={22} color="#111111" />
        </Pressable>
      )}

      <View
        style={[styles.sheet, { paddingBottom: insets.bottom + 18 }]}
        onLayout={(e) => setCardH(Math.round(e.nativeEvent.layout.height))}>
        <View style={styles.grab} />
        {needsLocation ? (
          <>
            <Text style={styles.title}>Turn on location</Text>
            <Text style={styles.to}>Philoi needs your precise location to draw the walking route.</Text>
          </>
        ) : locating || durationS == null || distanceM == null ? (
          <>
            <Text style={styles.titleDim}>{locating ? 'Finding you…' : 'Finding a route…'}</Text>
            {toLine ? (
              <Text style={styles.to} numberOfLines={1}>
                {toLine}
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.etaRow}>
              <Text style={styles.eta}>{estimate ? `About ${formatMinutes(durationS)}` : formatMinutes(durationS)}</Text>
              <Text style={styles.etaSub}>
                ({formatDistance(distanceM)}) · walking{estimate ? ' · estimate' : ''}
              </Text>
            </View>
            {toLine ? (
              <Text style={styles.to} numberOfLines={1}>
                {toLine}
              </Text>
            ) : null}
          </>
        )}

        <View style={styles.buttons}>
          {needsLocation ? (
            <Pressable onPress={() => void requestLocation()} style={[styles.btn, styles.btnPrimary]} accessibilityRole="button">
              <Text style={styles.btnPrimaryText}>Turn on location</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => setNavigating((v) => !v)}
              disabled={!origin || !target}
              style={[styles.btn, navigating ? styles.btnEnd : styles.btnPrimary, (!origin || !target) && styles.btnOff]}
              accessibilityRole="button"
              accessibilityLabel={navigating ? 'End directions' : 'Start directions'}>
              <Ionicons name={navigating ? 'close' : 'navigate'} size={16} color="#ffffff" />
              <Text style={styles.btnPrimaryText}>{navigating ? 'End' : 'Start'}</Text>
            </Pressable>
          )}
          <Pressable
            onPress={openGoogle}
            disabled={!target}
            style={[styles.btn, styles.btnSecondary, !target && styles.btnOff]}
            accessibilityRole="button">
            <Text style={styles.btnSecondaryText} numberOfLines={1}>
              Open in Google Maps
            </Text>
          </Pressable>
        </View>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f1e4' },
  back: {
    position: 'absolute',
    left: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  banner: {
    position: 'absolute',
    left: 12,
    right: 12,
    backgroundColor: '#ffffff',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  bannerMain: { color: '#111111', fontSize: 16, fontWeight: '800' },
  bannerSub: { color: '#555555', fontSize: 12.5, marginTop: 2 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: -2 },
    elevation: 10,
  },
  grab: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: '#dddddd', marginBottom: 12 },
  etaRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
  eta: { color: GREEN, fontSize: 24, fontWeight: '900' },
  etaSub: { color: '#555555', fontSize: 14 },
  title: { color: '#111111', fontSize: 20, fontWeight: '900' },
  titleDim: { color: '#555555', fontSize: 18, fontWeight: '800' },
  to: { color: '#555555', fontSize: 13, marginTop: 3, marginBottom: 12 },
  buttons: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    height: 44,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  btnPrimary: { backgroundColor: BLUE },
  btnEnd: { backgroundColor: '#d93025' },
  btnSecondary: { backgroundColor: '#f1f3f4' },
  btnOff: { opacity: 0.5 },
  btnPrimaryText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  btnSecondaryText: { color: '#111111', fontSize: 14, fontWeight: '800' },
  note: { color: '#777777', fontSize: 12, lineHeight: 16, marginTop: 10 },
  friendRing: { width: 40, height: 40, borderRadius: 20, padding: 2, alignItems: 'center', justifyContent: 'center' },
  friendFace: { borderRadius: 18, borderWidth: 2, borderColor: '#ffffff', overflow: 'hidden' },
  pinWrap: { alignItems: 'center' },
  pin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 190,
    backgroundColor: BLUE,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pinText: { color: '#ffffff', fontSize: 11.5, fontWeight: '800', flexShrink: 1 },
  pinTail: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: BLUE,
  },
  meHalo: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(26,115,232,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  meDot: { width: 16, height: 16, borderRadius: 8, backgroundColor: BLUE, borderWidth: 3, borderColor: '#ffffff' },
});
