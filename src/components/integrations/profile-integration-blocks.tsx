import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { dayTimeLabel } from '@/components/integrations/detail-kit';
import { NowPlayingCard, openOnSpotify, SpotifyLogo } from '@/components/integrations/spotify-attribution';
import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { friendNowPlayingToTrack, useFriendNowPlaying, type FriendNowPlaying } from '@/hooks/use-friend-now-playing';
import { useMotionActive } from '@/hooks/use-motion-active';
import { useMyNowPlaying } from '@/hooks/use-my-now-playing';
import { useProfileWeek } from '@/hooks/use-profile-week';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { getShowNowPlaying, type ProfileWeek } from '@/lib/api/integrations';
import { formatSessionDuration } from '@/lib/format';
import { isDeviceFitnessSupported } from '@/lib/fitness-sync';
import { readHealthWeek } from '@/lib/health-week';
import { getHealthLockInsOn } from '@/lib/integration-prefs';
import { isSpotifySupported } from '@/lib/spotify';

// THE PROFILE'S INTEGRATION BLOCKS (CORE-1 §E.24, mock 33) — the same three blocks on your own
// profile and a friend's, under the same switches:
//
//   Listening to — Spotify, only while something is playing AND "Share what I'm listening to" is
//                  on. Own: spotify-now-playing. Friend: §F's read (use-friend-now-playing.ts),
//                  drawn as mock C's "Listening now" block — friend-profile places it under the
//                  bio (spec 24 #6b), so it is not part of FriendProfileIntegrationBlocks.
//   This week    — locked-in time, steps (only with "Show weekly steps on my profile"), workouts.
//                  get_profile_week (0324) already applied the rules: a friend never gets Strava-
//                  sourced time or workouts (§B), and a non-friend gets nothing at all.
//   Going        — the next club event they RSVP'd to (friends see it like any RSVP).
//
// Free, like every integration: nothing here reads Philoi+.

/** Own profile: all three blocks. Also refreshes this week's Health numbers on open (no polling). */
export function OwnProfileIntegrationBlocks({ userId, showSteps }: { userId: string; showSteps: boolean }) {
  const device = useFitnessConnection();
  const [refreshKey, setRefreshKey] = useState(0);
  const [nowPlayingOn, setNowPlayingOn] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      if (isSpotifySupported()) {
        getShowNowPlaying(userId)
          .then((on) => live && setNowPlayingOn(on))
          .catch(() => {});
      }
      // Steps reach the profile only through the phone; send this week's total while the switch is on.
      if (showSteps && device.connected && isDeviceFitnessSupported()) {
        getHealthLockInsOn()
          .then((importWorkouts) => readHealthWeek({ importWorkouts, shareSteps: true }))
          .then(() => live && setRefreshKey((k) => k + 1))
          .catch(() => {});
      }
      return () => {
        live = false;
      };
    }, [userId, showSteps, device.connected])
  );

  const mine = useMyNowPlaying(nowPlayingOn);
  const week = useProfileWeek(userId, refreshKey);

  return (
    <View style={styles.stack}>
      <NowPlayingCard track={mine.track} />
      <WeekBlocks week={week} />
    </View>
  );
}

/** A friend's profile. Non-friends get no row from the server, so nothing renders for them. */
export function FriendProfileIntegrationBlocks({ userId, style }: { userId: string; style?: StyleProp<ViewStyle> }) {
  const week = useProfileWeek(userId);
  return (
    <View style={[styles.stack, style]}>
      <WeekBlocks week={week} />
    </View>
  );
}

/** Mock C's ring/accent green (spec 24 #6b: "lime ring (#1ed760)"). The logo keeps SPOTIFY_GREEN. */
export const LISTENING_GREEN = '#1ed760';

/**
 * "Listening now" (spec 24 #6b, mock C) — a FRIEND's current Spotify track: artwork, title, artist,
 * an equalizer, and "Play on Spotify". ONE component for every surface that shows it (their profile
 * under the bio; the map's friend card reuses it). Renders nothing unless friend_activity returned
 * a song, which it only does for a mutual friend with "Share what I'm listening to" on, not blocked,
 * app open or locked in, read in the last 2 minutes (0343). No progress bar: the server keeps no
 * playback position (only track/artist/art/link), by design.
 */
export function FriendListeningBlock({
  userId,
  track: given,
  style,
}: {
  userId: string;
  /** Use this song instead of friend_activity's (the map's dev fixtures); the store is not read then. */
  track?: FriendNowPlaying | null;
  style?: StyleProp<ViewStyle>;
}) {
  const fromStore = useFriendNowPlaying(given === undefined ? userId : null);
  const track = friendNowPlayingToTrack(given === undefined ? fromStore : given);
  if (!track) return null;
  return (
    <View style={[styles.listen, style]} accessibilityLabel={`Listening now: ${track.title}${track.artist ? ` by ${track.artist}` : ''}`}>
      <View style={styles.listenRow}>
        <Pressable onPress={() => openOnSpotify(track.url)} style={styles.listenArt} accessibilityRole="link" accessibilityLabel={`${track.title} on Spotify`}>
          {track.artUrl ? <Image source={{ uri: track.artUrl }} style={styles.listenArtImg} /> : <SpotifyLogo size={22} />}
        </Pressable>
        <View style={styles.flex}>
          <View style={styles.listenKickerRow}>
            <SpotifyLogo size={11} />
            <Text style={styles.listenKicker}>LISTENING NOW</Text>
          </View>
          <Text style={styles.listenTitle} numberOfLines={1}>
            {track.title}
          </Text>
          {track.artist ? (
            <Text style={styles.listenArtist} numberOfLines={1}>
              {track.artist}
            </Text>
          ) : null}
        </View>
        <LiveEqualizer />
      </View>
      <Pressable
        onPress={() => openOnSpotify(track.url)}
        style={({ pressed }) => [styles.listenPlay, pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel="Play on Spotify">
        <Text style={styles.listenPlayText}>Play on Spotify</Text>
      </Pressable>
    </View>
  );
}

const EQ_HEIGHT = 16;
const EQ_BARS: { rest: number; peak: number; ms: number; delay: number }[] = [
  { rest: 0.6, peak: 0.25, ms: 420, delay: 0 },
  { rest: 1, peak: 0.45, ms: 360, delay: 120 },
  { rest: 0.4, peak: 0.9, ms: 480, delay: 60 },
];

/**
 * Three bars that bounce while the screen is on top and the app is foregrounded. Reduce Motion (or
 * a covered screen) leaves them still at their resting heights — the block still reads "playing".
 */
function LiveEqualizer() {
  const reduceMotion = useReduceMotion();
  const motionActive = useMotionActive();
  const animate = motionActive && !reduceMotion;
  return (
    <View style={styles.eq} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {EQ_BARS.map((b, i) => (
        <EqBar key={i} {...b} animate={animate} />
      ))}
    </View>
  );
}

function EqBar({ rest, peak, ms, delay, animate }: { rest: number; peak: number; ms: number; delay: number; animate: boolean }) {
  const h = useSharedValue(rest);
  useEffect(() => {
    if (animate) {
      h.value = withDelay(delay, withRepeat(withTiming(peak, { duration: ms, easing: Easing.inOut(Easing.quad) }), -1, true));
    } else {
      h.value = rest;
    }
    // Cleanup runs on every dep change, not only unmount: stop the loop before the next branch.
    return () => cancelAnimation(h);
  }, [animate, h, rest, peak, ms, delay]);
  return <EqBarView h={h} />;
}

function EqBarView({ h }: { h: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ height: EQ_HEIGHT * h.value }));
  return <Animated.View style={[styles.bar, style]} />;
}

function WeekBlocks({ week }: { week: ProfileWeek | null }) {
  const router = useRouter();
  if (!week) return null;
  const ev = week.nextEvent;
  return (
    <>
      <View style={styles.card}>
        <Text style={styles.head}>This week</Text>
        <View style={styles.row3}>
          <Cell value={week.lockedInSeconds > 0 ? formatSessionDuration(week.lockedInSeconds) : '0m'} label="locked in" />
          {week.steps != null ? <Cell value={week.steps.toLocaleString()} label="steps" /> : null}
          <Cell value={String(week.workouts)} label={week.workouts === 1 ? 'workout' : 'workouts'} />
        </View>
      </View>
      {ev ? (
        <Pressable
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}
          onPress={() => router.push({ pathname: '/event/[id]', params: { id: ev.id } })}
          accessibilityRole="button"
          accessibilityLabel={`Going: ${ev.title}`}>
          <Text style={styles.head}>Going</Text>
          <View style={styles.evRow}>
            <Icon name="calendar" size={16} color={V2.ember2} />
            <View style={styles.flex}>
              <Text style={styles.evTitle} numberOfLines={1}>
                {ev.title} · {dayTimeLabel(ev.startsAt)}
              </Text>
              <Text style={styles.evSub} numberOfLines={1}>
                {[ev.club, ev.place].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Icon name="forward" size={14} color={V2.dim} />
          </View>
        </Pressable>
      ) : null}
    </>
  );
}


function Cell({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.cell}>
      <Text style={styles.cellValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.cellLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  stack: { gap: 10 },
  pressed: { opacity: 0.85 },
  card: { borderRadius: V2_RADIUS.card, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card, padding: 14, gap: 10 },
  head: { color: V2.dim, fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, textTransform: 'uppercase' },
  row3: { flexDirection: 'row' },
  cell: { flex: 1, alignItems: 'center', gap: 2 },
  cellValue: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18, fontVariant: ['tabular-nums'] },
  cellLabel: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 11 },
  evRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  evTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  evSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12, marginTop: 1 },
  // Mock C's block: near-black Spotify surface, art left, the green kicker, bars right, then the CTA.
  listen: { borderRadius: 14, backgroundColor: '#121212', padding: 10, gap: 10 },
  listenRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  listenArt: {
    width: 46,
    height: 46,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: 'rgba(30,215,96,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listenArtImg: { width: 46, height: 46 },
  listenKickerRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  listenKicker: { color: LISTENING_GREEN, fontFamily: Fonts.black, fontSize: 10, letterSpacing: 0.6 },
  listenTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14, marginTop: 1 },
  listenArtist: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12.5 },
  listenPlay: { height: 40, borderRadius: 12, backgroundColor: LISTENING_GREEN, alignItems: 'center', justifyContent: 'center' },
  listenPlayText: { color: '#000', fontFamily: Fonts.bodyBold, fontSize: 14 },
  eq: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: EQ_HEIGHT },
  bar: { width: 3, borderRadius: 1, backgroundColor: LISTENING_GREEN },
});
