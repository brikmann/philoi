import { LinearGradient } from '@/components/ui/linear-gradient';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { V2, V2_CATEGORY, V2_RADIUS } from '@/components/identity-v2/tokens';
import { Icon, type IconName } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { formatSessionDuration } from '@/lib/format';
import { BANDS, dayKey, heatStep, type Split } from '@/lib/patterns';

// The pieces of /patterns (PHILOI_PLUS_SPEC §3). Observational, never judgy: no red anywhere, an
// empty day is just the empty colour, and nothing says "you slacked".

/** The ember ramp, empty → your best (spec §3a: #2A1E45 → #FFD166). Index = heatStep(). */
export const HEAT = ['#2A1E45', '#4A2645', '#7E3438', '#C4502E', '#F2903A', '#FFD166'] as const;

export const DOMAIN_COLOR = { study: V2_CATEGORY.study, training: V2.ember, other: V2.faint } as const;

const DAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function minutesLabel(minutes: number): string {
  return formatSessionDuration(minutes * 60);
}

// ───────────────────────────── shells ─────────────────────────────

export function PatternCard({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Icon name={icon} size={16} color={V2.ember2} />
        <Text style={styles.cardTitle} accessibilityRole="header">
          {title}
        </Text>
      </View>
      {children}
    </View>
  );
}

/**
 * The Plus-locked state: what's behind stays faintly visible under a soft scrim, with one calm
 * line and one button. Never red, never guilt.
 */
export function LockedOverlay({
  title,
  line,
  cta = 'Philoi+',
  onUnlock,
  children,
}: {
  title: string;
  line?: string;
  cta?: string;
  onUnlock: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.locked}>
      <View style={styles.lockedBehind} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {children}
      </View>
      <LinearGradient colors={['rgba(14,10,28,0.35)', 'rgba(14,10,28,0.92)']} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <View style={styles.lockedFront}>
        <Icon name="lock" size={16} color={V2.ink} />
        <Text style={styles.lockedTitle}>{title}</Text>
        {line ? <Text style={styles.lockedLine}>{line}</Text> : null}
        <Pressable style={({ pressed }) => [styles.unlock, pressed && styles.pressed]} onPress={onUnlock} accessibilityRole="button">
          <Text style={styles.unlockText}>{cta}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A row of big-number stats under a card ("71h total · 9 day run · 4.1 days/wk"). */
export function StatRow({ items }: { items: { value: string; label: string }[] }) {
  return (
    <View style={styles.triplet}>
      {items.map((it) => (
        <Triple key={it.label} value={it.value} label={it.label} />
      ))}
    </View>
  );
}

/** "Locked in 58 of 100 days": the big line on top of the term and week cards. */
export function LockedInLine({ days, of, suffix }: { days: number; of: number; suffix: string }) {
  return (
    <Text style={styles.lockedIn}>
      Locked in <Text style={styles.lockedInStrong}>{`${days} of ${of}`}</Text> {suffix}
    </Text>
  );
}

/** Whole hours once past an hour ("71h"), else minutes ("40m"). */
export function hoursLabel(minutes: number): string {
  return minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${Math.round(minutes)}m`;
}

function Triple({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.tripleCell}>
      <Text style={styles.tripleValue}>{value}</Text>
      <Text style={styles.tripleLabel}>{label}</Text>
    </View>
  );
}

export function EmptyLine({ children }: { children: string }) {
  return <Text style={styles.empty}>{children}</Text>;
}

// ───────────────────────────── 3a. heatmap ─────────────────────────────

type HeatProps = {
  /** Columns of 7 local days (lib/patterns weekGrid). */
  weeks: Date[][];
  daily: Map<string, number>;
  thresholds: number[];
  /** Days outside this range draw as blanks (the strip's days before term start, future days). */
  inRange: (d: Date) => boolean;
  selected?: string | null;
  onSelect?: (day: Date) => void;
  cell?: number;
  /** Today's day key: drawn with a white ring (mock 1). */
  today?: string | null;
  /** Month labels over the columns where a month starts (mock 1). */
  months?: boolean;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The month a column starts, when it's the first column or holds the 1st of a month. */
function columnMonth(days: Date[], first: boolean): string | null {
  const firstOfMonth = days.find((d) => d.getDate() === 1);
  if (firstOfMonth) return MONTHS[firstOfMonth.getMonth()];
  return first && days[0].getDate() <= 21 ? MONTHS[days[0].getMonth()] : null;
}

export function HeatGrid({ weeks, daily, thresholds, inRange, selected, onSelect, cell = 14, today, months }: HeatProps) {
  const gap = Math.max(2, Math.round(cell / 5));
  return (
    <View style={styles.heatRow}>
      <View style={{ gap, paddingTop: months ? MONTH_ROW : 0 }}>
        {DAY_INITIALS.map((d, i) => (
          <Text key={i} style={[styles.heatDay, { height: cell, lineHeight: cell }]}>
            {i % 2 === 0 ? d : ''}
          </Text>
        ))}
      </View>
      <View style={[styles.heatCols, { gap }]}>
        {weeks.map((days, c) => (
          <View key={dayKey(days[0])} style={{ gap }}>
            {months ? (
              <View style={{ height: MONTH_ROW - gap, width: cell }}>
                <Text style={styles.month} numberOfLines={1}>
                  {columnMonth(days, c === 0) ?? ''}
                </Text>
              </View>
            ) : null}
            {days.map((d) => {
              const k = dayKey(d);
              const live = inRange(d);
              const mins = daily.get(k) ?? 0;
              const step = live ? heatStep(mins, thresholds) : 0;
              const sel = selected === k;
              const isToday = today === k;
              return (
                <Pressable
                  key={k}
                  disabled={!live || !onSelect}
                  onPress={() => onSelect?.(d)}
                  hitSlop={2}
                  accessibilityRole={onSelect && live ? 'button' : undefined}
                  accessibilityLabel={live ? `${d.toDateString()}: ${mins > 0 ? minutesLabel(mins) : 'nothing logged'}` : undefined}
                  style={[
                    { width: cell, height: cell, borderRadius: Math.max(2, cell / 4), backgroundColor: live ? HEAT[step] : 'transparent' },
                    isToday && styles.heatToday,
                    sel && styles.heatSel,
                  ]}
                />
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

/** This week only: seven wide cells with their day initials, for the free card. */
export function WeekStrip({ days, daily, thresholds, inRange }: Omit<HeatProps, 'weeks' | 'cell'> & { days: Date[] }) {
  return (
    <View style={styles.strip}>
      {days.map((d, i) => {
        const k = dayKey(d);
        const live = inRange(d);
        const mins = daily.get(k) ?? 0;
        return (
          <View key={k} style={styles.stripCell}>
            <View
              style={[styles.stripSwatch, { backgroundColor: live ? HEAT[heatStep(mins, thresholds)] : 'transparent', borderColor: live ? 'transparent' : V2.line }]}
              accessibilityLabel={`${d.toDateString()}: ${mins > 0 ? minutesLabel(mins) : 'nothing logged'}`}
            />
            <Text style={styles.stripDay}>{DAY_INITIALS[i]}</Text>
          </View>
        );
      })}
    </View>
  );
}

export function HeatLegend() {
  return (
    <View style={styles.legend}>
      <Text style={styles.legendText}>Less</Text>
      {HEAT.map((c) => (
        <View key={c} style={[styles.legendSwatch, { backgroundColor: c }]} />
      ))}
      <Text style={styles.legendText}>Your best</Text>
    </View>
  );
}

// ───────────────────────────── 3b. balance ─────────────────────────────

export function SplitBar({ split, height = 10 }: { split: Split; height?: number }) {
  if (!(split.total > 0)) return <View style={[styles.splitTrack, { height }]} />;
  return (
    <View style={[styles.splitTrack, { height }]}>
      {(['study', 'training', 'other'] as const).map((k) =>
        split[k] > 0 ? <View key={k} style={{ flex: split[k], backgroundColor: DOMAIN_COLOR[k] }} /> : null
      )}
    </View>
  );
}

export function SplitKey() {
  return (
    <View style={styles.splitKey}>
      {(['study', 'training', 'other'] as const).map((k) => (
        <View key={k} style={styles.splitKeyItem}>
          <View style={[styles.splitDot, { backgroundColor: DOMAIN_COLOR[k] }]} />
          <Text style={styles.legendText}>{k === 'study' ? 'Study' : k === 'training' ? 'Training' : 'Other'}</Text>
        </View>
      ))}
    </View>
  );
}

/** One stacked column per week; height = that week's minutes against your biggest week. */
export function WeeklyBars({ weeks, height = 84 }: { weeks: { weekStart: Date; split: Split }[]; height?: number }) {
  const max = Math.max(1, ...weeks.map((w) => w.split.total));
  return (
    <View style={[styles.bars, { height }]}>
      {weeks.map((w) => {
        const h = (w.split.total / max) * height;
        return (
          <View key={w.weekStart.getTime()} style={styles.barCol} accessibilityLabel={`Week of ${w.weekStart.toDateString()}: ${minutesLabel(w.split.total)}`}>
            <View style={[styles.barStack, { height: Math.max(h, w.split.total > 0 ? 3 : 0) }]}>
              {(['other', 'training', 'study'] as const).map((k) =>
                w.split[k] > 0 ? <View key={k} style={{ flex: w.split[k], backgroundColor: DOMAIN_COLOR[k] }} /> : null
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

// ───────────────────────────── 3c. peak hours ─────────────────────────────

/** Weekday rows × the six bands, shaded against your own busiest slot. */
export function PeakGrid({ grid, best }: { grid: number[][]; best: { weekday: number; band: number } | null }) {
  const max = Math.max(1, ...grid.flat());
  return (
    <View style={styles.peak}>
      <View style={styles.peakRow}>
        <View style={styles.peakDayCol} />
        {BANDS.map((b) => (
          <View key={b.key} style={styles.peakBandCol}>
            <Text style={styles.peakBandName} numberOfLines={1}>
              {b.short}
            </Text>
            <Text style={styles.peakBand} numberOfLines={1}>
              {b.hours}
            </Text>
          </View>
        ))}
      </View>
      {grid.map((row, w) => (
        <View key={w} style={styles.peakRow}>
          <Text style={[styles.heatDay, styles.peakDayCol]}>{DAY_INITIALS[w]}</Text>
          {row.map((m, b) => {
            const step = m > 0 ? Math.min(5, 1 + Math.floor((m / max) * 4.999)) : 0;
            const isBest = best?.weekday === w && best?.band === b;
            return <View key={b} style={[styles.peakCell, { backgroundColor: HEAT[step] }, isBest && styles.heatSel]} />;
          })}
        </View>
      ))}
    </View>
  );
}

const MONTH_ROW = 16;

const styles = StyleSheet.create({
  card: {
    marginTop: 14,
    padding: 16,
    borderRadius: V2_RADIUS.card,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    gap: 12,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { color: V2.ink, fontFamily: Fonts.black, fontSize: 16 },
  pressed: { opacity: 0.8 },

  locked: { borderRadius: V2_RADIUS.tile, overflow: 'hidden', minHeight: 132 },
  lockedBehind: { opacity: 0.45 },
  lockedFront: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: 14, gap: 6 },
  lockedTitle: { color: V2.ink, fontFamily: Fonts.black, fontSize: 15, textAlign: 'center' },
  lockedLine: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13, textAlign: 'center', paddingHorizontal: 12, marginBottom: 4 },
  unlock: { backgroundColor: V2.ember2, borderRadius: V2_RADIUS.pill, paddingHorizontal: 16, paddingVertical: 8 },
  unlockText: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 13 },

  triplet: { flexDirection: 'row', justifyContent: 'space-between' },
  tripleCell: { flex: 1, alignItems: 'center' },
  tripleValue: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18, fontVariant: ['tabular-nums'] },
  tripleLabel: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 11, marginTop: 1 },
  empty: { color: V2.dim, fontFamily: Fonts.body, fontSize: 13, lineHeight: 19 },

  heatRow: { flexDirection: 'row', gap: 6 },
  heatCols: { flexDirection: 'row', flexWrap: 'nowrap' },
  heatDay: { color: V2.faint, fontFamily: Fonts.bodySemiBold, fontSize: 9, width: 10, textAlign: 'center' },
  heatSel: { borderWidth: 1.5, borderColor: V2.ink },
  heatToday: { borderWidth: 1.5, borderColor: '#FFFFFF' },
  month: { position: 'absolute', left: 0, width: 40, color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 10 },
  lockedIn: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 15 },
  lockedInStrong: { color: V2.ink, fontFamily: Fonts.black, fontSize: 22 },

  strip: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  stripCell: { flex: 1, alignItems: 'center', gap: 4 },
  stripSwatch: { alignSelf: 'stretch', height: 28, borderRadius: 7, borderWidth: 1 },
  stripDay: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 11 },

  legend: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end' },
  legendSwatch: { width: 10, height: 10, borderRadius: 3 },
  legendText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 10.5, marginHorizontal: 2 },

  splitTrack: { flexDirection: 'row', borderRadius: 6, overflow: 'hidden', backgroundColor: '#2A1E45' },
  splitKey: { flexDirection: 'row', gap: 12 },
  splitKeyItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  splitDot: { width: 8, height: 8, borderRadius: 4 },

  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  barCol: { flex: 1, justifyContent: 'flex-end' },
  barStack: { borderRadius: 3, overflow: 'hidden' },

  peak: { gap: 4 },
  peakRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  peakDayCol: { width: 14 },
  peakBandCol: { flex: 1, alignItems: 'center' },
  peakBandName: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 8.5 },
  peakBand: { color: V2.faint, fontFamily: Fonts.bodySemiBold, fontSize: 8, textAlign: 'center' },
  peakCell: { flex: 1, height: 16, borderRadius: 4 },
});
