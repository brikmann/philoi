import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import {
  DetailHeaderCard,
  DetailRow,
  DetailSection,
  DetailSwitchRow,
  PrivacyLine,
  dayTimeLabel,
  detailStyles,
  type OutcomeTone,
} from '@/components/integrations/detail-kit';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader } from '@/components/ui/space-kit';
import { Fonts } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { setShowSteps, type HealthImportOutcome } from '@/lib/api/integrations';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { getPlatformFitnessSource, isDeviceFitnessSupported, requestDeviceWorkoutAuthorization } from '@/lib/fitness-sync';
import { formatSessionDuration } from '@/lib/format';
import { openHealthConnectManager } from '@/lib/health-connect';
import { readHealthWeek, type HealthWeek } from '@/lib/health-week';
import { getHealthLockInsOn, setHealthLockInsOn } from '@/lib/integration-prefs';

// Settings → Integrations → Apple Health / Health Connect (CORE-1 §E.23, mock 32). Free, like every
// integration. With challenges retired this is Health's home: this week's steps by day, workouts and
// active time; which workouts became lock-ins; and two switches.
//
//   "Turn workouts into lock-ins"      — device-local, ON. Cardio / strength workouts of 10+ min
//                                        become lock-ins (import_health_workouts, 0324), deduped
//                                        ±10 min against Strava.
//   "Show weekly steps on my profile"  — profiles.show_steps, OFF. Off also deletes the stored total.
//
// Same screen on iOS (titled Apple Health) and Android (Health Connect). Read on screen open; no
// background polling.

const WORKOUTS_ASKED_KEY = 'philoi.health.workouts_asked';
const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

const OUTCOME: Record<HealthImportOutcome, { tag: string; tone: OutcomeTone }> = {
  lock_in: { tag: 'Lock-in', tone: 'ok' },
  duplicate: { tag: 'Duplicate', tone: 'no' },
  too_short: { tag: 'Too short', tone: 'mid' },
  skipped: { tag: 'Not counted', tone: 'mid' },
};

export default function HealthSettingsScreen() {
  const router = useRouter();
  const { profile, refreshProfile } = useAuth();
  const device = useFitnessConnection();
  const supported = isDeviceFitnessSupported();
  const isIos = getPlatformFitnessSource() === 'apple_health';
  const name = isIos ? 'Apple Health' : 'Health Connect';

  const [week, setWeek] = useState<HealthWeek | null>(null);
  const [reading, setReading] = useState(false);
  const [readAt, setReadAt] = useState<Date | null>(null);
  const [lockInsOn, setLockInsOn] = useState(true);
  const [stepsOn, setStepsOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const showSteps = profile?.show_steps === true;

  const read = useCallback(
    async (opts?: { askWorkouts?: boolean }) => {
      if (!supported || !device.connected) return;
      setReading(true);
      try {
        const importOn = await getHealthLockInsOn();
        setLockInsOn(importOn);
        // Ask for workouts once per device (or when the switch is turned on). Steps are already granted.
        const asked = (await AsyncStorage.getItem(WORKOUTS_ASKED_KEY).catch(() => null)) === 'true';
        if (opts?.askWorkouts || (!asked && importOn)) {
          await requestDeviceWorkoutAuthorization().catch(() => false);
          await AsyncStorage.setItem(WORKOUTS_ASKED_KEY, 'true').catch(() => {});
        }
        const w = await readHealthWeek({ importWorkouts: importOn, shareSteps: showSteps });
        setWeek(w);
        setReadAt(new Date());
      } catch {
        // A failed read leaves the last numbers; the header says when they're from.
      } finally {
        setReading(false);
      }
    },
    [supported, device.connected, showSteps]
  );

  useFocusEffect(
    useCallback(() => {
      setStepsOn(showSteps);
      void read();
    }, [read, showSteps])
  );

  async function connect() {
    setBusy(true);
    try {
      // false = the permission sheet was declined or backed out of. That's the member's choice, not
      // a failure: the screen stays as it was, with Connect still there (audit A #5).
      const ok = await device.connect();
      if (ok) await read({ askWorkouts: true });
    } catch (e) {
      Alert.alert(`Couldn’t connect ${name}`, getErrorMessage(e, 'Try again or skip.'));
    } finally {
      setBusy(false);
    }
  }

  function toggleLockIns(v: boolean) {
    setLockInsOn(v);
    void setHealthLockInsOn(v).then(() => (v ? read({ askWorkouts: true }) : undefined));
  }

  async function toggleSteps(v: boolean) {
    setStepsOn(v);
    try {
      await setShowSteps(v);
      await refreshProfile();
      if (v) await read();
    } catch (e) {
      setStepsOn(!v);
      Alert.alert('Couldn’t change that', getErrorMessage(e, 'Try again in a moment.'));
    }
  }

  const connected = supported && device.connected;
  const status = !supported ? 'Not available on this phone' : device.loading ? 'Checking…' : connected ? 'Connected · read-only' : 'Not connected';
  const max = Math.max(1, ...(week?.stepsByDay ?? []).map((s) => s ?? 0));
  const todayIdx = (new Date().getDay() + 6) % 7;

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title={name} subtitle="Integrations · all free" />
      <ScrollView contentContainerStyle={detailStyles.body}>
        <DetailHeaderCard
          icon={<Icon name="heart" size={19} color={V2.ember2} />}
          iconBg="#1e3329"
          name={name}
          status={status}
          sub={connected ? (readAt ? 'Read just now, from this phone' : 'Reading…') : null}
          on={connected}
          busy={device.loading || busy || reading}
        />

        {supported && !connected && !device.loading ? (
          <Pressable onPress={() => void connect()} disabled={busy} style={({ pressed }) => [styles.cta, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.ctaText}>Connect {name}</Text>
          </Pressable>
        ) : null}

        {connected ? (
          <>
            <View style={detailStyles.card}>
              <Text style={styles.cardHead}>This week</Text>
              <View style={styles.bars}>
                {DAYS.map((d, i) => {
                  const s = week?.stepsByDay[i] ?? null;
                  return (
                    <View key={i} style={styles.barCol} accessibilityLabel={s == null ? undefined : `${d}: ${s.toLocaleString()} steps`}>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.bar,
                            { height: `${Math.max(4, Math.round(((s ?? 0) / max) * 100))}%` },
                            i === todayIdx && styles.barToday,
                            s == null && styles.barFuture,
                          ]}
                        />
                      </View>
                      <Text style={styles.barDay}>{d}</Text>
                    </View>
                  );
                })}
              </View>
              <View style={styles.stats}>
                <Stat value={week ? week.steps.toLocaleString() : '–'} label="steps" />
                <Stat value={week ? String(week.workouts.length) : '–'} label="workouts" />
                <Stat value={week ? formatSessionDuration(week.activeSeconds) : '–'} label="active" />
              </View>
            </View>

            <DetailSection>Workouts that became lock-ins</DetailSection>
            {week && week.workouts.length > 0 ? (
              week.workouts.map((w) => {
                const meta = w.outcome ? OUTCOME[w.outcome] : w.kind === 'other' ? { tag: 'Not a type we count', tone: 'mid' as const } : null;
                const checkInId = w.checkInId;
                return (
                  <DetailRow
                    key={w.id}
                    title={w.title}
                    sub={`${dayTimeLabel(w.startedAt)} · ${formatSessionDuration(w.durationSeconds)}`}
                    tag={lockInsOn ? (meta?.tag ?? null) : null}
                    tone={meta?.tone}
                    onPress={
                      w.outcome === 'lock_in' && checkInId
                        ? () => router.push({ pathname: '/activity/[checkInId]', params: { checkInId } })
                        : undefined
                    }
                  />
                );
              })
            ) : (
              <View style={detailStyles.card}>
                <Text style={detailStyles.rowSub}>
                  {week ? 'No workouts this week yet. Record one with your watch or phone and it shows up here.' : 'Reading this week…'}
                </Text>
              </View>
            )}

            <View style={detailStyles.card}>
              <DetailSwitchRow
                title="Turn workouts into lock-ins"
                sub="Runs, rides, walks and strength sessions of 10+ minutes. Friends see the lock-in, never your health numbers."
                value={lockInsOn}
                onChange={toggleLockIns}
              />
              <View style={detailStyles.divider} />
              <DetailSwitchRow
                title="Show weekly steps on my profile"
                sub="Friends see this week’s total. Off deletes it from Philoi."
                value={stepsOn}
                onChange={(v) => void toggleSteps(v)}
              />
            </View>

            {!isIos ? (
              <Pressable onPress={() => openHealthConnectManager()} style={styles.link} accessibilityRole="link">
                <Text style={styles.linkText}>Manage in Health Connect</Text>
                <Icon name="external" size={12} color={V2.ember2} />
              </Pressable>
            ) : null}
          </>
        ) : null}

        <PrivacyLine>
          Read-only. Philoi reads steps and workouts on this phone when you open this screen. Only a workout’s type, time and length leave
          it, as a lock-in; steps leave only as one weekly total, and only with the profile switch on. Never sold, never used for ads.
        </PrivacyLine>
      </ScrollView>
    </Screen>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.8 },
  cta: { height: 50, borderRadius: 14, backgroundColor: V2.ember, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: Fonts.black, fontSize: 15, color: V2.onEmber },
  cardHead: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, textTransform: 'uppercase', marginBottom: 10 },
  bars: { flexDirection: 'row', gap: 8, height: 92 },
  barCol: { flex: 1, alignItems: 'center', gap: 4 },
  barTrack: { flex: 1, width: '100%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderRadius: 4, backgroundColor: 'rgba(255,176,90,0.45)' },
  barToday: { backgroundColor: V2.ember },
  barFuture: { backgroundColor: V2.line },
  barDay: { fontFamily: Fonts.bodySemiBold, fontSize: 10.5, color: V2.dim },
  stats: { flexDirection: 'row', marginTop: 12, borderTopWidth: 1, borderTopColor: V2.line, paddingTop: 10, borderRadius: V2_RADIUS.tile },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: Fonts.black, fontSize: 18, color: V2.ink, fontVariant: ['tabular-nums'] },
  statLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: V2.dim },
  link: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  linkText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: V2.ember2 },
});
