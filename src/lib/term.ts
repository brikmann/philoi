// TERMS (PHILOI_PLUS_SPEC §4) — the Laurier calendar, shared by Patterns, the Archive, Term drops and
// the Semester-pass copy. One place, so "this term" means the same thing on every screen.
//
//   F26  Fall 2026           1 Sep 2026 → 31 Dec 2026
//   W27  Winter 2027         1 Jan 2027 → 30 Apr 2027
//   S27  Spring/Summer 2027  1 May 2027 → 31 Aug 2027
//
// The pattern repeats every year (Sep / Jan / May). Everything is LOCAL time: a lock-in at 11:30 pm
// on 31 Aug belongs to the summer term on the phone that logged it.
//
// Pure, no imports: scripts/check-term.mts runs this file directly under node.

export type TermSeason = 'F' | 'W' | 'S';

export type Term = {
  /** 'F26' | 'W27' | 'S27' — the same key term_drops.term_key uses (0316). */
  key: string;
  /** 'Fall 2026' | 'Winter 2027' | 'Spring/Summer 2027' */
  label: string;
  /** Local midnight on the term's first day. */
  start: Date;
  /** EXCLUSIVE: local midnight on the first day of the NEXT term (so 31 Dec 23:59 is inside F26). */
  end: Date;
};

const SEASON_LABEL: Record<TermSeason, string> = { F: 'Fall', W: 'Winter', S: 'Spring/Summer' };
/** First month (0-based) of each season. */
const SEASON_START_MONTH: Record<TermSeason, number> = { W: 0, S: 4, F: 8 };

/** The archive never shrinks below this, so the first weeks of a term don't wipe last term's posts. */
export const FREE_ARCHIVE_MIN_WEEKS = 8;

const DAY_MS = 86_400_000;

function seasonOfMonth(month: number): TermSeason {
  if (month >= 8) return 'F';
  if (month >= 4) return 'S';
  return 'W';
}

function build(season: TermSeason, year: number): Term {
  const start = new Date(year, SEASON_START_MONTH[season], 1);
  const end = season === 'F' ? new Date(year + 1, 0, 1) : new Date(year, SEASON_START_MONTH[season] + 4, 1);
  return {
    key: `${season}${String(year % 100).padStart(2, '0')}`,
    label: `${SEASON_LABEL[season]} ${year}`,
    start,
    end,
  };
}

/** The term a moment falls in (local time). */
export function termOf(date: Date): Term {
  return build(seasonOfMonth(date.getMonth()), date.getFullYear());
}

/** The term before this one: F26 → S26 → W26 → F25. */
export function previousTerm(term: Term): Term {
  return termOf(new Date(term.start.getFullYear(), term.start.getMonth(), 0));
}

/** The term after this one. */
export function nextTerm(term: Term): Term {
  return termOf(term.end);
}

/** A term from its key ('W27'), or null for anything that isn't one. */
export function termByKey(key: string): Term | null {
  const m = /^([FWS])(\d{2})$/.exec(key);
  if (!m) return null;
  return build(m[1] as TermSeason, 2000 + Number(m[2]));
}

/** Newest first: the current term back to the one containing `since` (inclusive). Capped at 30. */
export function termsSince(since: Date, now: Date = new Date()): Term[] {
  const out: Term[] = [];
  let t = termOf(now);
  const floor = termOf(since > now ? now : since).start.getTime();
  while (t.start.getTime() >= floor && out.length < 30) {
    out.push(t);
    t = previousTerm(t);
  }
  return out;
}

/** Whole days left in a term, counting today (31 Dec → 1). 0 once it has ended. */
export function daysLeftIn(term: Term, now: Date = new Date()): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today >= term.end) return 0;
  return Math.round((term.end.getTime() - today.getTime()) / DAY_MS);
}

/**
 * Where the free Archive starts: the start of the current term, but never less than
 * FREE_ARCHIVE_MIN_WEEKS back. On 3 Jan that's 8 weeks ago (early November), not 1 Jan.
 */
export function freeArchiveSince(now: Date = new Date()): Date {
  const termStart = termOf(now).start;
  const floor = new Date(now.getFullYear(), now.getMonth(), now.getDate() - FREE_ARCHIVE_MIN_WEEKS * 7);
  return termStart < floor ? termStart : floor;
}
