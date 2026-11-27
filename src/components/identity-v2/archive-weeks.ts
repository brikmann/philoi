// Week math for the Archive's Weekly Logs tab and the Weekly Log reveal's `?week=` param.
// Weeks run Monday–Sunday in the device's local time; a week is keyed by its Monday as an ISO
// date (YYYY-MM-DD, local — not UTC, so a Sunday-night Archive never slips a day).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;

export type ArchiveWeek = {
  /** Local Monday, YYYY-MM-DD. */
  monday: string;
  start: Date;
  /** Local Sunday (start of day). */
  end: Date;
};

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function toIsoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse a YYYY-MM-DD as a LOCAL date; null if malformed. */
export function parseIsoDay(s: string | undefined | null): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function mondayOf(d: Date): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (out.getDay() + 6) % 7; // Mon=0 … Sun=6
  out.setDate(out.getDate() - dow);
  return out;
}

function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

/** The last `count` COMPLETED weeks, newest first (the in-progress week has no Log yet). */
export function pastWeeks(count: number, now: Date = new Date()): ArchiveWeek[] {
  const thisMonday = mondayOf(now);
  const out: ArchiveWeek[] = [];
  for (let i = 1; i <= count; i++) {
    const start = addDays(thisMonday, -7 * i);
    out.push({ monday: toIsoDay(start), start, end: addDays(start, 6) });
  }
  return out;
}

function fmtRange(a: Date, b: Date): string {
  const left = `${MONTHS[a.getMonth()]} ${a.getDate()}`;
  const right = a.getMonth() === b.getMonth() ? String(b.getDate()) : `${MONTHS[b.getMonth()]} ${b.getDate()}`;
  return `${left} – ${right}`;
}

/** "Nov 17 – 23" (Mon–Sun). */
export function weekRangeLabel(monday: Date): string {
  return fmtRange(monday, addDays(monday, 6));
}

/** "Nov 21 – 23" (Fri–Sun — the Afterglow weekend of that week). */
export function weekendRangeLabel(monday: Date): string {
  return fmtRange(addDays(monday, 4), addDays(monday, 6));
}

/** Whole weeks between `iso` and now, for a "since you joined" window; null if unparseable. */
export function weeksSince(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / (7 * DAY)));
}

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "November 2026" — no Intl dependency. */
export function monthLabel(d: Date): string {
  return `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
}
