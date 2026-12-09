#!/usr/bin/env node
/**
 * Patterns guard (PHILOI_PLUS_SPEC §3): the maths behind /patterns, with a fixed clock.
 * Run: npm run check:patterns (part of `npm run typecheck`).
 */
import {
  bandHeadline,
  bandOfHour,
  daysPerWeek,
  dailyMinutes,
  domainOf,
  domainSplit,
  heatStats,
  heatStep,
  heatThresholds,
  peakBand,
  peakLabel,
  peakRange,
  PEAK_MIN_SESSIONS,
  rankPlaces,
  strongestDayLine,
  topPlaceShare,
  splitLine,
  splitPercents,
  toSessions,
  weekGrid,
  weeklySplits,
  type Session,
} from '../src/lib/patterns/index.ts';

let failures = 0;
let passes = 0;
function eq(name: string, got: unknown, want: unknown) {
  const s = (v: unknown) => JSON.stringify(v instanceof Map ? [...v.entries()] : v);
  if (s(got) === s(want)) passes++;
  else {
    failures++;
    console.error(`✗ ${name}: got ${s(got)}, want ${s(want)}`);
  }
}

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
const sess = (start: Date, minutes: number, domain: Session['domain'] = 'study'): Session => ({ start, minutes, domain });
const FALL: { start: Date; end: Date } = { start: new Date(2026, 8, 1), end: new Date(2027, 0, 1) };

// ── domainOf: category first, goal_type fallback ──
eq('study category', domainOf({ category: 'study', goal_type: 'study' }), 'study');
eq('deep work is study', domainOf({ category: 'deep_work', goal_type: 'custom' }), 'study');
eq('fitness is training', domainOf({ category: 'fitness', goal_type: 'gym' }), 'training');
eq('legacy gym row', domainOf({ category: null, goal_type: 'gym' }), 'training');
eq('legacy read row', domainOf({ category: null, goal_type: 'read' }), 'study');
eq('legacy custom row is other', domainOf({ category: null, goal_type: 'custom' }), 'other');
eq('nothing is other', domainOf({ category: null, goal_type: null }), 'other');

// ── toSessions: placed at START, drops bad rows ──
const rows = toSessions([
  { created_at: new Date(2026, 9, 6, 0, 30).toISOString(), duration_seconds: 5400, category: 'study', goal_type: 'study' },
  { created_at: new Date(2026, 9, 6, 9).toISOString(), duration_seconds: null, category: 'study', goal_type: 'study' },
  { created_at: new Date(2026, 9, 6, 9).toISOString(), duration_seconds: 0, category: 'study', goal_type: 'study' },
  { created_at: 'garbage', duration_seconds: 600, category: 'study', goal_type: 'study' },
]);
eq('only the real session survives', rows.length, 1);
eq('placed at its start (the evening before)', rows[0].start.getDate(), 5);
eq('minutes', rows[0].minutes, 90);

// ── dailyMinutes ──
const daily = dailyMinutes(
  [sess(at(2026, 10, 5, 9), 30), sess(at(2026, 10, 5, 20), 45), sess(at(2026, 10, 7), 60), sess(at(2026, 8, 31, 23), 999)],
  FALL
);
eq('sums per local day, excludes out-of-range', daily, new Map([['2026-10-05', 75], ['2026-10-07', 60]]));

// ── heatThresholds / heatStep: personal quintiles ──
eq('no active days → no thresholds', heatThresholds([0, 0]), []);
eq('quintiles of 1..10 + best day', heatThresholds([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 0]), [2, 4, 6, 8, 10]);
const th = heatThresholds([10, 20, 30, 40, 50]);
eq('quintiles of five days', th, [10, 20, 30, 40, 50]);
eq('empty day is step 0', heatStep(0, th), 0);
eq('lowest day is step 1', heatStep(10, th), 1);
eq('middle day is step 3', heatStep(30, th), 3);
eq('top day is step 5', heatStep(50, th), 5);
eq('beyond your own max is still 5', heatStep(500, th), 5);
// Consistency, not raw hours: someone who does 20 min every day gets the same top colour as
// someone who does 3 h every day.
eq('an even term is all-bright', heatStep(20, heatThresholds([20, 20, 20, 20])), 5);
eq('20 min daily is as bright as 3 h daily', heatStep(20, heatThresholds([20, 20, 20])), heatStep(180, heatThresholds([180, 180, 180])));
eq('a single active day is your best', heatStep(15, heatThresholds([15])), 5);
eq('typical days below one big day stay low', heatStep(20, heatThresholds([20, 20, 20, 20, 300])), 1);
eq('second-best of 1..10', heatStep(9, heatThresholds([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), 5 - 0 /* > q80 (8) */);
eq('steps cover 1..5 across 1..10', [1, 3, 5, 7, 10].map((m) => heatStep(m, heatThresholds([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))), [1, 2, 3, 4, 5]);

// ── weekGrid ──
const grid = weekGrid(FALL);
eq('fall starts on the Monday before 1 Sep', grid[0][0].getDate(), 31);
eq('7 days per column', grid.every((w) => w.length === 7), true);
eq('last column holds 31 Dec', grid[grid.length - 1].some((d) => d.getMonth() === 11 && d.getDate() === 31), true);
eq('fall has 18 week columns', grid.length, 18);

// ── heatStats ──
eq(
  'days active / total / longest run',
  heatStats(new Map([['2026-10-30', 10], ['2026-10-31', 20], ['2026-11-01', 30], ['2026-11-02', 5], ['2026-11-05', 15], ['2026-11-06', 0]])),
  { daysActive: 5, totalMinutes: 80, longestRun: 4 }
);
// The DST change on 1 Nov 2026 sits inside that run; it must not break it.
eq('empty', heatStats(new Map()), { daysActive: 0, totalMinutes: 0, longestRun: 0 });

// ── domainSplit / percents ──
const split = domainSplit([sess(at(2026, 10, 5), 64), sess(at(2026, 10, 6), 31, 'training'), sess(at(2026, 10, 7), 5, 'other')], FALL);
eq('split', split, { study: 64, training: 31, other: 5, total: 100 });
eq('line', splitLine(split), '64% study · 31% training · 5% other');
eq('thirds still add to 100', splitPercents({ study: 1, training: 1, other: 1, total: 3 }), { study: 34, training: 33, other: 33 });
eq('zero parts left out of the line', splitLine({ study: 50, training: 0, other: 0, total: 50 }), '100% study');
eq('nothing is an empty line', splitLine({ study: 0, training: 0, other: 0, total: 0 }), '');
const weekly = weeklySplits([sess(at(2026, 9, 2), 30), sess(at(2026, 9, 9), 20, 'training')], FALL);
eq('weekly: one entry per column', weekly.length, 18);
eq('weekly: first week', weekly[0].split.study, 30);
eq('weekly: second week', weekly[1].split.training, 20);

// ── peak hours ──
eq('6 am is early', bandOfHour(6), 0);
eq('5 am is late', bandOfHour(5), 5);
eq('9 am is morning', bandOfHour(9), 1);
eq('3 pm is afternoon', bandOfHour(15), 3);
eq('6 pm is evening', bandOfHour(18), 4);
eq('9 pm is still evening', bandOfHour(21), 4);
eq('10 pm is late', bandOfHour(22), 5);
const few = peakBand([sess(at(2026, 10, 6, 18), 60), sess(at(2026, 10, 13, 18), 60)], FALL);
eq('under the minimum → no headline', few.best, null);
eq('minimum is 5', PEAK_MIN_SESSIONS, 5);
// 6 Oct 2026 is a Tuesday.
const many = peakBand(
  [
    sess(at(2026, 10, 6, 18), 60),
    sess(at(2026, 10, 13, 19), 60),
    sess(at(2026, 10, 20, 20), 30),
    sess(at(2026, 10, 7, 9), 100),
    sess(at(2026, 10, 8, 23), 20),
  ],
  FALL
);
eq('Tuesday evenings win on minutes', many.best, { weekday: 1, band: 4 });
eq('headline', many.best ? peakLabel(many.best) : '', 'Tuesday evenings');
eq('best band overall is evening, strongest on Tuesday', many.bestBand, { band: 4, weekday: 1 });
eq('band headline', bandHeadline(4), 'evenings, 6–10pm');
eq('strongest day line', many.bestBand ? strongestDayLine(many.bestBand) : '', 'Tuesdays are your strongest night.');
eq('no band below the minimum', few.bestBand, null);
eq('grid shape', [many.grid.length, many.grid[0].length], [7, 6]);
const pr = peakRange(new Date(2026, 8, 1), at(2026, 9, 10));
eq('early in term the peak window is still 4 weeks', pr.start.getMonth() === 7 && pr.start.getDate() === 14, true);
eq('late in term the window is the term', peakRange(new Date(2026, 8, 1), at(2026, 11, 20)).start.getTime(), new Date(2026, 8, 1).getTime());

// ── 3e: places ──
const lib = 'lib', gym = 'gym', turret = 'turret';
const placed = [
  ...[60, 50, 40].map((m, i) => ({ ...sess(at(2026, 10, 5 + i), m), placeId: lib })),
  ...[70, 70, 70].map((m, i) => ({ ...sess(at(2026, 10, 12 + i), m, 'training'), placeId: gym })),
  ...[220, 10].map((m, i) => ({ ...sess(at(2026, 10, 20 + i), m), placeId: turret })),
  sess(at(2026, 10, 25), 500), // no place: left out entirely
];
eq('best = deepest average, min 3 visits', rankPlaces(placed, FALL, 'best').map((p) => p.placeId), [gym, lib]);
eq('most = total time, any visits', rankPlaces(placed, FALL, 'most').map((p) => p.placeId), [turret, gym, lib]);
eq('top share of placed minutes (230 of 590)', topPlaceShare(rankPlaces(placed, FALL, 'most')), 39);
eq('no places', rankPlaces([sess(at(2026, 10, 5), 30)], FALL, 'most'), []);
eq('days per week', daysPerWeek(58, { start: new Date(2026, 8, 1), end: new Date(2026, 11, 9) }), 4.1);

if (failures > 0) {
  console.error(`check-patterns: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`check-patterns: ${passes} checks passed`);
