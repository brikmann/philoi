import { EMPTY_CAMPUS_PULSE, type BusyLevel, type CampusPulse, type PlaceLiveliness } from '@/lib/api/live26';

// THE LIVELINESS LAYER'S COPY + FLOORS (spec 27 §2). One place for every rule about what a number
// may be painted, so the pin, the sheet, the header chip and the Log's pulse card can't drift.
//
// Floors, client-side, as a second line behind the server's (the server's are the real gate; these
// only make a server bug fail closed):
//   · live presence at a spot: a number only at 8+ (place_live_counts' floor, 0308/0331);
//   · check-ins today: only at 5+ (place_liveliness' floor);
//   · campus pulse totals: only at 25+ (get_campus_pulse's floor), else "Campus waking up".

export const LIVE_FLOOR = 8;
export const CHECKINS_FLOOR = 5;
export const PULSE_FLOOR = 25;

/** The pin / sheet green: the same "live" green the Room glyph uses (27 §1). */
export const LIVE_GREEN = '#35d07f';

/** A live count as it may be painted: null under the 8-person floor. */
export function liveCountShown(n: number | string | null | undefined): number | null {
  if (n == null) return null;
  const v = typeof n === 'number' ? n : Number(n);
  return Number.isFinite(v) && v >= LIVE_FLOOR ? v : null;
}

export const BUSY_WORD: Record<BusyLevel, string> = { 0: 'Quiet', 1: 'A few', 2: 'Busy', 3: 'Packed' };

/** The level a row carries, clamped to 0–3 (a stray value from the wire never paints a 4th state). */
export function busyOf(l: PlaceLiveliness | null | undefined): BusyLevel {
  const v = Number(l?.busy_level ?? 0);
  return (v >= 3 ? 3 : v >= 2 ? 2 : v >= 1 ? 1 : 0) as BusyLevel;
}

/** The sheet's first line: "A few people here now". Never a number. */
export function busyLine(level: BusyLevel): string {
  switch (level) {
    case 3:
      return 'Packed right now';
    case 2:
      return 'Busy right now';
    case 1:
      return 'A few people here now';
    default:
      return 'Quiet right now';
  }
}

/** "Active 5 min ago" from the server's coarse bucket ('5m' | '15m' | '60m'); null for anything else. */
export function lastActiveLine(bucket: string | null | undefined): string | null {
  switch (bucket) {
    case '5m':
      return 'Active 5 min ago';
    case '15m':
      return 'Active 15 min ago';
    case '60m':
      return 'Active within the hour';
    default:
      return null;
  }
}

/** "23 check-ins today", only at the 5+ floor. */
export function checkinsLine(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n < CHECKINS_FLOOR) return null;
  return `${Math.round(n).toLocaleString()} check-ins today`;
}

/** "Usually busiest 2–4 pm". */
export function usualPeakLine(peak: string | null | undefined): string | null {
  const p = peak?.trim();
  return p ? `Usually busiest ${p}` : null;
}

/**
 * Whether the server served a pulse at all. fetchCampusPulse hands back the EMPTY_CAMPUS_PULSE
 * constant itself when the RPC is missing (live26's rpc() returns `empty` by reference), so identity
 * tells "no server" (render nothing, the map and Log look as they did) from "under the floor"
 * (render "Campus waking up").
 */
export function pulseServed(p: CampusPulse | null | undefined): p is CampusPulse {
  return p != null && p !== EMPTY_CAMPUS_PULSE;
}

const pulseNum = (n: number | null | undefined) => (n != null && Number.isFinite(n) && n >= PULSE_FLOOR ? Math.round(n) : null);

/** The pulse's totals that clear the 25 floor (each null under it), or null when neither does. */
export function pulseParts(p: CampusPulse): { active: number | null; locked: number | null } | null {
  const active = pulseNum(p.active_people_24h);
  const locked = pulseNum(p.locked_in_now);
  if (active == null && locked == null) return null;
  return { active, locked };
}

/**
 * "214 active · 61 locked in" (the map chip), "214 people active · 61 locked in" (the Log card,
 * `people`), or "Campus waking up" under the floor.
 */
export function pulseLine(p: CampusPulse, people = false): string {
  const parts = pulseParts(p);
  if (!parts) return 'Campus waking up';
  return [
    parts.active != null ? `${parts.active.toLocaleString()} ${people ? 'people ' : ''}active` : null,
    parts.locked != null ? `${parts.locked.toLocaleString()} locked in` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Pulse topics worth a chip: a tag and a distinct-poster count at the server's 3+ minimum. */
export function pulseTopics(p: CampusPulse, max = 6): { tag: string; people: number }[] {
  return (p.topics ?? [])
    .filter((t) => t && typeof t.tag === 'string' && t.tag.trim() !== '' && Number(t.people) >= 3)
    .slice(0, max)
    .map((t) => ({ tag: t.tag.trim().replace(/^#?/, '#'), people: Math.round(Number(t.people)) }));
}

/** Halo radius, in screen points, per busy level (0 = no halo). */
export const HALO_PT: Record<BusyLevel, number> = { 0: 0, 1: 16, 2: 22, 3: 28 };
