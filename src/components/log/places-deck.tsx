import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { Icon } from '@/components/ui/icon';
import { V2, V2_CATEGORY, V2_CATEGORY_LABEL } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { fetchFriendsOnMap, fetchPlaceLiveCounts, type FriendOnMap, type LivePlace } from '@/lib/api/presence';
import { venueDirectionsUrl } from '@/lib/campus-geo';

// PLACES MODE (FEED_AND_NAV §2–3): a horizontal swipe deck of live-pulse cards, most-active first.
//
// THE PULSE IS PRESENCE, NOT PHOTOS (§1 rule 2). Every number here is from 0308's presence, which
// lock-ins and check-ins already write — zero user effort:
//   · headline = the live count (place_live_counts). Under the server's threshold (8) the count is
//     NULL and is never phrased as a number; the card leads with your people instead, or reads quiet.
//   · stacked friend avatars + "deven + 2 are here" (friends_on_map — friend/ghost/block gated).
//   · a Live chip with a pulsing green dot when anyone's there.
//   · primary action: Lock in here (every registry venue is on campus) → the one /lockin picker,
//     pre-filled with the venue. Then See posts (the Map's place sheet) and Directions.
// No like counts, no "best place" ranking language — order is just "where people are right now".
//
// NOT YET (flagged in FEED_AND_NAV handoff):
//   · "↑6 in the last hr" climbing rate — needs a presence history RPC; presence only holds "now".
//   · "arrived 12 min ago" — presence.updated_at is a heartbeat, not an arrival time, so we say
//     "are here" rather than invent an arrival.
//   · ephemeral snaps strip + promoted club event jumping the line — S2 (EVENTS_AND_CLUBS §6–7).
//
// Gestures: horizontal drag pages the deck; a single tap on the LEFT/RIGHT third of a card's top
// (above its buttons) steps back/forward; a double tap anywhere is the Friends↔Places switch, owned
// by LogModes and passed in so the single tap waits for it to fail.

const POLL_MS = 60_000;

function useLivePulse(active: boolean) {
  const [state, setState] = useState<{ places: LivePlace[]; friends: FriendOnMap[] } | null>(null);
  const load = useCallback(async () => {
    const [places, friends] = await Promise.all([
      fetchPlaceLiveCounts().catch(() => [] as LivePlace[]),
      fetchFriendsOnMap().catch(() => [] as FriendOnMap[]),
    ]);
    setState({ places, friends });
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      void load();
      const t = setInterval(() => void load(), POLL_MS);
      return () => clearInterval(t);
    }, [active, load])
  );
  return { state, reload: load };
}

/** Most-active first: the live count, then your people there, then the registry's own order. */
export function orderPlaces(places: LivePlace[]): LivePlace[] {
  return places
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (b.p.live_count ?? 0) - (a.p.live_count ?? 0) || b.p.friends_here - a.p.friends_here || a.i - b.i)
    .map(({ p }) => p);
}

function friendsLine(friends: FriendOnMap[]): string | null {
  if (friends.length === 0) return null;
  const first = friends[0].display_name.split(' ')[0] || friends[0].handle || 'A friend';
  if (friends.length === 1) return `${first} is here`;
  return `${first} + ${friends.length - 1} ${friends.length - 1 === 1 ? 'other is' : 'others are'} here`;
}

function LiveChip() {
  const reduceMotion = useReduceMotion();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    pulse.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.out(Easing.quad) }), -1, false);
  }, [pulse, reduceMotion]);
  const halo = useAnimatedStyle(() => ({ opacity: 0.6 * (1 - pulse.value), transform: [{ scale: 1 + pulse.value * 1.6 }] }));
  return (
    <View style={styles.liveChip} accessibilityLabel="Live">
      <View style={styles.liveDotWrap}>
        <Animated.View style={[styles.liveHalo, halo]} />
        <View style={styles.liveDot} />
      </View>
      <Text style={styles.liveText}>Live</Text>
    </View>
  );
}

function PulseCard({
  place,
  friends,
  width,
  onActionsLayout,
}: {
  place: LivePlace;
  friends: FriendOnMap[];
  width: number;
  onActionsLayout?: (y: number) => void;
}) {
  const router = useRouter();
  const tint = V2_CATEGORY[place.category] ?? V2.legend;
  const live = place.level !== 'quiet' || friends.length > 0;
  const line = friendsLine(friends);

  const headline =
    place.live_count != null
      ? { big: String(place.live_count), small: place.level === 'busy' ? 'here now · busy' : 'here now' }
      : friends.length > 0
        ? { big: String(friends.length), small: 'of your people here' }
        : { big: null, small: 'Quiet right now' };

  const lockInHere = () =>
    router.push({ pathname: '/lock-in', params: { place: place.place_id, placeName: place.name, placeCategory: place.category } });
  const seePosts = () => router.navigate({ pathname: '/map', params: { place: place.place_id } } as never);
  const directions = () => void Linking.openURL(venueDirectionsUrl(Platform.OS, place.lat, place.lng, place.name)).catch(() => {});

  return (
    <View style={{ width, paddingHorizontal: 14 }}>
      <View style={[styles.card, { borderColor: `${tint}55` }]}>
        <LinearGradient
          colors={[`${tint}40`, 'rgba(26,18,48,0.85)', V2.cardSolid]}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.4, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View style={styles.topRow}>
          <View style={[styles.catPill, { backgroundColor: `${tint}26` }]}>
            <View style={[styles.catDot, { backgroundColor: tint }]} />
            <Text style={[styles.catText, { color: tint }]}>{V2_CATEGORY_LABEL[place.category]}</Text>
          </View>
          {live ? <LiveChip /> : null}
        </View>

        <Text style={styles.placeName} numberOfLines={2}>
          {place.name}
        </Text>

        <View style={styles.pulse}>
          {headline.big ? <Text style={styles.big}>{headline.big}</Text> : null}
          <Text style={[styles.small, !headline.big && styles.smallQuiet]}>{headline.small}</Text>
        </View>

        {line ? (
          <View style={styles.friendsRow}>
            <View style={styles.stack}>
              {friends.slice(0, 3).map((f, i) => (
                <View key={f.user_id} style={[styles.stackItem, { marginLeft: i === 0 ? 0 : -12, zIndex: 3 - i }]}>
                  <MatchAvatar name={f.display_name} avatarUrl={f.avatar_url} size={30} />
                </View>
              ))}
            </View>
            <Text style={styles.friendsText} numberOfLines={1}>
              {line}
            </Text>
          </View>
        ) : (
          <Text style={styles.invite}>{live ? 'Come through.' : 'Be the first one here.'}</Text>
        )}

        <View style={styles.actions} onLayout={(e: LayoutChangeEvent) => onActionsLayout?.(e.nativeEvent.layout.y)}>
          <Pressable style={styles.primary} onPress={lockInHere} accessibilityRole="button" accessibilityLabel={`Lock in at ${place.name}`}>
            <Icon name="flame" size={16} color={V2.ctaInk} />
            <Text style={styles.primaryText}>Lock in here</Text>
          </Pressable>
          <View style={styles.secondaryRow}>
            <Pressable style={styles.secondary} onPress={seePosts} accessibilityRole="button" accessibilityLabel={`See posts at ${place.name}`}>
              <Icon name="comment" size={15} color={V2.ink} />
              <Text style={styles.secondaryText}>See posts</Text>
            </Pressable>
            <Pressable style={styles.secondary} onPress={directions} accessibilityRole="link" accessibilityLabel={`Directions to ${place.name}`}>
              <Icon name="pin" size={15} color={V2.ink} />
              <Text style={styles.secondaryText}>Directions</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

export function PlacesDeck({ active, doubleTap }: { active: boolean; doubleTap: GestureType }) {
  const { width } = useWindowDimensions();
  const { state } = useLivePulse(active);
  const [index, setIndex] = useState(0);
  const listRef = useRef<FlatList<LivePlace>>(null);
  // Where a card's buttons start (every card shares the layout): taps below it are button taps.
  const [heroBottom, setHeroBottom] = useState(Number.POSITIVE_INFINITY);

  const places = useMemo(() => orderPlaces(state?.places ?? []), [state?.places]);
  const friendsByPlace = useMemo(() => {
    const m = new Map<string, FriendOnMap[]>();
    for (const f of state?.friends ?? []) m.set(f.place_id, [...(m.get(f.place_id) ?? []), f]);
    return m;
  }, [state?.friends]);

  // A tap zone asks for a page; the effect does the scroll (the gesture never touches the list ref).
  const [target, setTarget] = useState<{ index: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    listRef.current?.scrollToIndex({ index: target.index, animated: true });
  }, [target]);

  const go = useCallback(
    (to: number) => {
      if (places.length === 0) return;
      const next = Math.max(0, Math.min(places.length - 1, to));
      setTarget({ index: next });
      setIndex(next);
    },
    [places.length]
  );

  // Tap zones: left/right third of the card's top steps through the deck. Waits for the double tap
  // (the mode switch) to fail first, so a double tap never also pages.
  const zones = useMemo(
    () =>
      Gesture.Tap()
        .maxDistance(10)
        .requireExternalGestureToFail(doubleTap)
        .runOnJS(true)
        .onEnd((e, ok) => {
          if (!ok || e.y > heroBottom) return;
          if (e.x < width * 0.3) go(index - 1);
          else if (e.x > width * 0.7) go(index + 1);
        }),
    [doubleTap, go, heroBottom, index, width]
  );

  if (state === null) return <ActivityIndicator color={V2.ember} style={styles.loader} />;
  if (places.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Places light up once your campus is verified</Text>
        <Text style={styles.emptyBody}>Verify your school email and the live campus shows up here.</Text>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <GestureDetector gesture={zones}>
        <View>
          <FlatList
            ref={listRef}
            data={places}
            keyExtractor={(p) => p.place_id}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item, index: i }) => (
              <PulseCard
                place={item}
                friends={friendsByPlace.get(item.place_id) ?? []}
                width={width}
                onActionsLayout={i === 0 ? setHeroBottom : undefined}
              />
            )}
          />
        </View>
      </GestureDetector>
      <View style={styles.dots} accessibilityLabel={`Place ${index + 1} of ${places.length}`}>
        {places.map((p, i) => (
          <View key={p.place_id} style={[styles.dot, i === index && styles.dotOn]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 8 },
  loader: { marginTop: 48 },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    padding: 18,
    minHeight: 420,
    backgroundColor: V2.cardSolid,
  },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  catPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999 },
  catDot: { width: 7, height: 7, borderRadius: 4 },
  catText: { fontFamily: Fonts.bodyExtraBold, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(57,217,138,.14)',
  },
  liveDotWrap: { width: 8, height: 8, alignItems: 'center', justifyContent: 'center' },
  liveHalo: { position: 'absolute', width: 8, height: 8, borderRadius: 4, backgroundColor: '#39D98A' },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#39D98A' },
  liveText: { fontFamily: Fonts.bodyExtraBold, fontSize: 11, color: '#39D98A', letterSpacing: 0.4 },
  placeName: { marginTop: 22, fontFamily: Fonts.black, fontSize: 30, lineHeight: 34, color: V2.ink },
  pulse: { marginTop: 18, flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' },
  big: { fontFamily: Fonts.black, fontSize: 56, lineHeight: 60, color: V2.ink, fontVariant: ['tabular-nums'] },
  small: { fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink },
  smallQuiet: { fontSize: 20, color: V2.dim },
  friendsRow: { marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  stack: { flexDirection: 'row' },
  stackItem: { borderRadius: 17, borderWidth: 2, borderColor: V2.cardSolid },
  friendsText: { flex: 1, fontFamily: Fonts.bodySemiBold, fontSize: 14, color: V2.ink },
  invite: { marginTop: 14, fontFamily: Fonts.bodySemiBold, fontSize: 14, color: V2.dim },
  actions: { marginTop: 'auto', paddingTop: 24, gap: 10 },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: V2.ember2,
  },
  primaryText: { fontFamily: Fonts.bodyExtraBold, fontSize: 15, color: V2.ctaInk },
  secondaryRow: { flexDirection: 'row', gap: 10 },
  secondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: 'rgba(14,10,28,.55)',
  },
  secondaryText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 14 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: V2.line },
  dotOn: { width: 18, backgroundColor: V2.ember2 },
  empty: { marginTop: 48, alignItems: 'center', gap: 6, paddingHorizontal: 32 },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink, textAlign: 'center' },
  emptyBody: { fontFamily: Fonts.body, fontSize: 13, color: V2.dim, textAlign: 'center' },
});
