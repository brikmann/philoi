import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { FITNESS_SYNC_SOURCES } from '@/components/fitness-sync-prompt';
import { Icon, type IconName } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { useGoogleCalendarConnection } from '@/hooks/use-google-calendar-connection';
import { useSpotifyConnection } from '@/hooks/use-spotify-connection';
import { useStravaConnection } from '@/hooks/use-strava-connection';
import { getPlatformFitnessSource, isDeviceFitnessSupported } from '@/lib/fitness-sync';
import { isSpotifySupported } from '@/lib/spotify';
import { isStravaSupported } from '@/lib/strava';

// Official Strava brand asset (developers.strava.com/guidelines — never redraw it).
// The WHITE variant: Strava's guidelines pair it with dark backgrounds. The orange lockup's grey
// "POWERED BY" was illegible on these near-black screens (device audit D).
const STRAVA_POWERED_BY = require('../../assets/strava/powered-by/api_logo_pwrdBy_strava_horiz_white.png');

// SETTINGS → INTEGRATIONS (CORE-1 §0, CORE_MOCKS 18). The hub: Google Calendar, Strava, Apple Health /
// Health Connect and — only in builds with SPOTIFY_CLIENT_ID — Spotify, listed as EQUALS. Every one is
// free: no Plus badge, no lock, no upsell on this screen or behind any row (Philoi+ is only advanced
// analytics and cosmetics). Each row shows its status and opens its own detail screen, which owns the
// connect / disconnect flow and its consent copy:
//
//   Google Calendar          → /google-calendar (read "what fits" + write "add events I join")
//   Strava                   → /settings/strava (sync log + Sync now, CORE-1 §E.22)
//   Apple Health /
//   Health Connect           → /settings/health (this week + workouts → lock-ins, CORE-1 §E.23)
//   Spotify                  → /settings/spotify (listening now + where it shows, CORE-1 §E.20)
//
// ONLY WHAT CAN ACTUALLY CONNECT IS LISTED (App Review, Guideline 2.1): Strava without its client id,
// a health store this binary can't reach, and Spotify outside its builds don't render. Whoop stays off
// with WHOOP_ENABLED.

type RowProps = {
  icon: IconName;
  iconColor: string;
  iconBg: string;
  name: string;
  /** What it does, shown while not connected. */
  blurb: string;
  connected: boolean;
  /** Which account, when known — shown instead of a bare "Connected". */
  connectedDetail?: string | null;
  loading: boolean;
  href: Href;
};

function IntegrationRow({ icon, iconColor, iconBg, name, blurb, connected, connectedDetail, loading, href }: RowProps) {
  const router = useRouter();
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={() => router.push(href)}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${connected ? 'connected' : 'not connected'}`}>
      {/* The source's own colour on its tile — content, not a control. */}
      <View style={[styles.icon, { backgroundColor: iconBg }]}>
        <Icon name={icon} size={19} color={iconColor} />
      </View>
      <View style={styles.info}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.detail} numberOfLines={2}>
          {connected ? (connectedDetail ? `Connected · ${connectedDetail}` : 'Connected') : blurb}
        </Text>
      </View>
      {loading ? (
        <ActivityIndicator size="small" color={Colors.navEmber} />
      ) : connected ? (
        <View style={styles.connectedPill}>
          <Icon name="check" size={12} color={Colors.green} />
          <Text style={styles.connectedLabel}>On</Text>
        </View>
      ) : (
        <Text style={styles.connectLabel}>Connect</Text>
      )}
      <Icon name="forward" size={14} color={Colors.spaceFaint} />
    </Pressable>
  );
}

function GoogleCalendarRow() {
  const { connected, accountEmail, loading, supported, refresh } = useGoogleCalendarConnection();
  // The detail screen connects / disconnects; re-read whenever the hub comes back into view.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );
  return (
    <IntegrationRow
      icon="calendar"
      iconColor="#5B93F5"
      iconBg="#1b2436"
      name="Google Calendar"
      // Club events only exist with clubs on; otherwise the calendar is the coach's view of your week.
      blurb={CLUBS_ENABLED ? 'See which club events fit your week, and add the ones you join' : 'Your coach plans around your classes and deadlines'}
      connected={supported && connected}
      connectedDetail={accountEmail}
      loading={loading}
      href={'/google-calendar' as Href}
    />
  );
}

function StravaRow() {
  const strava = useStravaConnection();
  // The Strava redirect completes in its own route (strava-auth.tsx), so re-read on every focus.
  useFocusEffect(
    useCallback(() => {
      strava.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh is stable per hook instance
    }, [])
  );
  return (
    <IntegrationRow
      icon="run"
      iconColor="#FC5200"
      iconBg="#3a2118"
      name="Strava"
      blurb="Runs and rides become lock-ins automatically"
      connected={strava.connected}
      loading={strava.loading}
      href={'/settings/strava' as Href}
    />
  );
}

function HealthRow({ name }: { name: string }) {
  const device = useFitnessConnection();
  return (
    <IntegrationRow
      icon="heart"
      iconColor={Colors.green}
      iconBg="#1e3329"
      name={name}
      blurb="Steps and workouts count toward your goals"
      connected={device.connected}
      loading={device.loading}
      href={'/settings/health' as Href}
    />
  );
}

function SpotifyRow() {
  const { connected, accountName, loading, refresh } = useSpotifyConnection();
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );
  return (
    <IntegrationRow
      icon="music"
      iconColor="#1DB954"
      iconBg="#0f2a1a"
      name="Spotify"
      blurb="Your anthem, and what's playing on your lock-in"
      connected={connected}
      connectedDetail={accountName}
      loading={loading}
      href={'/settings/spotify' as Href}
    />
  );
}

export default function ConnectedAppsScreen() {
  const router = useRouter();
  const platformSource = getPlatformFitnessSource();
  const healthName = FITNESS_SYNC_SOURCES.find((s) => s.key === platformSource)?.name ?? null;
  const showHealth = healthName != null && isDeviceFitnessSupported();
  const showStrava = isStravaSupported();

  return (
    // Top edge only: the global footer owns the bottom inset.
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Integrations" />

      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.subtitle}>All free. Connect what you already use, skip any of them, change it any time.</Text>

        <View style={styles.group}>
          <GoogleCalendarRow />
          {showStrava ? <StravaRow /> : null}
          {showHealth ? <HealthRow name={healthName} /> : null}
          {isSpotifySupported() ? <SpotifyRow /> : null}
        </View>

        <View style={styles.privacy}>
          <Icon name="lock" size={13} color={Colors.green} />
          <Text style={styles.privacyText}>
            Nothing from these is sold or shown to clubs. Each one’s own screen says exactly what it reads and who
            sees it.
          </Text>
        </View>

        {platformSource === 'health_connect' && showHealth ? (
          <Pressable style={styles.rationaleLink} onPress={() => router.push('/health-connect-rationale')} accessibilityRole="link">
            <Text style={styles.rationaleLinkText}>How Philoi uses Health Connect data</Text>
            <Icon name="forward" size={12} color={Colors.navEmber2} />
          </Pressable>
        ) : null}

        {/* Official "Powered by Strava" lockup (developers.strava.com/guidelines), kept clearly
            secondary to Philoi's own mark. */}
        {showStrava ? (
          <View style={styles.poweredByRow}>
            <Image source={STRAVA_POWERED_BY} style={styles.poweredByImage} resizeMode="contain" accessibilityLabel="Powered by Strava" />
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: SPACE_GUTTER, paddingBottom: Spacing.five },
  subtitle: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 19, color: Colors.spaceDim, marginBottom: Spacing.twelve },
  group: { gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingVertical: 12,
    paddingHorizontal: Spacing.twelve,
    borderRadius: 13,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  rowPressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  icon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1 },
  name: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  detail: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim, marginTop: 2 },
  connectLabel: { fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.navEmber2 },
  connectedPill: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  connectedLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: Colors.green },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: Spacing.twelve, paddingHorizontal: 2 },
  privacyText: { flex: 1, fontFamily: Fonts.body, fontSize: 11.5, color: Colors.spaceDim, lineHeight: 16 },
  rationaleLink: {
    marginTop: Spacing.twelve,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  rationaleLinkText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: Colors.navEmber2 },
  poweredByRow: { alignItems: 'center', marginTop: Spacing.four },
  poweredByImage: { height: 16, width: 100 },
});
