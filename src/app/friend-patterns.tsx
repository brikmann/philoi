import { Ionicons } from '@expo/vector-icons';
import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { HeatGrid, hoursLabel, LockedOverlay, PatternCard, SplitBar, SplitKey } from '@/components/patterns/pattern-cards';
import { Icon } from '@/components/ui/icon';
import { UI_V2 } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useEntitlement } from '@/hooks/use-entitlement';
import { usePatterns } from '@/hooks/use-patterns';
import { fetchFriendPatterns, friendSharesPatterns, type FriendPatterns } from '@/lib/api/friend-patterns';
import {
  BANDS,
  bandHeadline,
  dailyMinutes,
  dayKey,
  domainSplit,
  heatStats,
  heatThresholds,
  peakBand,
  weekGrid,
  WEEKDAYS,
  type Range,
  type Split,
} from '@/lib/patterns';
import { termOf } from '@/lib/term';

// A friend's patterns, side by side with yours (PHILOI_PLUS_SPEC §3f, mocks F1–F2).
//
//   · They don't share (or aren't a friend, or 0316 isn't live) → "private": one plain line. No
//     blur, no paywall. Paying never gets past someone's setting.
//   · They share, you're free → "locked": a soft blur of the shape + Philoi+.
//   · They share, you're Plus → both term grids, both splits, both peak times. Side by side, never
//     a ranking: no "ahead/behind", no winner. A shared peak becomes "Lock in together", a DM draft
//     the student sends themselves. (Rooms have no invite API yet, so the DM is the invite.)
//
// Their data runs up to yesterday (never live) and leaves out Strava (its API terms). Nothing here
// records that you looked.

export default function FriendPatternsScreen() {
  if (!UI_V2) return <Redirect href="/" />;
  return <FriendPatternsView />;
}

type State = { kind: 'loading' } | { kind: 'private' } | { kind: 'locked' } | { kind: 'open'; data: FriendPatterns } | { kind: 'error' };

function FriendPatternsView() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { userId, name: rawName } = useLocalSearchParams<{ userId: string; name?: string }>();
  const name = (typeof rawName === 'string' && rawName.trim()) || 'Your friend';
  const { isMember } = useEntitlement();
  const [now] = useState(() => new Date());
  const term = useMemo(() => termOf(now), [now]);
  // Both sides stop at yesterday: theirs is cut server-side, so yours is cut here to match.
  const shown: Range = useMemo(() => ({ start: term.start, end: new Date(now.getFullYear(), now.getMonth(), now.getDate()) }), [term, now]);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    (async () => {
      const shares = await friendSharesPatterns(userId);
      if (!live) return;
      if (!shares) return setState({ kind: 'private' });
      if (!isMember) return setState({ kind: 'locked' });
      const yesterday = new Date(shown.end.getTime() - 86_400_000);
      try {
        const data = await fetchFriendPatterns(userId, shown.start, yesterday);
        if (live) setState({ kind: 'open', data });
      } catch {
        if (live) setState({ kind: 'error' });
      }
    })();
    return () => {
      live = false;
    };
  }, [userId, isMember, shown, nonce]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={styles.header}>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color={V2.ink} />
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.term}>{state.kind === 'open' ? term.label : ''}</Text>
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          {state.kind === 'loading' ? <ActivityIndicator color={V2.ember} style={styles.loading} /> : null}
          {state.kind === 'error' ? (
            <Pressable onPress={() => setNonce((n) => n + 1)} accessibilityRole="button" style={styles.retry}>
              <Text style={styles.retryText}>Couldn’t load their patterns. Tap to try again.</Text>
            </Pressable>
          ) : null}
          {state.kind === 'private' ? <PrivateState name={name} /> : null}
          {state.kind === 'locked' ? <LockedState name={name} onUnlock={() => router.push('/paywall')} /> : null}
          {state.kind === 'open' && userId ? (
            <SideBySide
              friendId={userId}
              name={name}
              data={state.data}
              shown={shown}
              width={width}
              onTogether={(draft) => router.push({ pathname: '/dm/[friendId]', params: { friendId: userId, draft } })}
            />
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

// ───────────────────────────── F2 · private / locked ─────────────────────────────

function PrivateState({ name }: { name: string }) {
  return (
    <View style={styles.privateCard}>
      <Text style={styles.kicker}>NOT SHARED</Text>
      <Text style={styles.privateTitle}>{name} keeps their patterns private</Text>
      <Text style={styles.privateLine}>Nothing to unlock: they haven’t shared them. Philoi+ can’t see past that.</Text>
    </View>
  );
}

function LockedState({ name, onUnlock }: { name: string; onUnlock: () => void }) {
  // The shape only, drawn from nothing: a locked preview never carries their real numbers.
  const fake = useMemo(() => {
    const m = new Map<string, number>();
    const d = new Date();
    for (let i = 1; i < 70; i++) {
      if (i % 3 === 0 || i % 7 === 2) continue;
      m.set(dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i)), 30 + ((i * 37) % 150));
    }
    return m;
  }, []);
  const weeks = useMemo(() => {
    const d = new Date();
    return weekGrid({ start: new Date(d.getFullYear(), d.getMonth(), d.getDate() - 69), end: d });
  }, []);
  return (
    <View style={styles.lockedWrap}>
      <LockedOverlay title={`See how ${name} locks in`} line="Compare your term side by side." onUnlock={onUnlock}>
        <View style={styles.lockedInner}>
          <HeatGrid weeks={weeks} daily={fake} thresholds={heatThresholds(fake.values())} inRange={() => true} cell={12} />
        </View>
      </LockedOverlay>
    </View>
  );
}

// ───────────────────────────── F1 · side by side ─────────────────────────────

function SideBySide({
  friendId,
  name,
  data,
  shown,
  width,
  onTogether,
}: {
  friendId: string;
  name: string;
  data: FriendPatterns;
  shown: Range;
  width: number;
  onTogether: (draft: string) => void;
}) {
  const { sessions } = usePatterns(shown);
  const weeks = useMemo(() => weekGrid(shown), [shown]);
  const cell = Math.max(6, Math.min(14, Math.floor((width - 2 * SCREEN_PAD - 60) / Math.max(1, weeks.length)) - 2));

  const theirs = useMemo(() => new Map(data.days.map((d) => [d.day, d.minutes])), [data]);
  const theirSplit: Split = useMemo(() => {
    const s = { study: 0, training: 0, other: 0, total: 0 };
    for (const d of data.days) {
      s.study += d.study;
      s.training += d.training;
      s.other += d.other;
    }
    s.total = s.study + s.training + s.other;
    return s;
  }, [data]);

  const mine = useMemo(() => (sessions ? dailyMinutes(sessions, shown) : new Map<string, number>()), [sessions, shown]);
  const mySplit = useMemo(() => (sessions ? domainSplit(sessions, shown) : { study: 0, training: 0, other: 0, total: 0 }), [sessions, shown]);
  const myPeak = useMemo(() => (sessions ? peakBand(sessions, shown).bestBand : null), [sessions, shown]);
  const theirPeak = data.peakBand != null && data.peakWeekday != null ? { band: data.peakBand, weekday: data.peakWeekday } : null;

  // One shared colour scale across both grids, so the same shade means the same time.
  const thresholds = useMemo(() => heatThresholds([...mine.values(), ...theirs.values()]), [mine, theirs]);
  const inRange = (d: Date) => d >= shown.start && d < shown.end;
  const myStats = heatStats(mine);
  const theirStats = heatStats(theirs);

  const sameBand = myPeak && theirPeak && myPeak.band === theirPeak.band;
  const sameDay = sameBand && myPeak.weekday === theirPeak.weekday;
  const togetherDay = sameDay ? WEEKDAYS[myPeak.weekday] : null;

  if (sessions === null) return <ActivityIndicator color={V2.ember} style={styles.loading} />;

  return (
    <>
      <Text style={styles.heading}>Your patterns, side by side</Text>

      <PatternCard icon="chart" title={`${shown.start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to yesterday`}>
        <GridBlock who="You" stats={myStats}>
          <HeatGrid weeks={weeks} daily={mine} thresholds={thresholds} inRange={inRange} cell={cell} />
        </GridBlock>
        <GridBlock who={name} stats={theirStats}>
          <HeatGrid weeks={weeks} daily={theirs} thresholds={thresholds} inRange={inRange} cell={cell} />
        </GridBlock>
      </PatternCard>

      <PatternCard icon="sliders" title="Study vs training">
        <View style={styles.splitRow}>
          <Text style={styles.who}>You</Text>
          <View style={styles.flex}>
            <SplitBar split={mySplit} />
          </View>
        </View>
        <View style={styles.splitRow}>
          <Text style={styles.who} numberOfLines={1}>
            {name}
          </Text>
          <View style={styles.flex}>
            <SplitBar split={theirSplit} />
          </View>
        </View>
        <SplitKey />
      </PatternCard>

      <PatternCard icon="clock" title="Best focus time">
        {sameBand ? (
          <>
            <Text style={styles.headline}>You both focus best</Text>
            <Text style={styles.headlineStrong}>
              {togetherDay ? `${togetherDay} ` : ''}
              {bandHeadline(myPeak.band)}
            </Text>
            <Pressable
              onPress={() =>
                onTogether(`Want to lock in together${togetherDay ? ` ${togetherDay}` : ''} ${BANDS[myPeak.band].noun}? We both focus best then.`)
              }
              accessibilityRole="button"
              style={({ pressed }) => [styles.together, pressed && styles.pressed]}>
              <Icon name="friends" size={15} color={V2.onEmber} />
              <Text style={styles.togetherText}>Lock in together{togetherDay ? ` ${togetherDay}` : ''}</Text>
            </Pressable>
          </>
        ) : (
          <>
            <PeakLine who="You" peak={myPeak} />
            <PeakLine who={name} peak={theirPeak} />
          </>
        )}
      </PatternCard>

      <Text style={styles.foot} key={friendId}>
        Only what {name} chose to share, up to yesterday. Sessions synced from Strava are left out.
      </Text>
    </>
  );
}

function GridBlock({ who, stats, children }: { who: string; stats: { daysActive: number; totalMinutes: number }; children: ReactNode }) {
  return (
    <View style={styles.gridBlock}>
      <View style={styles.gridHead}>
        <Text style={styles.who} numberOfLines={1}>
          {who}
        </Text>
        <Text style={styles.gridStat}>
          {stats.daysActive} {stats.daysActive === 1 ? 'day' : 'days'} · {hoursLabel(stats.totalMinutes)}
        </Text>
      </View>
      {children}
    </View>
  );
}

function PeakLine({ who, peak }: { who: string; peak: { band: number; weekday: number } | null }) {
  return (
    <View style={styles.peakLine}>
      <Text style={styles.who} numberOfLines={1}>
        {who}
      </Text>
      <Text style={styles.peakText}>{peak ? `${WEEKDAYS[peak.weekday]} ${bandHeadline(peak.band)}` : 'Not enough sessions yet'}</Text>
    </View>
  );
}

const SCREEN_PAD = 16;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  title: { flex: 1, color: V2.ink, fontFamily: Fonts.black, fontSize: 18 },
  term: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 12.5 },
  scroll: { paddingHorizontal: SCREEN_PAD, paddingBottom: 48, gap: 12 },
  loading: { marginTop: 48 },
  retry: { marginTop: 32, padding: 16, alignItems: 'center' },
  retryText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13 },
  pressed: { opacity: 0.8 },
  heading: { color: V2.ink, fontFamily: Fonts.black, fontSize: 20, marginTop: 4 },
  kicker: { color: V2.dim, fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1 },
  privateCard: { marginTop: 16, padding: 18, gap: 8, borderRadius: V2_RADIUS.card, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card },
  privateTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 16 },
  privateLine: { color: V2.dim, fontFamily: Fonts.body, fontSize: 13, lineHeight: 19 },
  lockedWrap: { marginTop: 16 },
  lockedInner: { padding: 16, minHeight: 200 },
  gridBlock: { gap: 8, marginTop: 6 },
  gridHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  gridStat: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12 },
  who: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 13, minWidth: 56, maxWidth: 120 },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  headline: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 14 },
  headlineStrong: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18, marginTop: 2 },
  together: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 12,
    paddingVertical: 12,
    borderRadius: V2_RADIUS.pill,
    backgroundColor: V2.ember2,
  },
  togetherText: { color: V2.onEmber, fontFamily: Fonts.bodyBold, fontSize: 14 },
  peakLine: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  peakText: { flex: 1, color: V2.dim, fontFamily: Fonts.body, fontSize: 13 },
  foot: { color: V2.faint, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, textAlign: 'center', marginTop: 4 },
});
