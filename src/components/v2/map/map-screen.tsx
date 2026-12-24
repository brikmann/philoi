import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { VenueInsightsAsk } from '@/components/faculty/venue-insights-ask';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { useCampusVerified } from '@/hooks/use-campus-verified';
import { useFriendActivity } from '@/hooks/use-friend-activity';
import {
  getFriendLiveLocations,
  LiveLocationUnavailableError,
  stopLiveLocationSharing,
  type FriendLiveLocation,
} from '@/lib/api/live-location';
import { fetchCampusPulse, type CampusPulse, type PlaceLiveliness } from '@/lib/api/live26';
import {
  fetchFriendAlertMutes,
  fetchFriendsOnMap,
  fetchPlaceLiveCounts,
  fetchPlaceLivelinessById,
  PresenceUnavailableError,
  setFriendAlertMuted,
  type FriendOnMap,
  type LivePlace,
} from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import { centroid, metresBetween } from '@/lib/campus-geo';
import { getErrorMessage } from '@/lib/errors';
import { useFloatingFooterHeight } from '@/lib/floating-footer';
import {
  askLocationOnce,
  enableBackgroundCheckIn,
  refreshLocationSharing,
  requestLocation,
  setGhostMode,
  syncLocationEnginePresence,
  useLocationEngine,
  useLocationEngineHost,
} from '@/lib/location/engine';

import { V2 } from '../tokens';
import { CampusMap } from './campus-map';
import { groupOf, MAP_FILTER_LABEL, MAP_FILTERS, showsGroup, toggleFilter, type MapFilter } from './cluster';
import { FriendQuickCard } from './friend-card';
import { buildMapFriends, nearestPlaceName, sortFriendsOut, type MapFriend } from './map-friends';
import { FriendsOutStrip } from './friends-out-strip';
import { MapHeader, MapPulseChip } from './map-header';
import {
  fixtureCampusPulse,
  fixtureFriendsOnMap,
  fixtureLiveFriends,
  fixtureLiveliness,
  fixtureNowPlaying,
  fixturePlaces,
  isFixtureUser,
  useMapFixtures,
} from './map-fixtures';
import { MapGhostIcon, MapGhostOnIcon, MapRecenterActiveIcon, MapRecenterIcon } from './map-icons';
import { MAP_CHROME } from './map-style';
import { PlaceSheet } from './place-sheet';

// THE MAP TAB, V4 (spec 21 §A–§C, mocks 2 + 3). A real Google map, full bleed under the status bar
// and the floating bottom bar. Floating over it, top to bottom: the header (＋ · campus · bell), the
// green "You're at {place}" chip when auto check-in has you somewhere, and the multi-select filter
// chips. On the right, above the bottom bar: Re-centre and Ghost. No bottom sheet, no Friends/Places
// pill, no Leave button: check-in and check-out are automatic (lib/location/engine.ts), and Ghost is
// the instant way to disappear.
//
// GATED ON CAMPUS VERIFICATION (FIX-D/E): unverified, the map draws the venues (place_live_counts
// serves the registry with null counts) under a "Verify your campus email" card; no friends, no
// ghost, no check-in, no location prompt.
//
// Who sees what: friends sharing live location → avatars with a green dot (refreshed ~30 s while
// this tab is open); other friends → at their checked-in venue with a time ("12m"); everyone else →
// the venue's aggregate count only.

const REFRESH_MS = 60_000;
const LIVE_REFRESH_MS = 30_000;
const FAB = 40;
const FAB_RIGHT = 12;
const FAB_GAP = 10;
const TOAST_MS = 2400;
/** The background check-in explanation has opened by itself once on this device. */
const BG_ASKED_KEY = 'philoi.map.bgCheckinAsked';
/** Stable empties, so hiding friends doesn't rebuild the merged list every render. */
const NO_LIVE: FriendLiveLocation[] = [];
const NO_VENUE: FriendOnMap[] = [];
/** Within this of the venues' centre, the map frames and follows my fix. */
const ON_CAMPUS_FOLLOW_M = 3000;
const NO_LIVELINESS: ReadonlyMap<string, PlaceLiveliness> = new Map();

function untilLabel(iso: string | null): string {
  if (!iso) return 'until you stop';
  const d = new Date(iso);
  const h = d.getHours();
  return `until ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
}

export function MapScreenV2() {
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const { verified, canVerify, verifyRoute, university } = useCampusVerified();

  useLocationEngineHost(userId, verified);
  const engine = useLocationEngine();
  const ghost = verified && engine.ghost;
  // Dev-only (spec 24 §3a): venue counts + friends come from map-fixtures.ts, in memory. Never in a release build.
  const fixtures = useMapFixtures();

  const [focused, setFocused] = useState(false);
  const [places, setPlaces] = useState<LivePlace[]>([]);
  const [friends, setFriends] = useState<FriendOnMap[]>([]);
  const [liveFriends, setLiveFriends] = useState<FriendLiveLocation[]>([]);
  // 27 §2: busy levels / today / usual / last-active per place, and the campus pulse. Empty and null
  // on a server without 0346/0348: the map then looks exactly as it did.
  const [liveliness, setLiveliness] = useState<ReadonlyMap<string, PlaceLiveliness>>(NO_LIVELINESS);
  const [pulse, setPulse] = useState<CampusPulse | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(0);
  const [headerH, setHeaderH] = useState(0);
  const [filters, setFilters] = useState<ReadonlySet<MapFilter>>(() => new Set());
  const [following, setFollowing] = useState(true);
  const [recenterKey, setRecenterKey] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetPlace, setSheetPlace] = useState<string | null>(null);
  const [bgAskOpen, setBgAskOpen] = useState(false);
  const [card, setCard] = useState<{ friendId: string; nearbyIds: string[] } | null>(null);
  const [mutes, setMutes] = useState<ReadonlySet<string>>(() => new Set());
  const [muteAsk, setMuteAsk] = useState<MapFriend | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const safe = useSafeAreaInsets();
  const footerH = useFloatingFooterHeight();

  // /map?place=<placeId> (the Log's Places deck, "See posts"): open that venue's sheet. Adjusted during
  // render when a NEW param arrives (the tab stays mounted), so closing the sheet sticks.
  const { place: placeParam, friend: friendParam } = useLocalSearchParams<{ place?: string; friend?: string }>();
  const [seenPlaceParam, setSeenPlaceParam] = useState<string | undefined>(undefined);
  if (placeParam !== seenPlaceParam) {
    setSeenPlaceParam(placeParam);
    if (placeParam) setSheetPlace(placeParam);
  }
  // /map?friend=<userId> (an arrival / "is coming" push): open that friend's card once they load.
  const [pendingFriend, setPendingFriend] = useState<string | null>(null);
  const [seenFriendParam, setSeenFriendParam] = useState<string | undefined>(undefined);
  if (friendParam !== seenFriendParam) {
    setSeenFriendParam(friendParam);
    if (friendParam) setPendingFriend(friendParam);
  }

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    try {
      const [p, f] = fixtures
        ? [fixturePlaces(await fetchPlaceLiveCounts().catch(() => [])), fixtureFriendsOnMap()]
        : verified
          ? await Promise.all([fetchPlaceLiveCounts(), fetchFriendsOnMap()])
          : [await fetchPlaceLiveCounts(), [] as FriendOnMap[]];
      setPlaces(p);
      setFriends(f);
      setUnavailable(p.length === 0);
      // Liveliness + pulse never block or blank the map: each failure is just "no layer".
      if (fixtures) {
        setLiveliness(new Map(fixtureLiveliness(p).map((r) => [r.place_id, r])));
        setPulse(fixtureCampusPulse());
      } else {
        void fetchPlaceLivelinessById().then(setLiveliness);
        fetchCampusPulse().then(setPulse, () => {});
      }
      if (verified) void syncLocationEnginePresence();
    } catch {
      // keep the last good frame; a blip should not blank the map
    } finally {
      setLoading(false);
    }
  }, [userId, verified, fixtures]);

  const loadLive = useCallback(async () => {
    if (!userId || !verified) return;
    try {
      setLiveFriends(fixtures ? fixtureLiveFriends() : await getFriendLiveLocations());
    } catch {
      // keep the last positions until the next tick
    }
  }, [userId, verified, fixtures]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void load();
      void loadLive();
      if (verified) void askLocationOnce();
      if (verified) fetchFriendAlertMutes().then(setMutes, () => {});
      const t = setInterval(load, REFRESH_MS);
      const l = setInterval(loadLive, LIVE_REFRESH_MS);
      return () => {
        clearInterval(t);
        clearInterval(l);
        setFocused(false);
      };
    }, [load, loadLive, verified])
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  // The map frames and follows me only near campus; off campus it stays on the venues. An APPROXIMATE
  // grant (Android "Approximate" / iOS Precise Location off) blurs the fix to ~1–3 km: drawing that
  // as "you are here" put the dot blocks away, so it is not drawn; the banner below asks for precise.
  const fix = engine.precise ? engine.fix : null;
  const center = centroid(places);
  const me =
    fix && center && metresBetween(fix.lat, fix.lng, center.lat, center.lng) <= ON_CAMPUS_FOLLOW_M
      ? { lat: fix.lat, lng: fix.lng }
      : null;
  const locOff = engine.status === 'denied' || engine.status === 'unavailable' || engine.status === 'undetermined';
  const locApprox = engine.status === 'granted' && !engine.precise;
  // Background auto check-in: offered once location is on and precise, until "all the time" is granted.
  const bgOffer =
    verified &&
    !ghost &&
    engine.status === 'granted' &&
    engine.precise &&
    (engine.background.status === 'undetermined' || engine.background.status === 'denied');
  const bgFirstAsk = bgOffer && engine.background.status === 'undetermined';

  // ghost hides friends both ways (the server hides me; I don't watch them while hidden)
  const shownPlaces = useMemo(() => places.filter((p) => showsGroup(filters, groupOf(p.category))), [places, filters]);
  const showFriends = verified && !ghost && showsGroup(filters, 'friends');
  const shownLive = showFriends ? liveFriends : NO_LIVE;
  const shownVenueFriends = showFriends ? friends : NO_VENUE;

  // One merged list (venue check-ins + live shares), for the card and the "Friends out now" strip.
  const mapFriends = useMemo(() => buildMapFriends(shownVenueFriends, shownLive), [shownVenueFriends, shownLive]);
  const friendsOut = useMemo(() => sortFriendsOut(mapFriends), [mapFriends]);
  // The card resolves against every visible friend, not the filtered layer: a place sheet still
  // lists who's there under the Campus filter, and tapping one closed the sheet and opened nothing
  // (then popped the card up unasked when you switched back to All). Spec 24, map pass.
  const canSeeFriends = verified && !ghost;
  const allMapFriends = useMemo(
    () => (canSeeFriends ? buildMapFriends(friends, liveFriends) : []),
    [canSeeFriends, friends, liveFriends],
  );
  const byId = useMemo(() => new Map(allMapFriends.map((f) => [f.userId, f])), [allMapFriends]);
  // The Spotify ring (spec 24 §6b): friend_activity's now_playing is non-null only for a friend who
  // is playing AND shares it (the server applies show_now_playing + friendship). Same shared store
  // and 60 s poll the friends list uses; nothing extra is fetched for fixture friends.
  const activity = useFriendActivity(fixtures ? [] : allMapFriends.map((f) => f.userId));
  const listening = useMemo<ReadonlySet<string>>(
    () =>
      fixtures
        ? new Set(fixtureNowPlaying().keys())
        : new Set(Object.values(activity).filter((a) => a.now_playing != null).map((a) => a.user_id)),
    [fixtures, activity]
  );
  const cardFriend = card ? (byId.get(card.friendId) ?? null) : null;
  const cardNearby = card ? card.nearbyIds.map((id) => byId.get(id)).filter((f): f is MapFriend => f != null) : [];
  const openCard = (ids: string[]) => {
    if (ids.length > 0) setCard({ friendId: ids[0], nearbyIds: ids });
  };
  if (pendingFriend && byId.has(pendingFriend)) {
    setPendingFriend(null);
    setCard({ friendId: pendingFriend, nearbyIds: [pendingFriend] });
  }

  const myPlaceId = verified && !ghost ? (engine.checkedIn?.id ?? null) : null;
  const myPlaceName = myPlaceId ? (places.find((p) => p.place_id === myPlaceId)?.name ?? engine.checkedIn?.name ?? null) : null;
  const openPlace = places.find((p) => p.place_id === sheetPlace) ?? null;
  const sharing = verified && engine.sharing.sharing_now;

  async function toggleGhost() {
    setBusy(true);
    try {
      const on = !ghost;
      await setGhostMode(on);
      setToast(on ? "You're hidden" : "You're visible again");
      void load();
    } catch (e) {
      Alert.alert(
        e instanceof PresenceUnavailableError ? 'Not live yet' : 'Could not update',
        e instanceof PresenceUnavailableError ? e.message : getErrorMessage(e, 'Try again in a moment.')
      );
    } finally {
      setBusy(false);
    }
  }

  async function stopSharing() {
    setBusy(true);
    try {
      await stopLiveLocationSharing();
      await refreshLocationSharing();
      setToast('Stopped sharing your location');
    } catch (e) {
      Alert.alert(
        'Could not stop sharing',
        e instanceof LiveLocationUnavailableError ? e.message : getErrorMessage(e, 'Try again in a moment.')
      );
    } finally {
      setBusy(false);
    }
  }

  // The explanation opens by itself once per device, the first time it can; after that the banner.
  useEffect(() => {
    if (!bgFirstAsk || !focused) return;
    let live = true;
    void (async () => {
      const seen = await AsyncStorage.getItem(BG_ASKED_KEY).catch(() => '1');
      if (!live || seen) return;
      await AsyncStorage.setItem(BG_ASKED_KEY, '1').catch(() => {});
      if (live) setBgAskOpen(true);
    })();
    return () => {
      live = false;
    };
  }, [bgFirstAsk, focused]);

  async function turnOnBackground() {
    setBgAskOpen(false);
    if (await enableBackgroundCheckIn()) setToast('Auto check-in is on');
  }

  function recenter() {
    if (!me) {
      if (fix) setToast("You're off campus");
      else void requestLocation();
      return;
    }
    setFollowing(true);
    setRecenterKey((k) => k + 1);
  }

  function openFriend(f: FriendLiveLocation) {
    if (byId.has(f.user_id)) openCard([f.user_id]);
    else router.push({ pathname: '/friend-profile', params: { userId: f.user_id } });
  }

  // "Friends out now": pan to them (their live point, else their spot) and open their card.
  function focusFriend(f: MapFriend) {
    const at = f.live ?? f.place;
    if (at) {
      setFollowing(false);
      setFocus((cur) => ({ lat: at.lat, lng: at.lng, key: (cur?.key ?? 0) + 1 }));
    }
    openCard([f.userId]);
  }

  async function toggleMute(f: MapFriend, mute: boolean) {
    if (isFixtureUser(f.userId)) {
      setToast('Fixture friend: nothing saved');
      return;
    }
    const prev = mutes;
    const next = new Set(mutes);
    if (mute) next.add(f.userId);
    else next.delete(f.userId);
    setMutes(next);
    try {
      await setFriendAlertMuted(f.userId, mute);
      setToast(mute ? `Muted ${f.name.split(' ')[0]}'s arrivals` : `Unmuted ${f.name.split(' ')[0]}`);
    } catch {
      setMutes(prev);
      setToast("Couldn't change that. Try again.");
    }
  }

  const fabBottom = footerH + 14;
  const bannerBottom = fabBottom;
  const topInset = headerH || safe.top + 50;

  return (
    <View style={styles.root} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {loading ? (
        <ActivityIndicator color={V2.dim} style={{ marginTop: topInset + 80 }} />
      ) : places.length === 0 ? (
        <View style={[styles.emptyMap, { paddingTop: topInset, paddingBottom: footerH }]}>
          <Ionicons name="map" size={34} color={V2.legend} />
          <Text style={styles.emptyTitle}>The map lights up soon</Text>
          <Text style={styles.emptyBody}>
            {unavailable ? 'Live campus spots are being switched on for your school.' : 'No campus spots for your school yet.'}
          </Text>
        </View>
      ) : (
        <CampusMap
          width={width}
          places={shownPlaces}
          venueFriends={shownVenueFriends}
          liveFriends={shownLive}
          me={verified ? me : null}
          myPlaceId={myPlaceId}
          selectedPlaceId={selected}
          following={following}
          recenterKey={recenterKey}
          insets={{ top: topInset, bottom: footerH }}
          onFollowChange={setFollowing}
          onPlacePress={(p) => {
            setSelected(p.place_id);
            setSheetPlace(p.place_id);
          }}
          onFriendsPress={openCard}
          onLiveFriendPress={openFriend}
          listening={listening}
          focus={focus}
          onDragChange={setDragging}
          liveliness={liveliness}
          animateHalos={focused}
        />
      )}

      {/* floating top: header, check-in chip, filters */}
      <View
        style={styles.top}
        pointerEvents="box-none"
        onLayout={(e) => setHeaderH(Math.round(e.nativeEvent.layout.height))}>
        <MapHeader topInset={safe.top} university={university} />
        <View style={{ height: safe.top + 50 }} pointerEvents="none" />
        {places.length > 0 ? <MapPulseChip pulse={pulse} /> : null}
        {myPlaceName ? (
          <View style={styles.hereRow} pointerEvents="none">
            <View style={styles.hereChip} accessibilityRole="text" accessibilityLiveRegion="polite">
              <View style={styles.hereDot} />
              <Text style={styles.hereText} numberOfLines={1}>{`You're at ${myPlaceName}`}</Text>
            </View>
          </View>
        ) : null}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filters}
          keyboardShouldPersistTaps="handled">
          <FilterChip label="All" on={filters.size === 0} onPress={() => setFilters(new Set())} />
          {MAP_FILTERS.filter((f) => f !== 'friends' || verified).map((f) => (
            <FilterChip key={f} label={MAP_FILTER_LABEL[f]} on={filters.has(f)} onPress={() => setFilters((s) => toggleFilter(s, f))} />
          ))}
        </ScrollView>
      </View>

      {toast ? (
        <View style={[styles.toastWrap, { top: topInset + 8 }]} pointerEvents="none">
          <View style={styles.toast}>
            <Text style={styles.toastText}>{toast}</Text>
          </View>
        </View>
      ) : null}

      {/* right-side buttons, above the floating bottom bar */}
      {verified && places.length > 0 ? (
        <>
          <Pressable
            onPress={recenter}
            style={[styles.fab, { bottom: fabBottom + FAB + FAB_GAP }]}
            accessibilityRole="button"
            accessibilityLabel={following && me ? 'Following you' : 'Re-centre on me'}
            hitSlop={6}>
            {following && me ? <MapRecenterActiveIcon size={20} /> : <MapRecenterIcon size={20} color={MAP_CHROME.ink} />}
          </Pressable>
          <Pressable
            onPress={toggleGhost}
            disabled={busy}
            style={[styles.fab, { bottom: fabBottom }]}
            accessibilityRole="switch"
            accessibilityState={{ checked: ghost, busy }}
            accessibilityLabel="Ghost mode"
            hitSlop={6}>
            {ghost ? <MapGhostOnIcon size={21} /> : <MapGhostIcon size={21} color={MAP_CHROME.ink} />}
          </Pressable>
        </>
      ) : null}

      {/* bottom-left stack: sharing banner / location off / verify / friends out now */}
      <View style={[styles.bannerStack, { bottom: bannerBottom }]} pointerEvents="box-none">
        {sharing ? (
          <View style={styles.banner}>
            <View style={[styles.liveDot, ghost && styles.liveDotPaused]} />
            <Text style={styles.bannerText} numberOfLines={2}>
              {ghost ? 'Live location paused while hidden' : `Sharing live location ${untilLabel(engine.sharing.expires_at)}`}
            </Text>
            <Pressable onPress={stopSharing} disabled={busy} style={styles.bannerBtn} accessibilityRole="button" hitSlop={6}>
              <Text style={styles.bannerBtnText}>Stop</Text>
            </Pressable>
          </View>
        ) : null}
        {verified && locOff && places.length > 0 ? (
          <View style={styles.banner}>
            <Ionicons name="navigate" size={15} color={MAP_CHROME.ink} />
            <Text style={styles.bannerText}>Turn on location to check in automatically.</Text>
            {engine.status !== 'unavailable' ? (
              <Pressable onPress={() => void requestLocation()} style={styles.bannerBtn} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.bannerBtnText}>{engine.canAskAgain ? 'Turn on' : 'Settings'}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {verified && locApprox && places.length > 0 ? (
          <View style={styles.banner}>
            <Icon name="pin" size={16} color={MAP_CHROME.ink} />
            <Text style={styles.bannerText}>Precise location is off, so spots can&apos;t check you in.</Text>
            <Pressable
              onPress={() => void requestLocation()}
              style={styles.bannerBtn}
              accessibilityRole="button"
              accessibilityLabel="Turn on precise location">
              <Text style={styles.bannerBtnText}>Turn on</Text>
            </Pressable>
          </View>
        ) : null}
        {bgOffer && places.length > 0 ? (
          <View style={styles.banner}>
            <Icon name="pin" size={16} color={MAP_CHROME.ink} />
            <Text style={styles.bannerText} numberOfLines={2}>
              Check in automatically, even when Philoi is closed.
            </Text>
            <Pressable
              onPress={() => setBgAskOpen(true)}
              style={styles.bannerBtn}
              accessibilityRole="button"
              accessibilityLabel="Turn on automatic check-in">
              <Text style={styles.bannerBtnText}>Turn on</Text>
            </Pressable>
          </View>
        ) : null}
        {!verified && !loading ? (
          <View style={styles.banner}>
            <Icon name="lock" size={16} color={MAP_CHROME.ink} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>Verify your campus email</Text>
              <Text style={styles.bannerSub}>
                {canVerify
                  ? "Then you'll see who's live, where your friends are, and check in."
                  : "Your school can't be verified yet. Live spots open as soon as it can."}
              </Text>
            </View>
            {canVerify ? (
              <Pressable
                onPress={() => router.push(verifyRoute)}
                style={styles.bannerBtn}
                accessibilityRole="button"
                accessibilityLabel="Verify your campus email">
                <Text style={styles.bannerBtnText}>Verify</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {showFriends ? (
          <FriendsOutStrip friends={friendsOut} collapsed={dragging} onPress={focusFriend} onLongPress={setMuteAsk} />
        ) : null}
      </View>

      <PlaceSheet
        place={openPlace}
        friends={ghost ? [] : friends}
        verified={verified}
        here={openPlace != null && openPlace.place_id === myPlaceId}
        liveliness={openPlace ? (liveliness.get(openPlace.place_id) ?? null) : null}
        onClose={() => {
          setSheetPlace(null);
          setSelected(null);
        }}
        onFriendPress={(f, here) => {
          setSheetPlace(null);
          openCard([f.user_id, ...here.map((h) => h.user_id).filter((id) => id !== f.user_id)]);
        }}
      />

      {/* CORE-1 §C mock 13: the once-only venue-insights ask, right after location is allowed. Dark
          (renders nothing) while VENUE_INSIGHTS_ENABLED is false. */}
      <VenueInsightsAsk userId={userId} locationGranted={focused && engine.status === 'granted'} />

      <FriendQuickCard
        friend={cardFriend}
        nearby={cardNearby}
        nearPlaceName={cardFriend?.live && !cardFriend.place ? nearestPlaceName(cardFriend.live.lat, cardFriend.live.lng, places) : null}
        muted={cardFriend ? mutes.has(cardFriend.userId) : false}
        listening={cardFriend ? listening.has(cardFriend.userId) : false}
        onToggleMute={(f, m) => void toggleMute(f, m)}
        onClose={() => setCard(null)}
        onSelect={(f) => setCard((c) => (c ? { ...c, friendId: f.userId } : c))}
      />

      <ConfirmDialog
        visible={muteAsk != null}
        title={muteAsk ? (mutes.has(muteAsk.userId) ? `Unmute ${muteAsk.name.split(' ')[0]}?` : `Mute ${muteAsk.name.split(' ')[0]}'s arrival alerts?`) : ''}
        body={
          muteAsk && mutes.has(muteAsk.userId)
            ? "You'll hear when they get to a spot again."
            : "You won't get their \"just got to…\" alerts. They aren't told, and you still see them on the map."
        }
        confirmLabel={muteAsk && mutes.has(muteAsk.userId) ? 'Unmute' : 'Mute'}
        destructive={false}
        onCancel={() => setMuteAsk(null)}
        onConfirm={() => {
          const f = muteAsk;
          setMuteAsk(null);
          if (f) void toggleMute(f, !mutes.has(f.userId));
        }}
      />

      {/* Play's "prominent disclosure": said in-app, before the OS asks for "all the time". */}
      <ConfirmDialog
        visible={bgAskOpen}
        title="Check in without opening Philoi"
        body={
          'Philoi uses your location in the background, even when the app is closed or not in use, to check you in to campus spots as you arrive.\n\n' +
          "Your exact location is never shown to anyone you haven't chosen. Spots only show how busy they are.\n\n" +
          (Platform.OS === 'android'
            ? 'On the next screen, choose "Allow all the time". Ghost mode turns this off any time.'
            : 'Next, choose "Change to Always Allow". Ghost mode turns this off any time.')
        }
        cancelLabel="Not now"
        confirmLabel={engine.background.status === 'denied' && !engine.background.canAskAgain ? 'Open Settings' : 'Continue'}
        destructive={false}
        onCancel={() => setBgAskOpen(false)}
        onConfirm={() => void turnOnBackground()}
      />
    </View>
  );
}

function FilterChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      hitSlop={4}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f1e4' },
  top: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, paddingBottom: 6 },
  emptyMap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 32, backgroundColor: V2.bg },
  emptyTitle: { color: V2.ink, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyBody: { color: V2.dim, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  hereRow: { alignItems: 'center', marginBottom: 8 },
  hereChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '86%',
    backgroundColor: '#2fc074',
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  hereDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#03140b' },
  hereText: { color: '#03140b', fontSize: 12.5, fontWeight: '800', flexShrink: 1 },
  filters: { paddingHorizontal: 10, gap: 6 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: MAP_CHROME.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MAP_CHROME.border,
  },
  chipOn: { backgroundColor: MAP_CHROME.chipOn, borderColor: MAP_CHROME.chipOn },
  chipText: { color: MAP_CHROME.ink, fontSize: 12, fontWeight: '700' },
  chipTextOn: { color: MAP_CHROME.chipOnInk },
  toastWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 12 },
  toast: { backgroundColor: 'rgba(26,20,38,0.92)', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  toastText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  fab: {
    position: 'absolute',
    right: FAB_RIGHT,
    width: FAB,
    height: FAB,
    borderRadius: FAB / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MAP_CHROME.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MAP_CHROME.border,
    zIndex: 9,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  bannerStack: { position: 'absolute', left: 12, right: FAB_RIGHT + FAB + 10, gap: 8, zIndex: 9 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: MAP_CHROME.bg,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MAP_CHROME.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#35d07f' },
  liveDotPaused: { backgroundColor: 'rgba(255,255,255,0.35)' },
  bannerText: { color: MAP_CHROME.ink, fontSize: 12.5, fontWeight: '700', flex: 1, lineHeight: 17 },
  bannerTitle: { color: MAP_CHROME.ink, fontSize: 13, fontWeight: '800' },
  bannerSub: { color: MAP_CHROME.dim, fontSize: 11.5, marginTop: 1, lineHeight: 15 },
  bannerBtn: { borderRadius: 999, backgroundColor: '#ff7a3d', paddingHorizontal: 11, paddingVertical: 6 },
  bannerBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },
});
