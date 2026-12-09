// KNOW YOUR PATTERNS (PHILOI_PLUS_SPEC §3) — pure maths over YOUR OWN completed sessions.
//
// A session is a check_ins row with duration_seconds, not removed (removed_at is null), filtered to
// your user_id by the caller (check_ins RLS is wider than own-rows). A term is ~120 sessions, so all
// of this runs on the phone; no migration, no server.
//
// DOMAIN, confirmed against prod 2026-12-09: there is no goals.domain. The domain lives on the
// session row itself: check_ins.category ('study' | 'deep_work' | 'fitness', 0182/0186), with
// check_ins.goal_type as the fallback for rows from before category existed. deep_work (projects and
// assignments) counts as study. A session with neither counts as Other.
//
// WHEN: a session is placed at its START (created_at minus duration), local time. A 90-minute
// lock-in logged at 00:30 belongs to the evening it began in.
//
// Pure, no imports: scripts/check-patterns.mts runs this file directly under node.

export type Domain = 'study' | 'training' | 'other';

export type SessionRow = {
  id?: string;
  created_at: string;
  duration_seconds: number | null;
  category: string | null;
  goal_type: string | null;
  /** 0316: the campus place you were at when the session ended (only with location on). */
  place_id?: string | null;
};

export type Session = { start: Date; minutes: number; domain: Domain; placeId?: string | null };

export type Range = { start: Date; end: Date };

const DAY_MS = 86_400_000;

export function domainOf(row: Pick<SessionRow, 'category' | 'goal_type'>): Domain {
  switch (row.category) {
    case 'study':
    case 'deep_work':
      return 'study';
    case 'fitness':
      return 'training';
  }
  switch (row.goal_type) {
    case 'study':
    case 'read':
      return 'study';
    case 'gym':
    case 'run':
      return 'training';
    default:
      return 'other';
  }
}

/** Rows → sessions. Drops rows with no positive duration or an unreadable timestamp. */
export function toSessions(rows: SessionRow[]): Session[] {
  const out: Session[] = [];
  for (const r of rows) {
    const secs = r.duration_seconds ?? 0;
    const end = Date.parse(r.created_at);
    if (!(secs > 0) || Number.isNaN(end)) continue;
    out.push({ start: new Date(end - secs * 1000), minutes: secs / 60, domain: domainOf(r), placeId: r.place_id ?? null });
  }
  return out;
}

/** Local calendar day key, 'YYYY-MM-DD'. */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function inRange(d: Date, range: Range): boolean {
  return d >= range.start && d < range.end;
}

/** Local midnight of the Monday on or before `d`. */
export function mondayOf(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(d: Date): number {
  return (d.getDay() + 6) % 7;
}

// ───────────────────────────── 3a. heatmap ─────────────────────────────

/** Minutes locked in per local day inside the range. Days with nothing are absent. */
export function dailyMinutes(sessions: Session[], range: Range): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sessions) {
    if (!inRange(s.start, range)) continue;
    const k = dayKey(s.start);
    out.set(k, (out.get(k) ?? 0) + s.minutes);
  }
  return out;
}

/**
 * YOUR quintile cut points over your non-zero days, plus your best day: [q20, q40, q60, q80, max].
 * Steps come from your own distribution, so the heatmap rewards consistency, not raw hours: 20
 * minutes every day lights up as brightly as 3 hours every day. [] when there are no active days.
 */
export function heatThresholds(dayMinutes: Iterable<number>): number[] {
  const v = [...dayMinutes].filter((m) => m > 0).sort((a, b) => a - b);
  if (v.length === 0) return [];
  // Nearest-rank quantiles at 20/40/60/80%.
  const q = [0.2, 0.4, 0.6, 0.8].map((x) => v[Math.min(v.length - 1, Math.max(0, Math.ceil(x * v.length) - 1))]);
  return [...q, v[v.length - 1]];
}

/**
 * 0 = nothing that day; 1–5 = your quintile. A day at or below a cut point sits in that step, and a
 * day matching your best is always 5 (so a perfectly even term is all-bright, not all-dim).
 */
export function heatStep(minutes: number, thresholds: number[]): number {
  if (!(minutes > 0)) return 0;
  if (thresholds.length === 0) return 5;
  const max = thresholds[thresholds.length - 1];
  if (minutes >= max) return 5;
  let step = 1;
  for (const t of thresholds.slice(0, -1)) if (minutes > t) step++;
  return Math.min(step, 5);
}

/** One column per week of the range (Monday-start), seven local days each, oldest first. */
export function weekGrid(range: Range): Date[][] {
  const weeks: Date[][] = [];
  for (let m = mondayOf(range.start); m < range.end; m = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => new Date(m.getFullYear(), m.getMonth(), m.getDate() + i)));
  }
  return weeks;
}

export type HeatStats = { daysActive: number; totalMinutes: number; longestRun: number };

/** Days active · total minutes · the longest run of consecutive active days (local calendar). */
export function heatStats(daily: Map<string, number>): HeatStats {
  const days = [...daily.entries()].filter(([, m]) => m > 0).map(([k]) => k).sort();
  let totalMinutes = 0;
  for (const m of daily.values()) if (m > 0) totalMinutes += m;
  let longestRun = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const k of days) {
    const [y, mo, d] = k.split('-').map(Number);
    const cur = new Date(y, mo - 1, d);
    // Math.round absorbs a DST hour between two consecutive local midnights.
    run = prev && Math.round((cur.getTime() - prev.getTime()) / DAY_MS) === 1 ? run + 1 : 1;
    longestRun = Math.max(longestRun, run);
    prev = cur;
  }
  return { daysActive: days.length, totalMinutes, longestRun };
}

// ───────────────────────────── 3b. balance ─────────────────────────────

export type Split = { study: number; training: number; other: number; total: number };

/** Minutes per domain inside the range. */
export function domainSplit(sessions: Session[], range: Range): Split {
  const out: Split = { study: 0, training: 0, other: 0, total: 0 };
  for (const s of sessions) {
    if (!inRange(s.start, range)) continue;
    out[s.domain] += s.minutes;
    out.total += s.minutes;
  }
  return out;
}

/** Whole percentages that always add up to 100 (largest remainder). All zero when there's nothing. */
export function splitPercents(split: Split): { study: number; training: number; other: number } {
  const keys = ['study', 'training', 'other'] as const;
  if (!(split.total > 0)) return { study: 0, training: 0, other: 0 };
  const raw = keys.map((k) => (split[k] / split.total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - floors[i] })).sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i]++;
    left--;
  }
  return { study: floors[0], training: floors[1], other: floors[2] };
}

/** "64% study · 31% training · 5% other" — zero parts left out. '' when there's nothing. */
export function splitLine(split: Split): string {
  const p = splitPercents(split);
  return (['study', 'training', 'other'] as const)
    .filter((k) => p[k] > 0)
    .map((k) => `${p[k]}% ${k}`)
    .join(' · ');
}

/** One split per week of the range (Monday-start), oldest first, for the stacked bars. */
export function weeklySplits(sessions: Session[], range: Range): { weekStart: Date; split: Split }[] {
  return weekGrid(range).map((days) => {
    const weekStart = days[0];
    const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
    return { weekStart, split: domainSplit(sessions, { start: weekStart, end: weekEnd }) };
  });
}

// ───────────────────────────── 3c. peak hours ─────────────────────────────

export type Band = 'early-morning' | 'morning' | 'midday' | 'afternoon' | 'evening' | 'late-night';

/** The six bands of mock 3 (PLUS_UTILITY_MOCKS #3). `short` + `hours` head the grid columns. */
export const BANDS: { key: Band; label: string; short: string; hours: string; range: string; noun: string }[] = [
  { key: 'early-morning', label: 'early mornings', short: 'Early', hours: '6–9a', range: '6–9am', noun: 'early start' },
  { key: 'morning', label: 'mornings', short: 'Morning', hours: '9–12', range: '9am–12pm', noun: 'morning' },
  { key: 'midday', label: 'middays', short: 'Midday', hours: '12–3', range: '12–3pm', noun: 'midday' },
  { key: 'afternoon', label: 'afternoons', short: 'Afternoon', hours: '3–6', range: '3–6pm', noun: 'afternoon' },
  { key: 'evening', label: 'evenings', short: 'Evening', hours: '6–10p', range: '6–10pm', noun: 'night' },
  { key: 'late-night', label: 'late nights', short: 'Late', hours: '10p+', range: '10pm–6am', noun: 'late night' },
];

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Hour of day (0–23) → band index into BANDS. */
export function bandOfHour(hour: number): number {
  if (hour >= 6 && hour < 9) return 0;
  if (hour >= 9 && hour < 12) return 1;
  if (hour >= 12 && hour < 15) return 2;
  if (hour >= 15 && hour < 18) return 3;
  if (hour >= 18 && hour < 22) return 4;
  return 5;
}

/** Fewer sessions than this and there's no headline: "Lock in a few more times to see this". */
export const PEAK_MIN_SESSIONS = 5;

export type Peak = {
  /** [weekday 0–6][band 0–5] = minutes. */
  grid: number[][];
  sessions: number;
  /** The weekday × band with the most minutes; null below PEAK_MIN_SESSIONS. Ties → earliest. */
  best: { weekday: number; band: number } | null;
  /** Mock 3's headline: the band with the most minutes across the week, and its strongest weekday. */
  bestBand: { band: number; weekday: number } | null;
};

/**
 * Where your minutes fall in the week. A late-night session that starts after midnight still counts
 * for the weekday it STARTED on: "Tuesday late nights" means Tuesday's calendar date.
 */
export function peakBand(sessions: Session[], range: Range): Peak {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: BANDS.length }, () => 0));
  let n = 0;
  for (const s of sessions) {
    if (!inRange(s.start, range)) continue;
    grid[weekdayIndex(s.start)][bandOfHour(s.start.getHours())] += s.minutes;
    n++;
  }
  let best: Peak['best'] = null;
  let bestBand: Peak['bestBand'] = null;
  if (n >= PEAK_MIN_SESSIONS) {
    let topBand = 0;
    for (let b = 0; b < BANDS.length; b++) {
      const total = grid.reduce((sum, row) => sum + row[b], 0);
      if (total > topBand) {
        topBand = total;
        let day = 0;
        for (let w = 1; w < 7; w++) if (grid[w][b] > grid[day][b]) day = w;
        bestBand = { band: b, weekday: day };
      }
    }
    let top = 0;
    grid.forEach((row, w) =>
      row.forEach((m, b) => {
        if (m > top) {
          top = m;
          best = { weekday: w, band: b };
        }
      })
    );
  }
  return { grid, sessions: n, best, bestBand };
}

/** "Tuesday evenings". */
export function peakLabel(best: { weekday: number; band: number }): string {
  return `${WEEKDAYS[best.weekday]} ${BANDS[best.band].label}`;
}

/** The peak window: at least the last 4 weeks, or the whole current term if that's longer. */
export function peakRange(termStart: Date, now: Date): Range {
  const fourWeeks = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 27);
  return { start: termStart < fourWeeks ? termStart : fourWeeks, end: new Date(now.getTime() + 1) };
}

/** "You focus best evenings, 6–10pm" — the band part of mock 3's headline. */
export function bandHeadline(band: number): string {
  return `${BANDS[band].label}, ${BANDS[band].range}`;
}

/** "Tuesdays are your strongest night." */
export function strongestDayLine(bestBand: { band: number; weekday: number }): string {
  return `${WEEKDAYS[bestBand.weekday]}s are your strongest ${BANDS[bestBand.band].noun}.`;
}

// ───────────────────────────── 3e. where you lock in best ─────────────────────────────

/** A place needs this many sessions before it can rank as "best" (spec §3e). */
export const PLACE_MIN_SESSIONS = 3;

export type PlaceStat = { placeId: string; sessions: number; minutes: number; avgMinutes: number };

/**
 * Your campus places from sessions that carry a place_id (no place = left out, never "Unknown").
 *   best: by AVERAGE session length, places with at least PLACE_MIN_SESSIONS only — where you go deepest.
 *   most: by total minutes, every place — where you spend your time.
 */
export function rankPlaces(sessions: Session[], range: Range, mode: 'best' | 'most'): PlaceStat[] {
  const by = new Map<string, PlaceStat>();
  for (const s of sessions) {
    if (!s.placeId || !inRange(s.start, range)) continue;
    const p = by.get(s.placeId) ?? { placeId: s.placeId, sessions: 0, minutes: 0, avgMinutes: 0 };
    p.sessions++;
    p.minutes += s.minutes;
    by.set(s.placeId, p);
  }
  const all = [...by.values()].map((p) => ({ ...p, avgMinutes: p.minutes / p.sessions }));
  if (mode === 'best') {
    return all.filter((p) => p.sessions >= PLACE_MIN_SESSIONS).sort((a, b) => b.avgMinutes - a.avgMinutes || b.minutes - a.minutes);
  }
  return all.sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions);
}

/** The top place's whole-percent share of all PLACED minutes ("41% of your hours: Library"). */
export function topPlaceShare(ranked: PlaceStat[]): number {
  const total = ranked.reduce((sum, p) => sum + p.minutes, 0);
  return total > 0 && ranked.length > 0 ? Math.round((ranked[0].minutes / total) * 100) : 0;
}

/** Active days per week elapsed, one decimal ("4.1 days/wk"). */
export function daysPerWeek(daysActive: number, range: Range): number {
  const weeks = Math.max(1, (range.end.getTime() - range.start.getTime()) / (7 * DAY_MS));
  return Math.round((daysActive / weeks) * 10) / 10;
}
