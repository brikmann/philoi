import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { V2 } from '@/components/identity-v2/tokens';
import {
  DetailHeaderCard,
  DetailRow,
  DetailSection,
  PrivacyLine,
  agoLabel,
  dayTimeLabel,
  detailStyles,
  type OutcomeTone,
} from '@/components/integrations/detail-kit';
import { STRAVA_CONNECT_BUTTON } from '@/components/fitness/tracker-prompts';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader } from '@/components/ui/space-kit';
import { Fonts } from '@/constants/theme';
import { useStravaConnection } from '@/hooks/use-strava-connection';
import { fetchStravaSyncLog, syncStravaNow, type StravaSyncEvent, type StravaSyncOutcome } from '@/lib/api/integrations';
import { getErrorMessage } from '@/lib/errors';
import { formatDistanceKm, formatSessionDuration } from '@/lib/format';
import { getStravaLastSyncedAt, isStravaSupported } from '@/lib/strava';

// Official "Powered by Strava" lockup (developers.strava.com/guidelines — never redraw it).
// The WHITE variant: Strava's guidelines pair it with dark backgrounds. The orange lockup's grey
// "POWERED BY" was illegible on these near-black screens (device audit D).
const STRAVA_POWERED_BY = require('../../../assets/strava/powered-by/api_logo_pwrdBy_strava_horiz_white.png');

// Settings → Integrations → Strava (CORE-1 §E.22, mock 30). Free, like every integration.
//
// The SYNC LOG proves the webhook is firing: the last 20 activities and what happened to each —
// Lock-in / Too short / Duplicate (the same workout already came from Apple Health or Health Connect
// within ±10 minutes) / Not a type we count. Rows come from strava_sync_events (0324), written by
// _shared/strava-activity.ts on every webhook / backfill pass, and are owner-only (RLS) like all
// Strava data (Strava API Agreement, §B / 0319). "Sync now" runs strava-backfill over the last 7 days.

const OUTCOME: Record<StravaSyncOutcome, { tag: string; tone: OutcomeTone }> = {
  lock_in: { tag: 'Lock-in', tone: 'ok' },
  too_short: { tag: 'Too short', tone: 'mid' },
  duplicate: { tag: 'Duplicate', tone: 'no' },
  not_counted: { tag: 'Not a type we count', tone: 'mid' },
  error: { tag: 'Couldn’t sync', tone: 'no' },
};

function rowTitle(e: StravaSyncEvent): string {
  const name = e.name || e.sportType || 'Activity';
  return e.distanceM && e.distanceM > 0 ? `${name} · ${formatDistanceKm(e.distanceM)}` : name;
}

function rowSub(e: StravaSyncEvent): string | null {
  if (e.outcome === 'duplicate') {
    const from = e.duplicateOf === 'healthkit' ? 'Apple Health' : 'Health Connect';
    return `${e.startedAt ? `${dayTimeLabel(e.startedAt)} · ` : ''}already from ${from}`;
  }
  const parts = [e.startedAt ? dayTimeLabel(e.startedAt) : null, e.movingSeconds ? formatSessionDuration(e.movingSeconds) : null];
  return parts.filter(Boolean).join(' · ') || null;
}

export default function StravaSettingsScreen() {
  const router = useRouter();
  const strava = useStravaConnection();
  const supported = isStravaSupported();
  const [log, setLog] = useState<StravaSyncEvent[] | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [events, last] = await Promise.all([fetchStravaSyncLog().catch(() => [] as StravaSyncEvent[]), getStravaLastSyncedAt().catch(() => null)]);
    setLog(events);
    const newestLog = events.reduce<string | null>((m, e) => (!m || e.at > m ? e.at : m), null);
    setLastSync([newestLog, last].filter(Boolean).sort().pop() ?? null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  async function syncNow() {
    setSyncing(true);
    try {
      await syncStravaNow();
      setLastSync(new Date().toISOString());
      await reload();
    } catch (e) {
      Alert.alert('Couldn’t sync Strava', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      setSyncing(false);
    }
  }

  async function connect() {
    setBusy(true);
    try {
      if (await strava.connect()) await syncNow();
    } catch (e) {
      Alert.alert('Couldn’t connect Strava', getErrorMessage(e, 'Try again or skip.'));
    } finally {
      setBusy(false);
    }
  }

  function disconnect() {
    Alert.alert('Disconnect Strava?', 'New activities stop arriving. Lock-ins Strava already made stay yours, and the sync log is cleared.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Disconnect',
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          strava
            .disconnect()
            .then(() => setLog([]))
            .catch((e) => Alert.alert('Couldn’t disconnect', getErrorMessage(e, 'Try again in a moment.')))
            .finally(() => setBusy(false));
        },
      },
    ]);
  }

  const connected = supported && strava.connected;
  const status = !supported ? 'Not available on this build' : strava.loading ? 'Checking…' : connected ? 'Connected' : 'Not connected';
  const syncLabel = connected ? (lastSync ? `Last sync ${agoLabel(lastSync)}` : 'No activity synced yet') : null;

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Strava" subtitle="Integrations · all free" />
      <ScrollView contentContainerStyle={detailStyles.body}>
        <DetailHeaderCard
          icon={<Icon name="run" size={19} color="#FC5200" />}
          iconBg="#3a2118"
          name="Strava"
          status={status}
          sub={syncLabel}
          on={connected}
          busy={strava.loading || busy}
        />

        {supported && !connected && !strava.loading ? (
          <Pressable onPress={() => void connect()} disabled={busy} accessibilityRole="button" accessibilityLabel="Connect with Strava" style={styles.connect}>
            <Image source={STRAVA_CONNECT_BUTTON} style={styles.connectImg} resizeMode="contain" />
          </Pressable>
        ) : null}

        {connected ? (
          <>
            <DetailSection>Recent activities</DetailSection>
            {log === null ? (
              <ActivityIndicator color={V2.ember} />
            ) : log.length === 0 ? (
              <View style={detailStyles.card}>
                <Text style={detailStyles.rowSub}>Nothing yet. Your next run or ride shows up here, or tap Sync now to check the last week.</Text>
              </View>
            ) : (
              log.map((e) => {
                const meta = OUTCOME[e.outcome];
                const checkInId = e.checkInId;
                return (
                  <DetailRow
                    key={e.externalId}
                    title={rowTitle(e)}
                    sub={rowSub(e)}
                    tag={meta.tag}
                    tone={meta.tone}
                    onPress={
                      e.outcome === 'lock_in' && checkInId
                        ? () => router.push({ pathname: '/activity/[checkInId]', params: { checkInId } })
                        : undefined
                    }
                  />
                );
              })
            )}

            <Pressable
              onPress={() => void syncNow()}
              disabled={syncing}
              style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
              accessibilityRole="button">
              {syncing ? <ActivityIndicator color={V2.ink} /> : <Icon name="refresh" size={15} color={V2.ink} />}
              <Text style={styles.ghostText}>{syncing ? 'Syncing…' : 'Sync now'}</Text>
            </Pressable>

            <Pressable onPress={disconnect} disabled={busy} hitSlop={6} accessibilityRole="button" style={styles.disconnect}>
              <Text style={styles.disconnectText}>Disconnect</Text>
            </Pressable>
          </>
        ) : null}

        <PrivacyLine>
          Only you see your Strava activities, and the lock-ins they make stay off friends’ feeds, boards and challenges (Strava’s rules).
          Lock-ins need 10+ minutes or 1+ km.
        </PrivacyLine>

        {supported ? (
          <View style={styles.pby}>
            <Image source={STRAVA_POWERED_BY} style={styles.pbyImg} resizeMode="contain" accessibilityLabel="Powered by Strava" />
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.8 },
  connect: { alignItems: 'center' },
  connectImg: { width: 237, height: 48 },
  ghost: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    marginTop: 4,
  },
  ghostText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  disconnect: { alignSelf: 'center', paddingVertical: 4 },
  disconnectText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: V2.afterglow },
  pby: { alignItems: 'center', marginTop: 8 },
  pbyImg: { height: 16, width: 100 },
});
