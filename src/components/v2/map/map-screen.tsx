import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { VenueInsightsAsk } from '@/components/faculty/venue-insights-ask';
import { AppTopBar } from '@/components/nav/app-top-bar';
import { Icon } from '@/components/ui/icon';
import { PlacePicker, placeLiveLabel } from '@/components/v2/composer-blocks';
import { useCampusVerified } from '@/hooks/use-campus-verified';
import { PRECISE_ACCURACY_M, useDeviceLocation } from '@/hooks/use-device-location';
import { useAuth } from '@/lib/auth/auth-context';
import { centroid, metresBetween, ON_CAMPUS_M, placeAt } from '@/lib/campus-geo';
import { getErrorMessage } from '@/lib/errors';
import { useFloatingFooterHeight } from '@/lib/floating-footer';
import {
  checkInAt,
  checkInByLocation,
  fetchFriendsOnMap,
  fetchMyPresence,
  fetchPlaceLiveCounts,
  fetchPlaceRadii,
  PresenceUnavailableError,
  setPresenceVisibility,
  type FriendOnMap,
  type LivePlace,
  type MyPresence,
  type PresenceVisibility,
} from '@/lib/api/presence';

import { V2, V2_CATEGORY, V2_CATEGORY_LABEL } from '../tokens';
import { CampusMap, type MapMode } from './campus-map';
import type { Rect } from './label-layout';
import { FriendQuickCard } from './friend-card';
import { PlaceSheet } from './place-sheet';

// The v2 Map tab (05 places + 06 friends). Reads ONLY presence (0308): place_live_counts for the
// places layer, friends_on_map for bubbles, the caller's own presence row for the ghost toggle.
// Counts under 8 never render as a number ("quiet"), and the screen never reads dead: an all-quiet
// campus still shows every venue with a soft glow and an invitation to check in.
//
// GATED ON CAMPUS VERIFICATION (FIX-D/E, audit A): unverified, the map still draws the campus's
// venues (place_live_counts serves unverified callers the registry with null counts and zero friends,
// 0308), under a "Verify your campus email" card. The live-people layer stays off until verified:
// no friends fetch, no Friends pill, no counts, no ghost/dial/check-in, and no location prompt.
//
// REAL LOCATION, PRECISE-IN / VENUE-OUT (FIX-E). The device fix (useDeviceLocation) frames the map,
// draws your own dot, and detects the venue you're standing in. Checking in from it hands the fix to
// set_presence, which snaps it to that venue and discards it. Friends only ever see the venue.
// Location denied (or a binary without expo-location) is not a dead end: the places list and manual
// check-in still work, under a "turn on location" prompt.

const REFRESH_MS = 60_000;

// FULL BLEED (QA3). The map fills the whole screen, under the status bar and behind the bottom bar.
// Everything else FLOATS over it: the header (padded by the top safe-area inset), the sheet (sitting
// on the bottom bar, which itself floats on this route: GlobalFooter + lib/floating-footer), and the
// chip / pill / banners / locate button, which are inset by the header above and sheet + bar below.
// All overlay placement is in the map area's coordinates, which are the screen's.
/** The location chip: top-right, just under the floating header. */
const CHIP_TOP = 8;
const CHIP_RIGHT = 16;
/** The Friends/Places pill: bottom-centre, 16px above the sheet. */
const PILL_BOTTOM = 16;
/** The locate (recentre) button: bottom-right, level with the pill. */
const LOCATE_RIGHT = 16;
const LOCATE_SIZE = 40;
const PILL_FALLBACK_H = 40;

/** An overlay's frame, from its own onLayout (it's absolutely positioned in the map area). */
function useOverlayRect(): [Rect | null, (e: LayoutChangeEvent) => void] {
  const [rect, setRect] = useState<Rect | null>(null);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { x, y, width, height } = e.nativeEvent.layout;
    setRect((r) => (r && r.x === x && r.y === y && r.w === width && r.h === height ? r : { x, y, w: width, h: height }));
  }, []);
  return [rect, onLayout];
}

export function MapScreenV2() {
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const { verified, canVerify, verifyRoute } = useCampusVerified();

  const [focused, setFocused] = useState(false);
  const location = useDeviceLocation(focused && verified);
  const { recheck } = location;
  const [radii, setRadii] = useState<Map<string, number>>(() => new Map());
  const [sheetPlace, setSheetPlace] = useState<string | null>(null);
  // /map?place=<placeId> (the Log's Places deck, "See posts"): open that venue's sheet. Adjusted during
  // render when a NEW param arrives (the tab stays mounted), so closing the sheet sticks.
  const { place: placeParam } = useLocalSearchParams<{ place?: string }>();
  const [seenPlaceParam, setSeenPlaceParam] = useState<string | undefined>(undefined);
  if (placeParam !== seenPlaceParam) {
    setSeenPlaceParam(placeParam);
    if (placeParam) setSheetPlace(placeParam);
  }

  const [pickedMode, setMode] = useState<MapMode>('places');
  // Friends is the live-people layer: unverified accounts only ever see Places.
  const mode: MapMode = verified ? pickedMode : 'places';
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
  const [chipRect, onChipLayout] = useOverlayRect();
  const [pillRect, onPillLayout] = useOverlayRect();
  const [bannerRect, onBannerLayout] = useOverlayRect();
  const [hintRect, onHintLayout] = useOverlayRect();
  const [locateRect, onLocateLayout] = useOverlayRect();
  const safe = useSafeAreaInsets();
  const footerH = useFloatingFooterHeight();
  const [headerH, setHeaderH] = useState(0);
  const [sheetH, setSheetH] = useState(0);
  const [recenterKey, setRecenterKey] = useState(0);
  // Floating chrome over the map's edges. Before the header has measured, the status bar alone.
  const topInset = headerH || safe.top;
  const bottomInset = footerH + sheetH;

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    try {
      // Unverified: the venue registry only. Friends and your own presence are the live-people layer.
      const [p, f, m] = verified
        ? await Promise.all([fetchPlaceLiveCounts(), fetchFriendsOnMap(), fetchMyPresence(userId)])
        : [await fetchPlaceLiveCounts(), [] as FriendOnMap[], null];
      setPlaces(p);
      setFriends(f);
      setMe(m);
      setUnavailable(p.length === 0 && !m);
    } catch {
      // keep the last good frame; a blip should not blank the map
    } finally {
      setLoading(false);
    }
  }, [userId, verified]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      load();
      const t = setInterval(load, REFRESH_MS);
      return () => {
        clearInterval(t);
        setFocused(false);
      };
    }, [load])
  );

  // The registry's radii, once: venue detection runs the same test set_presence does.
  useEffect(() => {
    if (!verified) return;
    let alive = true;
    fetchPlaceRadii().then((r) => {
      if (alive) setRadii(r);
    });
    return () => {
      alive = false;
    };
  }, [verified]);

  // Back from Settings with location switched on: pick it up without a restart.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') recheck();
    });
    return () => sub.remove();
  }, [recheck]);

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
  const openPlace = places.find((p) => p.place_id === sheetPlace) ?? null;

  // The fix only counts as "on campus" near the registry; off campus, the map stays framed on the
  // venues and the chip says so.
  const fix = location.fix;
  const center = centroid(places);
  const onCampusFix =
    fix && center && metresBetween(fix.lat, fix.lng, center.lat, center.lng) <= ON_CAMPUS_M ? fix : null;
  const detected = onCampusFix ? placeAt(onCampusFix.lat, onCampusFix.lng, places, radii) : null;
  const precise = fix?.accuracy != null && fix.accuracy <= PRECISE_ACCURACY_M;
  const locOff =
    location.status === 'denied' || location.status === 'unavailable' || location.status === 'undetermined';

  // The chip, banner and locate button are about YOUR location, which the map only asks for once verified.
  const showChip = verified && !loading && places.length > 0;
  const showBanner = showChip && locOff;
  const showHint = mode === 'friends' && showChip && friends.length === 0;
  const showLocate = showChip && onCampusFix != null;
  const pillBottom = bottomInset + PILL_BOTTOM;
  // banners stack above the pill, never under it
  const aboveBottom = pillBottom + (pillRect?.h ?? PILL_FALLBACK_H) + 8;
  const reserved = useMemo(() => {
    // The pill and the hint are measured inside full-width, bottom-anchored rows: x/w come from their
    // own layout, y from the map box minus the row's bottom offset.
    const fromBottom = (r: Rect | null, bottom: number): Rect | null => (r ? { ...r, y: box.h - bottom - r.h } : null);
    return [
      // the floating header and the sheet + bottom bar: no label goes under either
      topInset > 0 ? { x: 0, y: 0, w: box.w, h: topInset } : null,
      bottomInset > 0 ? { x: 0, y: box.h - bottomInset, w: box.w, h: bottomInset } : null,
      fromBottom(pillRect, pillBottom),
      showChip ? chipRect : null,
      showBanner ? bannerRect : null,
      showHint ? fromBottom(hintRect, aboveBottom) : null,
      showLocate ? locateRect : null,
    ].filter((r): r is Rect => r != null);
  }, [
    topInset,
    bottomInset,
    box.w,
    box.h,
    pillRect,
    pillBottom,
    chipRect,
    bannerRect,
    hintRect,
    locateRect,
    showChip,
    showBanner,
    showHint,
    showLocate,
    aboveBottom,
  ]);

  const checkInHere = () =>
    run(async () => {
      if (!onCampusFix) return;
      const snapped = await checkInByLocation(onCampusFix.lat, onCampusFix.lng);
      if (!snapped) Alert.alert('Not at a campus spot', 'Move a little closer to a venue, or pick it from the list.');
      setPicking(false);
    });

  return (
    <View style={styles.safe}>
      <View style={styles.mapArea} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {loading ? (
          <ActivityIndicator color={V2.dim} style={{ marginTop: topInset + 80 }} />
        ) : places.length === 0 ? (
          <View style={[styles.emptyMap, { paddingTop: topInset, paddingBottom: bottomInset }]}>
            <Ionicons name="map" size={34} color={V2.legend} />
            <Text style={styles.emptyTitle}>The map lights up soon</Text>
            <Text style={styles.emptyBody}>
              {unavailable ? 'Live campus spots are being switched on for your school.' : 'No campus spots for your school yet.'}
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
            me={onCampusFix}
            insets={{ top: topInset, bottom: bottomInset }}
            recenterKey={recenterKey}
            reserved={reserved}
            onPlacePress={(p) => {
              setSelected(p.place_id);
              setSheetPlace(p.place_id);
            }}
            onFriendsPress={(_, list) => setCard({ friend: list[0], nearby: friends })}
          />
        )}
        {showHint ? (
          <View style={[styles.hint, { bottom: aboveBottom }]} pointerEvents="none">
            <Text style={styles.hintText} onLayout={onHintLayout}>
              {ghost ? "You're ghosted. Friends are hidden while you are." : 'No friends checked in right now.'}
            </Text>
          </View>
        ) : null}
        {verified ? (
        <View style={[styles.toggleWrap, { bottom: pillBottom }]} pointerEvents="box-none">
          <View style={styles.toggle} onLayout={onPillLayout}>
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
        ) : null}

        {/* location chip: Precise / Approximate / Off campus / Location off */}
        {showChip ? (
          <Pressable
            onLayout={onChipLayout}
            onPress={locOff ? location.request : undefined}
            disabled={!locOff || location.status === 'unavailable'}
            style={[styles.locChip, { top: topInset + CHIP_TOP }]}
            accessibilityRole={locOff ? 'button' : 'text'}
            accessibilityLabel={locOff ? 'Turn on location' : undefined}>
            <View
              style={[
                styles.locDot,
                { backgroundColor: locOff ? V2.dim : fix && !onCampusFix ? V2.legend : precise ? '#4ade80' : V2.ember2 },
              ]}
            />
            <Text style={styles.locText}>
              {locOff
                ? 'Location off'
                : !fix
                  ? 'Locating…'
                  : !onCampusFix
                    ? 'Off campus'
                    : precise
                      ? 'Precise'
                      : 'Approximate'}
            </Text>
          </Pressable>
        ) : null}

        {/* denied: never a dead screen; the list and manual check-in below still work */}
        {showBanner ? (
          <View style={[styles.locBanner, { bottom: aboveBottom }]} onLayout={onBannerLayout}>
            <Ionicons name="navigate" size={15} color={V2.ember2} />
            <Text style={styles.locBannerText}>Turn on location to see yourself and who&apos;s nearby.</Text>
            {location.status !== 'unavailable' ? (
              <Pressable onPress={location.request} style={styles.locBannerBtn} accessibilityRole="button" hitSlop={6}>
                <Text style={styles.locBannerBtnText}>{location.canAskAgain ? 'Turn on' : 'Settings'}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* locate: back to your dot after a pinch/pan (the first fix centres on its own) */}
        {showLocate ? (
          <Pressable
            onLayout={onLocateLayout}
            onPress={() => setRecenterKey((n) => n + 1)}
            style={[styles.locate, { bottom: pillBottom }]}
            accessibilityRole="button"
            accessibilityLabel="Centre on my location"
            hitSlop={6}>
            <Ionicons name="locate" size={19} color={V2.ink} />
          </Pressable>
        ) : null}
      </View>

      {/* the floating header: over the map, under the status bar's inset */}
      <View
        style={[styles.header, { paddingTop: safe.top }]}
        onLayout={(e) => setHeaderH(Math.round(e.nativeEvent.layout.height))}>
        <AppTopBar title="Map" />
      </View>

      <View
        style={[styles.sheet, { bottom: footerH }]}
        onLayout={(e) => setSheetH(Math.round(e.nativeEvent.layout.height))}>
        <Pressable onPress={() => setSheetOpen((o) => !o)} style={styles.grabber} accessibilityLabel="Toggle sheet">
          <View style={styles.grabBar} />
        </Pressable>

        {/* Unverified: the verify card takes the ghost row's place (there is nothing to hide yet). */}
        {!verified ? (
          <View style={styles.verifyCard}>
            <View style={styles.ghostIcon}>
              <Icon name="lock" size={18} color={V2.ember2} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.ghostTitle}>Verify your campus email</Text>
              <Text style={styles.ghostSub}>
                {canVerify
                  ? "Then you'll see who's live, where your friends are, and check in."
                  : "Your school can't be verified yet. Live spots open as soon as it can."}
              </Text>
            </View>
            {canVerify ? (
              <Pressable
                onPress={() => router.push(verifyRoute)}
                style={styles.checkInBtn}
                accessibilityRole="button"
                accessibilityLabel="Verify your campus email">
                <Text style={styles.checkInText}>Verify</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
        /* 1 · GO GHOST — always the first control (direction §6/§7). Free, never paywalled. */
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
        )}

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
                ) : !picking && detected && !ghost ? (
                  <>
                    <View style={[styles.catDot, { backgroundColor: V2_CATEGORY[detected.category] }]} />
                    <Text style={styles.meText} numberOfLines={2}>
                      Looks like you&apos;re at <Text style={{ color: V2.ink, fontWeight: '800' }}>{detected.name}</Text>
                    </Text>
                    <Pressable disabled={busy} onPress={checkInHere} style={styles.checkInBtn} accessibilityRole="button">
                      <Text style={styles.checkInText}>Check in</Text>
                    </Pressable>
                    <Pressable disabled={busy} onPress={() => setPicking(true)} style={styles.smallBtn} accessibilityRole="button">
                      <Text style={styles.smallBtnText}>Other</Text>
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
              <Text style={styles.section}>{mode === 'friends' ? 'Friends out now' : verified ? 'Live now' : 'Campus spots'}</Text>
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
                {verified && !anyLive ? (
                  <Text style={styles.quiet}>Campus is winding down. Check in and start the glow.</Text>
                ) : null}
                {(selectedPlace ? [selectedPlace, ...ranked.filter((p) => p !== selectedPlace)] : ranked).map((p) => {
                  const tint = V2_CATEGORY[p.category];
                  return (
                    <Pressable
                      key={p.place_id}
                      style={[styles.row, p.place_id === selected && { backgroundColor: `${tint}14` }]}
                      onPress={() => {
                        setSelected(p.place_id);
                        setSheetPlace(p.place_id);
                      }}>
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
                      {verified ? (
                        <Text style={[styles.rowCount, { color: p.live_count != null ? tint : V2.dim }]}>{placeLiveLabel(p)}</Text>
                      ) : null}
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

      <PlaceSheet
        place={openPlace}
        friends={ghost ? [] : friends}
        verified={verified}
        onClose={() => setSheetPlace(null)}
        onFriendPress={(f, here) => {
          setSheetPlace(null);
          setCard({ friend: f, nearby: here });
        }}
      />

      {/* CORE-1 §C mock 13: the once-only venue-insights ask, right after location is allowed. Dark
          (renders nothing) while VENUE_INSIGHTS_ENABLED is false. */}
      <VenueInsightsAsk userId={userId} locationGranted={focused && location.status === 'granted'} />

      <FriendQuickCard
        friend={card?.friend ?? null}
        nearby={card?.nearby ?? []}
        onClose={() => setCard(null)}
        onSelect={(f) => setCard((c) => (c ? { ...c, friend: f } : c))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: V2.bg },
  toggleWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 5 },
  header: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: 'rgba(11,7,24,0.72)' },
  locate: {
    position: 'absolute',
    right: LOCATE_RIGHT,
    zIndex: 6,
    width: LOCATE_SIZE,
    height: LOCATE_SIZE,
    borderRadius: LOCATE_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(14,10,28,0.85)',
    borderWidth: 1,
    borderColor: V2.line,
  },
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
  mapArea: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  emptyMap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 32 },
  emptyTitle: { color: V2.ink, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyBody: { color: V2.dim, fontSize: 13, textAlign: 'center', lineHeight: 19 },
  hint: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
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
    position: 'absolute',
    left: 0,
    right: 0,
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
  checkInBtn: { borderRadius: 999, backgroundColor: V2.ember, paddingHorizontal: 12, paddingVertical: 6 },
  checkInText: { color: V2.ctaInk, fontSize: 12, fontWeight: '900' },
  locChip: {
    position: 'absolute',
    right: CHIP_RIGHT,
    zIndex: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(14,10,28,0.85)',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  locDot: { width: 7, height: 7, borderRadius: 4 },
  locText: { color: V2.ink, fontSize: 11.5, fontWeight: '800' },
  locBanner: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(26,18,48,0.94)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  locBannerText: { color: V2.ink, fontSize: 12.5, fontWeight: '600', flex: 1, lineHeight: 17 },
  locBannerBtn: { borderRadius: 999, backgroundColor: '#ff7a2f26', paddingHorizontal: 11, paddingVertical: 6 },
  locBannerBtnText: { color: V2.ember2, fontSize: 12, fontWeight: '800' },
  verifyCard: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 10 },
});
