// AFTERGLOW'S TIME-GATE (PHILOI_v2_DIRECTION §4): Afterglow takes uploads only on weekend nights —
// Friday, Saturday and Sunday from 20:00 until 04:00 the next morning, in the device's local time.
//
// The three open windows each week:
//   Fri 20:00 → Sat 04:00 · Sat 20:00 → Sun 04:00 · Sun 20:00 → Mon 04:00
// so an hour before 04:00 counts when it is the tail of the previous night: Sat/Sun/Mon 00:00–03:59.
//
// This is the CLIENT half of the gate — it disables the composer toggle and explains why. It is not
// the enforcement: a post's afterglow flag must also be re-checked by the server against the
// poster's profiles.timezone when that column lands (no agora_posts.afterglow exists yet).

const OPEN_HOUR = 20;
const CLOSE_HOUR = 4;
/** Evening starts on these days (JS getDay: 0 Sun … 6 Sat). */
const NIGHTS = new Set([5, 6, 0]);

export function isAfterglowOpen(at: Date = new Date()): boolean {
  const day = at.getDay();
  const hour = at.getHours();
  if (hour >= OPEN_HOUR) return NIGHTS.has(day);
  if (hour < CLOSE_HOUR) return NIGHTS.has((day + 6) % 7); // the tail of last night
  return false;
}

export type AfterglowStatus =
  | { open: true; closesAt: Date; label: string }
  | { open: false; opensAt: Date; label: string; reason: string };

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function at(base: Date, dayOffset: number, hour: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d;
}

/** When the next night opens, strictly after `now` (only meaningful while closed). */
function nextOpen(now: Date): Date {
  for (let i = 0; i <= 7; i++) {
    const candidate = at(now, i, OPEN_HOUR);
    if (candidate > now && NIGHTS.has(candidate.getDay())) return candidate;
  }
  return at(now, 7, OPEN_HOUR); // unreachable: a Fri/Sat/Sun is always within 7 days
}

function openLine(opensAt: Date, now: Date): string {
  const sameDay = opensAt.toDateString() === now.toDateString();
  return sameDay ? 'Opens tonight at 8pm' : `Opens ${DAY_NAMES[opensAt.getDay()]} 8pm`;
}

export function afterglowStatus(now: Date = new Date()): AfterglowStatus {
  if (isAfterglowOpen(now)) {
    const closesAt = now.getHours() >= OPEN_HOUR ? at(now, 1, CLOSE_HOUR) : at(now, 0, CLOSE_HOUR);
    return { open: true, closesAt, label: 'Open till 4am' };
  }
  const opensAt = nextOpen(now);
  const label = openLine(opensAt, now);
  return {
    open: false,
    opensAt,
    label,
    reason: `Afterglow is for weekend nights only — Fri to Sun, 8pm to 4am. ${label}.`,
  };
}

/** Fri–Sun 20:00–04:00 — the window, for copy. */
export const AFTERGLOW_WINDOW_LABEL = 'Fri–Sun · 8pm – 4am';
