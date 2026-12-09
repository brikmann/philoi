import { Ionicons } from '@expo/vector-icons';
import { Redirect, Stack, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import {
  DOMAIN_COLOR,
  EmptyLine,
  HeatGrid,
  HeatLegend,
  hoursLabel,
  LockedInLine,
  LockedOverlay,
  minutesLabel,
  PatternCard,
  PeakGrid,
  SplitKey,
  StatRow,
  WeeklyBars,
  WeekStrip,
} from '@/components/patterns/pattern-cards';
import { Icon } from '@/components/ui/icon';
import { UI_V2 } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useEntitlement } from '@/hooks/use-entitlement';
import { usePatterns } from '@/hooks/use-patterns';
import {
  bandHeadline,
  BANDS,
  dailyMinutes,
  dayKey,
  daysPerWeek,
  domainSplit,
  heatStats,
  heatThresholds,
  mondayOf,
  PEAK_MIN_SESSIONS,
  PLACE_MIN_SESSIONS,
  peakBand,
  peakRange,
  rankPlaces,
  splitPercents,
  strongestDayLine,
  topPlaceShare,
  weekGrid,
  weeklySplits,
  type Range,
  type Session,
  type Split,
} from '@/lib/patterns';
import { PLUS_BENEFITS } from '@/lib/plus-benefits';
import { termOf, termsSince, type Term } from '@/lib/term';

// /patterns — KNOW YOUR PATTERNS (PHILOI_PLUS_SPEC §3, PLUS_UTILITY_MOCKS 1–3 + 9). Your own
// completed sessions, read four ways:
//
//   3a  Your term at a glance   "Locked in 58 of 100 days", the term grid on YOUR quintiles, 3 numbers
//   3b  Study vs training       per-week stacked bars + the term's split
//   3c  When you focus best     weekday × six time bands, "You focus best evenings, 6–10pm"
//   3e  Where you lock in best  your campus places by average session (min 3 visits) or total time
//
// FREE (mock 2): this week only (strip, hours, study share), with the term grid and peak hours
// behind a scrim on neutral SAMPLE data. PLUS (mock 1): everything, past terms, and the two share
// stickers. The split is useEntitlement().isMember (= usePhiloiPlus, plus the __DEV__ override).
//
// Self only: entry points are your own Profile and the drawer. There is no ?userId= and never will
// be; every query filters to the signed-in user.
//
// Tone: observational. No red, no "you slacked", no "you're missing out"; an empty week is just empty.

const SCREEN_PAD = 16;
const CARD_PAD = 16;
const DAY_MS = 86_400_000;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** §3e ships once 0316 (check_in_places) is in prod; dev builds always show it for the walkthrough. */
const PLACES_ON = __DEV__ || PLUS_BENEFITS.some((b) => b.key === 'places' && b.shipped);

export default function PatternsScreen() {
  if (!UI_V2) return <Redirect href="/" />;
  return <Patterns />;
}

function Patterns() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { isMember } = useEntitlement();
  // Fixed per visit, so the fetch isn't re-keyed by a fresh Date every render.
  const [now] = useState(() => new Date());
  const current = useMemo(() => termOf(now), [now]);
  const [termKey, setTermKey] = useState<string>(current.key);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const thisWeek: Range = useMemo(() => {
    const m = mondayOf(now);
    return { start: m, end: new Date(m.getFullYear(), m.getMonth(), m.getDate() + 7) };
  }, [now]);
  const peak = useMemo(() => peakRange(current.start, now), [current, now]);

  // Free users only ever see the current term; a Plus member can step back through past ones.
  const [firstSeen, setFirstSeen] = useState<Date | null>(null);
  const terms = useMemo(() => (firstSeen ? termsSince(firstSeen, now) : [current]), [firstSeen, now, current]);
  const term = isMember ? (terms.find((t) => t.key === termKey) ?? current) : current;

  // One fetch covering everything drawn: the shown term, this week and the peak window.
  const fetchRange: Range = useMemo(() => {
    const start = Math.min(term.start.getTime(), thisWeek.start.getTime(), peak.start.getTime());
    const end = Math.max(term.end.getTime(), thisWeek.end.getTime());
    return { start: new Date(start), end: new Date(end) };
  }, [term, thisWeek, peak]);
  const { sessions, firstAt, error, placeNames, reload } = usePatterns(fetchRange);
  // Latch your first lock-in: switching to an older term re-fetches, and the switcher must not
  // vanish for the moment that fetch is in flight. (Adjusting state from a prop during render,
  // React's documented pattern for it.)
  if (firstAt && firstAt.getTime() !== firstSeen?.getTime()) setFirstSeen(firstAt);

  const isCurrent = term.key === current.key;
  const termShown: Range = useMemo(() => ({ start: term.start, end: isCurrent ? new Date(now.getTime() + 1) : term.end }), [term, isCurrent, now]);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const toPaywall = () => router.push('/paywall');
  const share = (kind: 'term' | 'balance') => router.push({ pathname: '/patterns-story', params: { kind, term: term.key } });
  const canSwitch = isMember && terms.length > 1;

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={styles.header}>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color={V2.ink} />
          </Pressable>
          <Text style={styles.title}>Your patterns</Text>
          {canSwitch ? (
            <Pressable
              onPress={() => setSwitcherOpen((o) => !o)}
              style={styles.switcher}
              accessibilityRole="button"
              accessibilityLabel={`Term: ${term.label}. Change term`}
              accessibilityState={{ expanded: switcherOpen }}>
              <Text style={styles.switcherText}>{term.label}</Text>
              <Icon name="down" size={12} color={V2.dim} />
            </Pressable>
          ) : (
            <Text style={styles.switcherStatic}>{isMember ? term.label : ''}</Text>
          )}
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          {canSwitch && switcherOpen ? (
            <View style={styles.menu}>
              {[...terms].reverse().map((t) => {
                const on = t.key === term.key;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => {
                      setTermKey(t.key);
                      setSelectedDay(null);
                      setSwitcherOpen(false);
                    }}
                    style={[styles.menuRow, on && styles.menuRowOn]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}>
                    <Text style={[styles.menuText, on && styles.menuTextOn]}>{t.label}</Text>
                    {on ? <Icon name="check" size={14} color={V2.ember2} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={styles.privateRow}>
            <Icon name="lock" size={12} color={V2.dim} />
            <Text style={styles.privateText}>Only you can see this. Built from your own lock-ins.</Text>
          </View>

          {sessions === null ? (
            <ActivityIndicator color={V2.ember} style={styles.loading} />
          ) : error ? (
            <Pressable onPress={reload} accessibilityRole="button" style={styles.retry}>
              <Text style={styles.retryText}>Couldn’t load your sessions. Tap to try again.</Text>
            </Pressable>
          ) : isMember ? (
            <>
              <TermCard
                sessions={sessions}
                term={term}
                termShown={termShown}
                isCurrent={isCurrent}
                now={now}
                width={width}
                selectedDay={selectedDay}
                onSelectDay={setSelectedDay}
                onShare={() => share('term')}
              />
              <BalanceCard sessions={sessions} term={term} termShown={termShown} onShare={() => share('balance')} />
              <PeakCard sessions={sessions} range={peak} />
              {PLACES_ON ? <PlacesCard sessions={sessions} range={termShown} names={placeNames} /> : null}
            </>
          ) : (
            <>
              <WeekCard sessions={sessions} thisWeek={thisWeek} now={now} termShown={termShown} />
              <LockedTermCard term={term} width={width} onUnlock={toPaywall} />
              <PatternCard icon="clock" title="When you focus best">
                <LockedOverlay title="Find your best hours" cta="With Philoi+" onUnlock={toPaywall}>
                  <PeakGrid grid={SAMPLE_PEAK} best={null} />
                </LockedOverlay>
              </PatternCard>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function gridCell(width: number, cols: number): number {
  const avail = width - SCREEN_PAD * 2 - CARD_PAD * 2 - 18;
  return Math.max(8, Math.min(22, Math.floor(avail / cols) - 3));
}

/** Days from a range start up to (and including) today, capped at the range's end. */
function daysSoFar(start: Date, end: Date, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const stop = end < today ? end : today;
  return Math.max(0, Math.round((stop.getTime() - start.getTime()) / DAY_MS));
}

/** "64% study · 31% training": the two biggest parts, as in mock 1. */
function topTwo(split: Split): string {
  const p = splitPercents(split);
  return (['study', 'training', 'other'] as const)
    .filter((k) => p[k] > 0)
    .sort((a, b) => p[b] - p[a])
    .slice(0, 2)
    .map((k) => `${p[k]}% ${k}`)
    .join(' · ');
}

// ───────────────────────────── FREE (mock 2) ─────────────────────────────

function WeekCard({ sessions, thisWeek, now, termShown }: { sessions: Session[]; thisWeek: Range; now: Date; termShown: Range }) {
  const weekDaily = useMemo(() => dailyMinutes(sessions, thisWeek), [sessions, thisWeek]);
  // Shaded against your term so far, so a short week isn't stretched to look like your best.
  const termDaily = useMemo(() => dailyMinutes(sessions, termShown), [sessions, termShown]);
  const thresholds = useMemo(() => heatThresholds(termDaily.values()), [termDaily]);
  const days = useMemo(() => weekGrid(thisWeek)[0], [thisWeek]);
  const split = useMemo(() => domainSplit(sessions, thisWeek), [sessions, thisWeek]);
  const stats = heatStats(weekDaily);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const study = splitPercents(split).study;

  return (
    <PatternCard icon="calendar" title="This week">
      <LockedInLine days={stats.daysActive} of={daysSoFar(thisWeek.start, thisWeek.end, now)} suffix="days so far" />
      <WeekStrip days={days} daily={weekDaily} thresholds={thresholds} inRange={(d) => d < today} />
      {stats.totalMinutes > 0 ? (
        <StatRow
          items={[
            { value: minutesLabel(stats.totalMinutes), label: 'this week' },
            { value: `${study}%`, label: 'study' },
          ]}
        />
      ) : (
        <EmptyLine>No lock-ins this week yet.</EmptyLine>
      )}
    </PatternCard>
  );
}

function LockedTermCard({ term, width, onUnlock }: { term: Term; width: number; onUnlock: () => void }) {
  const weeks = useMemo(() => weekGrid(term), [term]);
  const sample = useMemo(() => sampleDaily(weeks), [weeks]);
  return (
    <PatternCard icon="calendar" title="Your term at a glance">
      <LockedOverlay
        title="See your whole term"
        line={`Every day since ${MONTH_NAMES[term.start.getMonth()]}, in one grid.`}
        onUnlock={onUnlock}>
        <HeatGrid weeks={weeks} daily={sample} thresholds={SAMPLE_THRESHOLDS} inRange={() => true} cell={gridCell(width, weeks.length)} months />
      </LockedOverlay>
    </PatternCard>
  );
}

// ───────────────────────────── 3a (mock 1) ─────────────────────────────

function TermCard({
  sessions,
  term,
  termShown,
  isCurrent,
  now,
  width,
  selectedDay,
  onSelectDay,
  onShare,
}: {
  sessions: Session[];
  term: Term;
  termShown: Range;
  isCurrent: boolean;
  now: Date;
  width: number;
  selectedDay: string | null;
  onSelectDay: (k: string | null) => void;
  onShare: () => void;
}) {
  const daily = useMemo(() => dailyMinutes(sessions, termShown), [sessions, termShown]);
  const thresholds = useMemo(() => heatThresholds(daily.values()), [daily]);
  const weeks = useMemo(() => weekGrid(term), [term]);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const inTerm = (d: Date) => d >= term.start && d < term.end && d < today;
  const stats = heatStats(daily);

  const selected = selectedDay
    ? sessions.filter((s) => dayKey(s.start) === selectedDay).sort((a, b) => a.start.getTime() - b.start.getTime())
    : [];

  return (
    <PatternCard icon="calendar" title="Your term at a glance">
      <LockedInLine days={stats.daysActive} of={daysSoFar(term.start, term.end, now)} suffix="days" />
      {stats.daysActive === 0 ? <EmptyLine>Nothing locked in this term yet. Your first lock-in starts the picture.</EmptyLine> : null}
      <HeatGrid
        weeks={weeks}
        daily={daily}
        thresholds={thresholds}
        inRange={inTerm}
        cell={gridCell(width, weeks.length)}
        months
        today={isCurrent ? dayKey(now) : null}
        selected={selectedDay}
        onSelect={(d) => onSelectDay(dayKey(d) === selectedDay ? null : dayKey(d))}
      />
      <HeatLegend />
      {selectedDay ? (
        <View style={styles.dayDetail}>
          <Text style={styles.dayTitle}>{new Date(`${selectedDay}T12:00:00`).toDateString()}</Text>
          {selected.length === 0 ? (
            <Text style={styles.dayLine}>Nothing logged that day.</Text>
          ) : (
            selected.map((s, i) => (
              <View key={i} style={styles.dayRow}>
                <View style={[styles.dayDot, { backgroundColor: DOMAIN_COLOR[s.domain] }]} />
                <Text style={styles.dayLine}>
                  {s.start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {minutesLabel(s.minutes)} ·{' '}
                  {s.domain === 'study' ? 'Study' : s.domain === 'training' ? 'Training' : 'Other'}
                </Text>
              </View>
            ))
          )}
        </View>
      ) : null}
      {stats.daysActive > 0 ? (
        <>
          <StatRow
            items={[
              { value: hoursLabel(stats.totalMinutes), label: 'total' },
              { value: String(stats.longestRun), label: 'day run' },
              { value: daysPerWeek(stats.daysActive, termShown).toFixed(1), label: 'days/wk' },
            ]}
          />
          <ShareButton label="Share term card" onPress={onShare} />
        </>
      ) : null}
    </PatternCard>
  );
}

// ───────────────────────────── 3b (mocks 1 + 3) ─────────────────────────────

function BalanceCard({ sessions, term, termShown, onShare }: { sessions: Session[]; term: Term; termShown: Range; onShare: () => void }) {
  const whole = useMemo(() => domainSplit(sessions, termShown), [sessions, termShown]);
  const weekly = useMemo(() => weeklySplits(sessions, { start: term.start, end: termShown.end }), [sessions, term, termShown]);

  return (
    <PatternCard icon="chart" title="Study vs training">
      {whole.total > 0 ? (
        <>
          <Text style={styles.big}>{topTwo(whole)}</Text>
          <WeeklyBars weeks={weekly} />
          <SplitKey />
          <ShareButton label="Share balance card" onPress={onShare} />
        </>
      ) : (
        <EmptyLine>Nothing locked in this term yet.</EmptyLine>
      )}
    </PatternCard>
  );
}

// ───────────────────────────── 3c (mock 3) ─────────────────────────────

function PeakCard({ sessions, range }: { sessions: Session[]; range: Range }) {
  const peak = useMemo(() => peakBand(sessions, range), [sessions, range]);
  const weeks = Math.round((range.end.getTime() - range.start.getTime()) / (7 * DAY_MS));
  const band = peak.bestBand;

  return (
    <PatternCard icon="clock" title="When you focus best">
      {band ? (
        <Text style={styles.headline}>
          You focus best <Text style={styles.headlineStrong}>{BANDS[band.band].label}</Text>
          {bandHeadline(band.band).slice(BANDS[band.band].label.length)}
        </Text>
      ) : (
        <EmptyLine>{peak.sessions < PEAK_MIN_SESSIONS ? 'Lock in a few more times to see this.' : 'Nothing stands out yet.'}</EmptyLine>
      )}
      <PeakGrid grid={peak.grid} best={peak.best} />
      {band ? (
        <Text style={styles.foot}>
          Based on your last {weeks} weeks. {strongestDayLine(band)}
        </Text>
      ) : null}
    </PatternCard>
  );
}

// ───────────────────────────── 3e (mock 9) ─────────────────────────────

function PlacesCard({ sessions, range, names }: { sessions: Session[]; range: Range; names: Map<string, string> }) {
  const [mode, setMode] = useState<'best' | 'most'>('best');
  const best = useMemo(() => rankPlaces(sessions, range, 'best'), [sessions, range]);
  const most = useMemo(() => rankPlaces(sessions, range, 'most'), [sessions, range]);
  // Nothing placed (0316 not applied, location always off, or a new term): the card stays away.
  if (most.length === 0) return null;
  const rows = (mode === 'best' ? best : most).slice(0, 5);
  const name = (id: string) => names.get(id) ?? 'A campus spot';
  const top = best[0];

  return (
    <PatternCard icon="pin" title="Where you lock in best">
      {top ? (
        <Text style={styles.headline}>
          You go deepest at <Text style={styles.headlineStrong}>{name(top.placeId)}</Text>
        </Text>
      ) : (
        <EmptyLine>{`A place shows here after ${PLACE_MIN_SESSIONS} lock-ins there.`}</EmptyLine>
      )}

      <View style={styles.toggle} accessibilityRole="tablist">
        {(['best', 'most'] as const).map((m) => {
          const on = m === mode;
          return (
            <Pressable
              key={m}
              onPress={() => setMode(m)}
              style={[styles.toggleItem, on && styles.toggleItemOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}>
              <Text style={[styles.toggleText, on && styles.toggleTextOn]}>{m === 'best' ? 'Best sessions' : 'Most time'}</Text>
            </Pressable>
          );
        })}
      </View>

      {rows.length === 0 ? (
        <EmptyLine>{`No place has ${PLACE_MIN_SESSIONS} lock-ins yet this term.`}</EmptyLine>
      ) : (
        rows.map((p, i) => (
          <View key={p.placeId} style={styles.placeRow}>
            <Text style={styles.placeName} numberOfLines={1}>
              {name(p.placeId)}
            </Text>
            <Text style={styles.placeMeta}>
              {hoursLabel(p.minutes)} · avg {Math.round(p.avgMinutes)}m{mode === 'best' && i === 0 ? ' · Your longest sessions' : ''}
            </Text>
          </View>
        ))
      )}

      <Text style={styles.foot}>
        “Best” = your longest average session there, with at least {PLACE_MIN_SESSIONS} visits. Only places where you had location on. Only you see
        this.
      </Text>

      <View style={styles.mostBox}>
        <Text style={styles.mostKicker}>Where you are the most</Text>
        <Text style={styles.mostLine}>
          <Text style={styles.mostPct}>{topPlaceShare(most)}%</Text> of your hours: {name(most[0].placeId)}
        </Text>
      </View>
    </PatternCard>
  );
}

// What sits behind a locked card is a fixed, neutral SAMPLE: never the free user's real data (there's
// no true blur here, so real cells would leak the Plus view) and never an empty grid (which would
// read as "your term is empty").

const SAMPLE_THRESHOLDS = [1, 2, 3, 4, 5];

function sampleDaily(weeks: Date[][]): Map<string, number> {
  const out = new Map<string, number>();
  weeks.forEach((days, w) =>
    days.forEach((d, i) => {
      const v = (w * 7 + i * 3 + ((w * i) % 5)) % 6;
      if (v > 0) out.set(dayKey(d), v);
    })
  );
  return out;
}

const SAMPLE_PEAK = [
  [0, 20, 10, 30, 40, 0],
  [0, 10, 0, 20, 60, 10],
  [10, 30, 10, 10, 30, 0],
  [0, 20, 20, 40, 50, 20],
  [0, 10, 0, 10, 20, 0],
  [0, 0, 10, 30, 0, 0],
  [0, 0, 20, 30, 40, 10],
];

function ShareButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.share, pressed && styles.pressed]} accessibilityRole="button">
      <Icon name="share" size={14} color={V2.ink} />
      <Text style={styles.shareText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  title: { flex: 1, color: V2.ink, fontFamily: Fonts.black, fontSize: 18 },
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: V2_RADIUS.pill,
    borderWidth: 1,
    borderColor: V2.line,
  },
  switcherText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 12.5 },
  switcherStatic: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 12.5 },
  menu: {
    alignSelf: 'flex-end',
    minWidth: 150,
    marginTop: 4,
    paddingVertical: 4,
    borderRadius: V2_RADIUS.tile,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
  },
  menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  menuRowOn: { backgroundColor: 'rgba(255,176,90,0.08)' },
  menuText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13.5 },
  menuTextOn: { color: V2.ink },

  scroll: { paddingHorizontal: SCREEN_PAD, paddingBottom: 48 },
  privateRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  privateText: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12 },
  loading: { marginTop: 48 },
  retry: { marginTop: 32, padding: 16, alignItems: 'center' },
  retryText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13 },
  pressed: { opacity: 0.8 },

  big: { color: V2.ink, fontFamily: Fonts.black, fontSize: 20 },
  headline: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 16 },
  headlineStrong: { color: V2.ink, fontFamily: Fonts.black },
  foot: { color: V2.faint, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16 },

  dayDetail: { backgroundColor: V2.bgDeep, borderRadius: V2_RADIUS.tile, padding: 12, gap: 6 },
  dayTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 13 },
  dayRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dayDot: { width: 8, height: 8, borderRadius: 4 },
  dayLine: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12.5 },

  toggle: { flexDirection: 'row', alignSelf: 'flex-start', padding: 3, borderRadius: V2_RADIUS.pill, backgroundColor: V2.bgDeep },
  toggleItem: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: V2_RADIUS.pill },
  toggleItemOn: { backgroundColor: V2.card },
  toggleText: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 12 },
  toggleTextOn: { color: V2.ink },
  placeRow: { gap: 2, paddingVertical: 4 },
  placeName: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  placeMeta: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12 },
  mostBox: { backgroundColor: V2.bgDeep, borderRadius: V2_RADIUS.tile, padding: 12, gap: 2 },
  mostKicker: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 11 },
  mostLine: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13 },
  mostPct: { color: V2.ink, fontFamily: Fonts.black, fontSize: 20 },

  share: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: V2_RADIUS.pill,
    borderWidth: 1,
    borderColor: V2.line,
  },
  shareText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 13.5 },
});
