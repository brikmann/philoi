import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { parseIsoDay, weekendRangeLabel, weekRangeLabel } from '@/components/identity-v2/archive-weeks';
import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { PrimaryButton } from '@/components/ui/primary-button';
import { Colors, EMBER_GRADIENT, Fonts } from '@/constants/theme';
import { getWeeklyLog, type WeeklyLog } from '@/lib/api/weekly-log';

// ── WEEKLY LOG REVEAL (PHILOI_v2_DIRECTION §6) ──
//
// The Sunday-night ritual: the week tossed onto the collective campfire. Campus totals count up —
// photos, gym hours, study hours, everything else — plus the most-active club and the Afterglow
// teaser (weekend nights only). Net-new, additive; the aggregate numbers are stubbed here with a
// TODO for the real query so the screen ships without a backend or migration.

// Real numbers since 0311: get_campus_week_log, counts only and k-anonymity thresholded. A null
// is "too few people to show", never zero, so it renders as "quiet" rather than a fake 0.
const EMPTY: WeeklyLog = {
  weekRange: '',
  quiet: true,
  moments: null,
  photos: null,
  gymHours: null,
  studyHours: null,
  otherHours: null,
  topClub: null,
  afterglowMoments: null,
};

const shown = (v: number | null, n: number, suffix = ''): string => (v === null ? 'quiet' : `${n.toLocaleString()}${suffix}`);

function useCountUp(to: number, duration = 1300, delay = 300): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    let raf = 0;
    let start: number | null = null;
    const timer = setTimeout(() => {
      const step = (ts: number) => {
        if (start === null) start = ts;
        const p = Math.min((ts - start) / duration, 1);
        setValue(Math.floor((1 - Math.pow(1 - p, 3)) * to));
        if (p < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }, delay);
    return () => {
      clearTimeout(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [to, duration, delay]);
  return value;
}

/** Whole weeks between a past Monday and this week's Monday, clamped to the RPC's 0–12 window. */
function weeksBack(monday: Date): number {
  const now = new Date();
  const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const n = Math.round((thisMonday.getTime() - monday.getTime()) / (7 * 86400000));
  return Math.min(12, Math.max(0, n));
}

export default function WeeklyLogScreen() {
  const router = useRouter();
  // Optional replay from the Archive: ?week=<ISO Monday>[&afterglow=1] asks the server for that
  // week (get_campus_week_log takes 0–12 weeks back) and relabels the range. No param = this week.
  const params = useLocalSearchParams<{ week?: string; afterglow?: string }>();
  const replayMonday = parseIsoDay(params.week);
  const isAfterglowReplay = replayMonday !== null && params.afterglow === '1';
  const weekOffset = replayMonday ? weeksBack(replayMonday) : 0;
  const [data, setData] = useState<WeeklyLog>(EMPTY);
  useEffect(() => {
    let cancelled = false;
    getWeeklyLog(weekOffset)
      .then((log) => {
        if (cancelled || !log) return;
        if (!replayMonday) {
          setData(log);
          return;
        }
        const tail = log.weekRange.indexOf(' · ');
        const label = isAfterglowReplay ? weekendRangeLabel(replayMonday) : weekRangeLabel(replayMonday);
        setData({ ...log, weekRange: label + (tail >= 0 ? log.weekRange.slice(tail) : '') });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // replayMonday is derived from params.week; keying on the string keeps the effect stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekOffset, params.week, isAfterglowReplay]);

  const photos = useCountUp(data.photos ?? 0);
  const gym = useCountUp(data.gymHours ?? 0);
  const study = useCountUp(data.studyHours ?? 0);
  const other = useCountUp(data.otherHours ?? 0);

  // useState, not useRef(...).current: a ref read during render trips the React Compiler lint.
  const [flick] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(flick, { toValue: 1, duration: 1300, useNativeDriver: true }),
        Animated.timing(flick, { toValue: 0, duration: 1300, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [flick]);
  const flameScale = flick.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08] });

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.head}>
          <Text style={styles.kicker}>{isAfterglowReplay ? 'Afterglow · Weekly Log' : 'Weekly Log'}</Text>
          <Text style={styles.title}>Your week on the Fire</Text>
          <Text style={styles.dateline}>{data.weekRange}</Text>
        </View>

        {/* campfire scene */}
        <View style={styles.scene}>
          <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
            <Defs>
              <RadialGradient id="wlGlow" cx="50%" cy="78%" r="55%">
                <Stop offset="0" stopColor="#ff7a2f" stopOpacity={0.55} />
                <Stop offset="0.6" stopColor="#ff7a2f" stopOpacity={0.12} />
                <Stop offset="1" stopColor="#ff7a2f" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx="50%" cy="80%" r="60%" fill="url(#wlGlow)" />
          </Svg>
          <Animated.View style={{ transform: [{ scale: flameScale }] }}>
            <Svg width={92} height={110} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
              <Defs>
                <LinearGradient id="wlFlame" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={EMBER_GRADIENT[2]} />
                  <Stop offset="1" stopColor={EMBER_GRADIENT[0]} />
                </LinearGradient>
              </Defs>
              <Path d={FLAME_PATH} fill="url(#wlFlame)" />
            </Svg>
          </Animated.View>
          <Text style={styles.sceneCap}>
            {data.quiet || data.moments === null
              ? 'A quiet week on the fire so far'
              : `${data.moments.toLocaleString()} moments, tossed on the fire this week`}
          </Text>
        </View>

        {/* stat grid */}
        <View style={styles.grid}>
          <Stat icon="camera" value={shown(data.photos, photos)} label="photos shared" />
          <Stat icon="barbell" value={shown(data.gymHours, gym, ' h')} label="hours at the gym" />
          <Stat icon="book" value={shown(data.studyHours, study, ' h')} label="hours studying" />
          <Stat icon="sparkles" value={shown(data.otherHours, other, ' h')} label="everything else" />
        </View>

        {/* most active club */}
        <View style={styles.clubRow}>
          <View style={styles.crest}>
            <Text style={styles.crestText}>
              {(data.topClub?.name ?? '')
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase())
                .join('') || '·'}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.clubKicker}>Most active circle this week</Text>
            <Text style={styles.clubName}>
              {data.topClub ? `${data.topClub.name} · ${data.topClub.hours} hrs logged` : 'Not enough circle activity to call it yet'}
            </Text>
          </View>
        </View>

        {/* afterglow teaser */}
        <View style={styles.afterglow}>
          <View style={styles.moon}>
            <Ionicons name="moon" size={16} color="#1a0f2e" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.agKicker}>Afterglow</Text>
            <Text style={styles.agValue}>{data.afterglowMoments === null ? 'Quiet so far' : `${data.afterglowMoments} nightlife moments`}</Text>
          </View>
          <Text style={styles.agLock}>Fri–Sun{'\n'}8pm – 4am</Text>
        </View>

        <View style={{ marginTop: 16 }}>
          <PrimaryButton label="Throw in your log" onPress={close} />
        </View>
        {/* SOUVENIRS §1 · the campus week above, YOUR week here: the person's own collage. */}
        <View style={{ marginTop: 10 }}>
          <PrimaryButton label="See your souvenir" variant="ghost" onPress={() => router.push('/souvenir')} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Stat({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <View style={styles.statIcon}>
        <Ionicons name={icon} size={17} color="#2a1206" />
      </View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.cream },
  body: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 36 },
  head: { alignItems: 'center', marginBottom: 6 },
  kicker: { fontFamily: Fonts.bodyBold, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase', color: Colors.amber },
  title: { fontFamily: Fonts.black, fontSize: 24, color: Colors.ink, marginTop: 2 },
  dateline: { fontFamily: Fonts.body, fontSize: 11, color: Colors.muted, marginTop: 2 },
  scene: { height: 240, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  sceneCap: { position: 'absolute', bottom: 6, fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.warmSubtext },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 8 },
  stat: {
    width: '48%',
    flexGrow: 1,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 16,
    backgroundColor: Colors.card,
    padding: 13,
  },
  statIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: Colors.amber, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  statValue: { fontFamily: Fonts.black, fontSize: 24, color: Colors.ink },
  statLabel: { fontFamily: Fonts.body, fontSize: 11, color: Colors.muted, marginTop: 1 },
  clubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,0.4)',
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
    backgroundColor: Colors.card,
  },
  crest: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.green, alignItems: 'center', justifyContent: 'center' },
  crestText: { fontFamily: Fonts.black, fontSize: 13, color: '#eafff4' },
  clubKicker: { fontFamily: Fonts.bodyBold, fontSize: 9.5, letterSpacing: 1, textTransform: 'uppercase', color: Colors.amber },
  clubName: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink, marginTop: 1 },
  afterglow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderColor: Colors.line,
    borderRadius: 14,
    padding: 11,
    marginTop: 10,
    backgroundColor: 'rgba(122,77,240,0.12)',
  },
  moon: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.legend, alignItems: 'center', justifyContent: 'center' },
  agKicker: { fontFamily: Fonts.bodyBold, fontSize: 9.5, letterSpacing: 1, textTransform: 'uppercase', color: '#c9a9ff' },
  agValue: { fontFamily: Fonts.bodyBold, fontSize: 13.5, color: Colors.ink, marginTop: 1 },
  agLock: { fontFamily: Fonts.body, fontSize: 10, color: Colors.muted, textAlign: 'right' },
});
