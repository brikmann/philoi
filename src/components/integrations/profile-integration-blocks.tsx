import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { dayTimeLabel } from '@/components/integrations/detail-kit';
import { NowPlayingCard } from '@/components/integrations/spotify-attribution';
import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { friendNowPlayingToTrack, useFriendNowPlaying } from '@/hooks/use-friend-now-playing';
import { useMyNowPlaying } from '@/hooks/use-my-now-playing';
import { useProfileWeek } from '@/hooks/use-profile-week';
import { getShowNowPlaying, type ProfileWeek } from '@/lib/api/integrations';
import { formatSessionDuration } from '@/lib/format';
import { isDeviceFitnessSupported } from '@/lib/fitness-sync';
import { readHealthWeek } from '@/lib/health-week';
import { getHealthLockInsOn } from '@/lib/integration-prefs';
import { isSpotifySupported } from '@/lib/spotify';

// THE PROFILE'S INTEGRATION BLOCKS (CORE-1 §E.24, mock 33) — the same three blocks on your own
// profile and a friend's, under the same switches:
//
//   Listening to — Spotify, only while something is playing AND "On my profile while I'm listening"
//                  is on. Own: spotify-now-playing. Friend: §F's read (use-friend-now-playing.ts).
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
      <FriendListeningBlock userId={userId} />
      <WeekBlocks week={week} />
    </View>
  );
}

export function FriendListeningBlock({ userId }: { userId: string }) {
  const np = useFriendNowPlaying(userId);
  return <NowPlayingCard track={friendNowPlayingToTrack(np)} />;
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
});
