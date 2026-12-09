import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { fetchPlaceBusyNow, fetchPlaceUsualBusy, type BusyHour, type BusyNow } from '@/lib/api/places-faculty';

import { V2, V2_LABEL } from '../tokens';

// "USUALLY BUSY" (CORE-1 §C, mock 10). Free, for everyone. Under the place sheet's live count: one bar
// per hour of TODAY's weekday, the current hour outlined, plus a "quieter / busier than usual right
// now" line. Both come from 0317's 15-minute snapshots of HOW MANY people were live at the place —
// counts only, no per-person history — and the server hands back a 0–3 level, never a number.
//
// Hidden entirely until the place has 8 weeks of history (place_usual_busy returns nothing until then).

const BAR_H = 44;
const LEVEL_PCT = [0.12, 0.4, 0.7, 1] as const;
const DAY_PLURAL = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

function hourLabel(h: number): string {
  const ap = h < 12 ? 'a' : 'p';
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}${ap}`;
}

function hourWords(h: number): string {
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}${h < 12 || h === 24 ? 'am' : 'pm'}`;
}

/** The longest run of the busiest level ("Peaks around 8pm" / "Busiest 6–9pm"), or null when flat. */
function peakLine(hours: BusyHour[], day: string): string | null {
  const max = Math.max(...hours.map((h) => h.level));
  if (max <= 0) return null;
  const byHour = new Map(hours.map((h) => [h.hour, h.level]));
  let best: [number, number] | null = null;
  for (let h = 0; h < 24; h++) {
    if (byHour.get(h) !== max || byHour.get(h - 1) === max) continue;
    let end = h;
    while (byHour.get(end + 1) === max) end++;
    if (!best || end - h > best[1] - best[0]) best = [h, end];
  }
  if (!best) return null;
  return best[0] === best[1]
    ? `Peaks around ${hourWords(best[0])} on ${day}.`
    : `Busiest ${hourWords(best[0])}–${hourWords(best[1] + 1)} on ${day}.`;
}

const NOW_LINE: Record<BusyNow, string> = {
  quieter: 'Quieter than usual right now',
  usual: 'About as busy as usual right now',
  busier: 'Busier than usual right now',
};

export function UsualBusyStrip({ placeId, tint }: { placeId: string; tint: string }) {
  // Keyed by place so a swap never paints the last venue's bars.
  const [state, setState] = useState<{ id: string; hours: BusyHour[]; now: BusyNow | null } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([fetchPlaceUsualBusy(placeId).catch(() => []), fetchPlaceBusyNow(placeId).catch(() => null)]).then(
      ([hours, now]) => {
        if (alive) setState({ id: placeId, hours, now });
      }
    );
    return () => {
      alive = false;
    };
  }, [placeId]);

  if (!state || state.id !== placeId || state.hours.length === 0) return null;

  const today = new Date();
  const nowHour = today.getHours();
  const day = DAY_PLURAL[today.getDay()];
  const byHour = new Map(state.hours.map((h) => [h.hour, h.level]));
  const first = Math.min(8, ...state.hours.map((h) => h.hour));
  const last = Math.max(22, ...state.hours.map((h) => h.hour));
  const span = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const peak = peakLine(state.hours, day);

  return (
    <View style={styles.wrap} accessible accessibilityLabel={`Usually busy. ${state.now ? NOW_LINE[state.now] + '. ' : ''}${peak ?? ''}`}>
      <Text style={V2_LABEL}>Usually busy</Text>
      {state.now ? <Text style={styles.now}>{NOW_LINE[state.now]}</Text> : null}
      <View style={styles.bars}>
        {span.map((h) => {
          const level = byHour.get(h) ?? 0;
          const isNow = h === nowHour;
          return (
            <View key={h} style={styles.col}>
              <View style={[styles.slot, isNow && { borderColor: tint }]}>
                <View
                  style={[
                    styles.bar,
                    { height: Math.round(BAR_H * LEVEL_PCT[level]), backgroundColor: tint, opacity: isNow ? 1 : 0.55 },
                  ]}
                />
              </View>
              <Text style={[styles.tick, isNow && { color: V2.ink }]}>{(h - first) % 2 === 0 ? hourLabel(h) : ''}</Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.note}>
        {peak ? `${peak} ` : ''}Based on how busy it’s been over the last 8 weeks, never who was here.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 18 },
  now: { color: V2.ink, fontSize: 13.5, fontWeight: '700', marginTop: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, marginTop: 10 },
  col: { flex: 1, alignItems: 'center' },
  slot: {
    alignSelf: 'stretch',
    height: BAR_H + 4,
    justifyContent: 'flex-end',
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: 5,
    padding: 1,
  },
  bar: { borderRadius: 3, minHeight: 3 },
  tick: { color: V2.dim, fontSize: 9.5, marginTop: 4, fontVariant: ['tabular-nums'] },
  note: { color: V2.dim, fontSize: 11.5, lineHeight: 16, marginTop: 8 },
});
