#!/usr/bin/env node
/**
 * Term-boundary guard (PHILOI_PLUS_SPEC §4). termOf decides which term a lock-in, an Archive post
 * and a Term drop belong to; an off-by-one at a boundary moves a whole day into the wrong term.
 *
 * Run: npm run check:term  (also part of `npm run typecheck`)
 */
import {
  daysLeftIn,
  freeArchiveSince,
  FREE_ARCHIVE_MIN_WEEKS,
  nextTerm,
  previousTerm,
  termByKey,
  termOf,
  termsSince,
} from '../src/lib/term.ts';

let failures = 0;
let passes = 0;
function eq(name: string, got: unknown, want: unknown) {
  const g = got instanceof Date ? got.toString() : JSON.stringify(got);
  const w = want instanceof Date ? want.toString() : JSON.stringify(want);
  if (g === w) passes++;
  else {
    failures++;
    console.error(`✗ ${name}: got ${g}, want ${w}`);
  }
}

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d);

// ── Boundaries: the last minute of a term and the first minute of the next ──
eq('31 Aug 23:59 is summer', termOf(at(2026, 8, 31, 23, 59)).key, 'S26');
eq('1 Sep 00:00 is fall', termOf(at(2026, 9, 1, 0, 0)).key, 'F26');
eq('31 Dec 23:59 is fall', termOf(at(2026, 12, 31, 23, 59)).key, 'F26');
eq('1 Jan 00:00 is winter of the NEW year', termOf(at(2027, 1, 1, 0, 0)).key, 'W27');
eq('30 Apr 23:59 is winter', termOf(at(2027, 4, 30, 23, 59)).key, 'W27');
eq('1 May 00:00 is spring/summer', termOf(at(2027, 5, 1, 0, 0)).key, 'S27');

// ── The spec's table ──
const f26 = termOf(at(2026, 10, 15));
eq('F26 label', f26.label, 'Fall 2026');
eq('F26 start', f26.start, day(2026, 9, 1));
eq('F26 end (exclusive)', f26.end, day(2027, 1, 1));
const w27 = termOf(at(2027, 2, 14));
eq('W27 label', w27.label, 'Winter 2027');
eq('W27 start', w27.start, day(2027, 1, 1));
eq('W27 end (exclusive)', w27.end, day(2027, 5, 1));
const s27 = termOf(at(2027, 7, 1));
eq('S27 label', s27.label, 'Spring/Summer 2027');
eq('S27 start', s27.start, day(2027, 5, 1));
eq('S27 end (exclusive)', s27.end, day(2027, 9, 1));

// ── Walking terms ──
eq('previous of W27 is F26', previousTerm(w27).key, 'F26');
eq('previous of F26 is S26', previousTerm(f26).key, 'S26');
eq('previous of S27 is W27', previousTerm(s27).key, 'W27');
eq('next of F26 is W27', nextTerm(f26).key, 'W27');
eq('termByKey round-trips', termByKey('W27')?.start, w27.start);
eq('termByKey rejects junk', termByKey('X27'), null);
eq('termsSince newest first', termsSince(at(2026, 3, 10), at(2027, 2, 1)).map((t) => t.key), ['W27', 'F26', 'S26', 'W26']);
eq('termsSince same term', termsSince(at(2027, 1, 5), at(2027, 2, 1)).map((t) => t.key), ['W27']);

// ── Days left (Term drop shelf) ──
eq('last day of W27 has 1 day left', daysLeftIn(w27, at(2027, 4, 30, 18)), 1);
eq('first day of W27 has 120 days left', daysLeftIn(w27, at(2027, 1, 1, 9)), 120);
eq('ended term has 0', daysLeftIn(w27, at(2027, 5, 1, 9)), 0);

// ── freeArchiveSince: term start, never less than 8 weeks back ──
eq('min weeks is 8', FREE_ARCHIVE_MIN_WEEKS, 8);
// Deep in a term → the term start wins (it is further back than 8 weeks).
eq('mid-November → 1 Sep', freeArchiveSince(at(2026, 11, 20)), day(2026, 9, 1));
eq('30 Apr → 1 Jan', freeArchiveSince(at(2027, 4, 30, 23, 59)), day(2027, 1, 1));
// Early in a term → the 8-week floor wins.
eq('3 Jan → 8 weeks back (8 Nov)', freeArchiveSince(at(2027, 1, 3)), day(2026, 11, 8));
eq('1 Sep 00:00 → 8 weeks back (7 Jul)', freeArchiveSince(at(2026, 9, 1, 0, 0)), day(2026, 7, 7));
eq('1 May → 8 weeks back (6 Mar)', freeArchiveSince(at(2027, 5, 1, 0, 0)), day(2027, 3, 6));
// Exactly 8 weeks in: both rules agree.
eq('8 weeks into fall → 1 Sep', freeArchiveSince(at(2026, 10, 27)), day(2026, 9, 1));
// The floor is never shorter than 8 weeks anywhere in a year.
for (let d = 0; d < 366; d++) {
  const now = new Date(2026, 0, 1 + d, 15);
  const since = freeArchiveSince(now);
  const weeks = (new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - since.getTime()) / (7 * 86_400_000);
  if (weeks < FREE_ARCHIVE_MIN_WEEKS - 1 / 7 /* DST hour */) {
    eq(`never under 8 weeks (${now.toDateString()})`, weeks, '>= 8');
    break;
  }
}
passes++;

if (failures > 0) {
  console.error(`check-term: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`check-term: ${passes} checks passed`);
