import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { FITNESS_SYNC_SOURCES, type SyncSource } from '@/components/fitness-sync-prompt';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader, SpaceSection, SPACE_GUTTER } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { CalendarConsentDialog } from '@/components/calendar-consent-dialog';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useGoogleCalendarConnection } from '@/hooks/use-google-calendar-connection';
import { useSpotifyConnection } from '@/hooks/use-spotify-connection';
import { useStravaConnection } from '@/hooks/use-strava-connection';
import { isSpotifySupported } from '@/lib/spotify';
import { getErrorMessage } from '@/lib/errors';
import { getPlatformFitnessSource, isDeviceFitnessSupported } from '@/lib/fitness-sync';
import { isStravaSupported } from '@/lib/strava';

// Official Strava brand assets (developers.strava.com/guidelines — never redraw these).
const STRAVA_CONNECT_BUTTON = require('../../assets/strava/connect-button/btn_strava_connect_with_orange_x2.png');
const STRAVA_POWERED_BY = require('../../assets/strava/powered-by/api_logo_pwrdBy_strava_horiz_orange.png');

// Settings → "Integrations" (was "Connected apps"; PHILOI_UI_SPEC.md §19) — the persistent,
// discoverable home for connecting a source, so it isn't only reachable by happening to create a
// steps/distance challenge (fitness-sync-prompt.tsx is that contextual entry point; both share
// FITNESS_SYNC_SOURCES). Two sections: Health & Fitness (this platform's own health store + Strava)
// and Productivity (Google Calendar).
//
// ONLY WHAT CAN ACTUALLY CONNECT IS LISTED (App Review, Guideline 2.1). This used to render Whoop
// (not approved by Whoop beyond the dev account) and the other platform's pedometer as a "coming
// soon" row. Whoop comes back with WHOOP_ENABLED; the code behind it was never removed.
//
// Each row is a name, its state, and at most one line of detail; each section has one privacy line.
type ConnectionBundle = {
  connected: boolean;
  loading: boolean;
  connect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
};

function ConnectableRow({
  source,
  supported,
  bundle,
  notSupportedMessage,
  connectButtonAsset,
}: {
  source: SyncSource;
  supported: boolean;
  bundle: ConnectionBundle;
  notSupportedMessage: string;
  /** The official "Connect with X" button image (Strava's brand guidelines require its own
   * exact button asset, not generic "Connect" text) — shown instead of the plain text+chevron
   * when provided and not yet connected. */
  connectButtonAsset?: number;
}) {
  const { connected, loading, connect, disconnect } = bundle;
  const [busy, setBusy] = useState(false);

  async function handlePress() {
    if (!supported) {
      Alert.alert(`${source.name} — coming soon on this build`, notSupportedMessage);
      return;
    }
    if (connected) {
      Alert.alert(`Disconnect ${source.name}?`, 'Philoi will stop syncing progress automatically — you can always log it yourself.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disconnect', style: 'destructive', onPress: () => disconnect() },
      ]);
      return;
    }
    setBusy(true);
    try {
      const ok = await connect();
      if (!ok) {
        Alert.alert('Could not connect', 'That source isn’t available right now — you can log progress manually instead.');
      }
    } catch (e) {
      // A source can fail for a reason the user can act on (Health Connect not installed, or too
      // old to use) — those come through as real messages rather than a silent false, so show
      // them instead of the generic line above.
      Alert.alert(`Couldn’t connect ${source.name}`, getErrorMessage(e, 'Something went wrong — you can log progress manually instead.'));
    } finally {
      setBusy(false);
    }
  }

  const showConnected = supported && connected;

  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={handlePress}
      disabled={loading || busy}
      accessibilityRole="button"
      accessibilityLabel={`${source.name}, ${showConnected ? 'connected' : 'connect'}`}>
      {/* The source's own brand mark on its brand colour — content, not a control, so it stays. */}
      <View style={[styles.icon, { backgroundColor: source.iconBg }]}>
        <Ionicons name={source.icon} size={19} color={source.iconColor} />
      </View>
      <View style={styles.info}>
        <Text style={styles.name}>{source.name}</Text>
        <Text style={styles.detail}>{source.detail}</Text>
      </View>
      {busy || loading ? (
        <ActivityIndicator size="small" color={Colors.navEmber} />
      ) : showConnected ? (
        <ConnectedPill />
      ) : connectButtonAsset ? (
        <Image source={connectButtonAsset} style={styles.connectButtonImage} resizeMode="contain" />
      ) : (
        <>
          <Text style={styles.connectLabel}>Connect</Text>
          <UiGlyph name="forward" size={14} color={Colors.spaceFaint} />
        </>
      )}
    </Pressable>
  );
}

function ConnectedPill() {
  return (
    <View style={styles.connectedPill}>
      <UiGlyph name="check" size={12} color={Colors.green} />
      <Text style={styles.connectedLabel}>Connected</Text>
    </View>
  );
}

function DeviceFitnessRow({ source }: { source: SyncSource }) {
  return (
    <ConnectableRow
      source={source}
      supported={isDeviceFitnessSupported()}
      bundle={useFitnessConnection()}
      notSupportedMessage="This needs a newer build of Philoi. You can log progress manually for now."
    />
  );
}

function StravaRow({ source }: { source: SyncSource }) {
  const bundle = useStravaConnection();
  // Safety net alongside connect()'s own re-check (use-strava-connection.ts) — the real
  // completion happens in app/strava-auth.tsx, a separate screen mount, so refetching whenever
  // this screen regains focus (e.g. router.replace('/connected-apps') from that route) catches
  // the true state even if connect()'s own re-check ran a beat too early.
  useFocusEffect(
    useCallback(() => {
      bundle.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh is stable per hook instance
    }, [])
  );
  return (
    <ConnectableRow
      source={source}
      supported={isStravaSupported()}
      bundle={bundle}
      notSupportedMessage="This needs a newer build of Philoi. You can log progress manually for now."
      connectButtonAsset={STRAVA_CONNECT_BUTTON}
    />
  );
}

// Google Calendar (GCAL_INTEGRATION_SPEC.md) — the odd one out on this screen, and deliberately
// in its own group rather than in FITNESS_SYNC_SOURCES: a calendar can't measure a challenge, and
// listing it among the metric sources would offer it up in the challenge sync sheet, which shares
// that list. It feeds the AI coach and nothing else.
//
// It also gets its own consent step rather than launching straight into Google. Every other row
// here connects a step counter; this one hands Philoi's server a read-only view of everything the
// member has committed to, so the spec asks for the trade to be spelled out BEFORE the Google
// sheet appears, not inferred from a chevron.
function GoogleCalendarRow() {
  const { connected, accountEmail, loading, supported, connect, disconnect } = useGoogleCalendarConnection();
  const [busy, setBusy] = useState(false);
  // `switching` distinguishes the two ways the consent dialog opens. Same promises either way —
  // re-consenting is still consenting — but the title shouldn't say "connect" to someone who
  // already is, and the disconnect confirm must never be what a "switch" tap lands on.
  const [consent, setConsent] = useState<null | { switching: boolean }>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  async function runConnect() {
    setBusy(true);
    try {
      // Resolves false when they back out of Google's chooser or consent screen. That is a
      // non-event, not a failure: close the dialog and leave the row exactly as it was, with no
      // error toast for a decision they made on purpose.
      await connect();
      setConsent(null);
    } catch (e) {
      setConsent(null);
      // connectGoogleCalendar throws with copy the member can act on (calendar permission
      // unticked on Google's screen, no lasting access granted) — show it, not a generic line.
      Alert.alert('Couldn’t connect your calendar', getErrorMessage(e, 'Something went wrong — try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  async function runDisconnect() {
    setBusy(true);
    try {
      await disconnect();
      setConfirmDisconnect(false);
    } catch (e) {
      setConfirmDisconnect(false);
      Alert.alert('Couldn’t disconnect', getErrorMessage(e, 'Something went wrong — try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  function handlePress() {
    if (!supported) {
      Alert.alert(
        'Google Calendar — coming soon',
        'We’re finishing Google’s review for read-only calendar access. Your coach works without it in the meantime.'
      );
      return;
    }
    // Tapping a connected row does nothing on its own — the two things you can do to a live
    // connection are spelled out underneath it, so neither is a surprise.
    if (connected) return;
    setConsent({ switching: false });
  }

  const showConnected = supported && connected;

  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        onPress={handlePress}
        disabled={loading || busy || showConnected}
        accessibilityRole="button"
        accessibilityLabel={`Google Calendar, ${showConnected ? 'connected' : 'connect'}`}>
        <View style={[styles.icon, { backgroundColor: '#1b2436' }]}>
          <Ionicons name="calendar" size={19} color="#5B93F5" />
        </View>
        <View style={styles.info}>
          <Text style={styles.name}>Google Calendar</Text>
          {/* WHICH account, not just "Connected". The Google account is independent of the Philoi
              login, so a member who picked a different one from the chooser has no other way to
              know what is actually attached. */}
          <Text style={styles.detail} numberOfLines={1}>
            {showConnected
              ? accountEmail
                ? `Connected · ${accountEmail}`
                : 'Connected'
              : 'Deadlines · exams · free time'}
          </Text>
        </View>
        {busy || loading ? (
          <ActivityIndicator size="small" color={Colors.navEmber} />
        ) : showConnected ? (
          <ConnectedPill />
        ) : (
          <>
            <Text style={styles.connectLabel}>Connect</Text>
            <UiGlyph name="forward" size={14} color={Colors.spaceFaint} />
          </>
        )}
      </Pressable>

      {showConnected ? (
        <View style={styles.calendarActions}>
          <Pressable onPress={() => setConsent({ switching: true })} disabled={busy} hitSlop={6} accessibilityRole="button">
            <Text style={styles.calendarAction}>Switch account</Text>
          </Pressable>
          <Text style={styles.calendarActionDivider}>·</Text>
          <Pressable onPress={() => setConfirmDisconnect(true)} disabled={busy} hitSlop={6} accessibilityRole="button">
            <Text style={[styles.calendarAction, styles.calendarActionDanger]}>Disconnect</Text>
          </Pressable>
        </View>
      ) : null}

      <CalendarConsentDialog
        visible={consent !== null}
        switching={consent?.switching ?? false}
        busy={busy}
        onCancel={() => setConsent(null)}
        onContinue={() => void runConnect()}
      />

      <ConfirmDialog
        visible={confirmDisconnect}
        title="Disconnect Google Calendar?"
        body="Philoi will forget your calendar and revoke its access at Google. Your coach keeps working — it just won’t know what’s due."
        confirmLabel="Disconnect"
        busy={busy}
        onCancel={() => setConfirmDisconnect(false)}
        onConfirm={() => void runDisconnect()}
      />
    </>
  );
}

const SPOTIFY_SOURCE: SyncSource = {
  ...FITNESS_SYNC_SOURCES[0],
  key: 'spotify' as SyncSource['key'],
  name: 'Spotify',
  detail: 'Your anthem · listening now',
  icon: 'musical-notes',
  iconBg: '#0f2a1a',
  iconColor: '#1DB954',
};

function SpotifyRow() {
  const bundle = useSpotifyConnection();
  useFocusEffect(
    useCallback(() => {
      void bundle.refresh();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh is stable per hook instance
    }, [])
  );
  return (
    <ConnectableRow
      source={{ ...SPOTIFY_SOURCE, detail: bundle.connected && bundle.accountName ? `Connected · ${bundle.accountName}` : SPOTIFY_SOURCE.detail }}
      supported={bundle.supported}
      bundle={bundle}
      notSupportedMessage="Spotify isn’t available on this build yet."
    />
  );
}

export default function ConnectedAppsScreen() {
  const router = useRouter();
  const platformSource = getPlatformFitnessSource();

  return (
    // Top edge only: the global footer owns the bottom inset.
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Integrations" />

      <ScrollView contentContainerStyle={styles.container}>
        <SpaceSection>Health & Fitness</SpaceSection>
        <Text style={styles.subtitle}>Track step and distance challenges automatically. You can always log manually.</Text>

        <View style={styles.group}>
          {/* Only the two that can connect on this device: this platform's own health store and
              Strava. Nothing else in FITNESS_SYNC_SOURCES renders here (see the header note). */}
          {FITNESS_SYNC_SOURCES.map((source) => {
            if (source.key === platformSource) return <DeviceFitnessRow key={source.key} source={source} />;
            if (source.key === 'strava') return <StravaRow key={source.key} source={source} />;
            return null;
          })}
        </View>

        <View style={styles.privacy}>
          <UiGlyph name="lock" size={13} color={Colors.green} />
          <Text style={styles.privacyText}>
            {/* "Steps and distance" alone would under-state it: a Sleep goal reads sleep too. */}
            Philoi never writes to your health data — it only reads steps, sleep and distance to verify a challenge.
            Your campfire sees progress, never raw activity.
          </Text>
        </View>

        {platformSource === 'health_connect' && (
          <Pressable
            style={styles.rationaleLink}
            onPress={() => router.push('/health-connect-rationale')}
            accessibilityRole="link">
            <Text style={styles.rationaleLinkText}>How Philoi uses Health Connect data</Text>
            <UiGlyph name="forward" size={12} color={Colors.navEmber2} />
          </Pressable>
        )}

        {/* ShareSpot 367 · Music. Same "only what can connect" rule as the rest of this screen: the
            row exists only once SPOTIFY_CLIENT_ID is configured (src/lib/spotify.ts). */}
        {isSpotifySupported() && (
          <>
            <SpaceSection>Music</SpaceSection>
            <View style={styles.group}>
              <SpotifyRow />
            </View>
            <View style={styles.privacy}>
              <UiGlyph name="lock" size={13} color={Colors.green} />
              <Text style={styles.privacyText}>
                Only what’s playing right now, for your anthem and lock-in chip. Never stored, never your history.
              </Text>
            </View>
          </>
        )}

        <SpaceSection>Productivity</SpaceSection>

        <View style={styles.group}>
          <GoogleCalendarRow />
        </View>

        <View style={styles.privacy}>
          <UiGlyph name="lock" size={13} color={Colors.green} />
          <Text style={styles.privacyText}>Read-only, server-side, at send time. Never stored, never shown to anyone.</Text>
        </View>

        {/* Official "Powered by Strava" lockup (developers.strava.com/guidelines) — required
            wherever Strava-derived data shows up, kept clearly secondary to Philoi's own mark. */}
        {isStravaSupported() && (
          <View style={styles.poweredByRow}>
            <Image source={STRAVA_POWERED_BY} style={styles.poweredByImage} resizeMode="contain" />
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: Spacing.five,
  },
  subtitle: {
    fontFamily: Fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: Colors.spaceDim,
    marginBottom: Spacing.twelve,
  },
  // A stack of standalone SpaceRow-style panels rather than one card with dividers.
  group: {
    gap: 6,
  },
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
  rowPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
  icon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    flex: 1,
  },
  name: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.ink,
  },
  detail: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: Colors.spaceDim,
    marginTop: 2,
  },
  connectLabel: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12.5,
    color: Colors.navEmber2,
  },
  connectedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  connectedLabel: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.green,
  },
  // The two things you can do to a live calendar grant, under the row rather than behind it. A
  // connected row that opens a menu hides "Disconnect" behind a tap that looks like it might
  // reconnect instead — and "revoke my calendar access" should never be a guess.
  calendarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.twelve,
    paddingVertical: Spacing.one,
  },
  calendarAction: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.spaceDim,
  },
  calendarActionDanger: {
    color: Colors.danger,
  },
  calendarActionDivider: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: Colors.spaceFaint,
  },
  privacy: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: Spacing.twelve,
    paddingHorizontal: 2,
  },
  privacyText: {
    flex: 1,
    fontFamily: Fonts.body,
    fontSize: 11.5,
    color: Colors.spaceDim,
    lineHeight: 16,
  },
  rationaleLink: {
    marginTop: Spacing.twelve,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  rationaleLinkText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12.5,
    color: Colors.navEmber2,
  },
  connectButtonImage: {
    height: 24,
    width: 118,
  },
  poweredByRow: {
    alignItems: 'center',
    marginTop: Spacing.four,
  },
  poweredByImage: {
    height: 16,
    width: 100,
  },
});
