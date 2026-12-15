#!/usr/bin/env node
/**
 * Nightlife-hours guard (21_FIX_map_nav_v4 §G): the window Afterglow lives in.
 * Thu–Sat 20:00–03:00, Sun–Wed 21:00–02:00, after-midnight belongs to the previous evening.
 * Run: npm run check:nightlife (part of `npm run typecheck`).
 *
 * Every instant is an absolute time with an explicit UTC offset, so the result can't depend on the
 * machine's own zone — the helper must do the America/Toronto conversion itself.
 */
import { isNightlifeHours, NIGHTLIFE_HOURS, nightlifeClosesAt } from '../src/lib/nightlife-hours.ts';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
function expectAt(name: string, iso: string, want: boolean, tz?: string): void {
  const got = isNightlifeHours(new Date(iso), tz);
  check(`${name} → ${want ? 'open' : 'closed'}`, got === want, `${iso}${tz ? ` in ${tz}` : ''} gave ${got}`);
}

// Week of 2026-12-07 (EST, UTC-5): Wed 9, Thu 10, Fri 11, Sat 12, Sun 13, Mon 14.
console.log('spec cases');
expectAt('Fri 22:00', '2026-12-11T22:00:00-05:00', true);
expectAt('Fri 14:00', '2026-12-11T14:00:00-05:00', false);
expectAt('Sat 02:30 (Fri night)', '2026-12-12T02:30:00-05:00', true);
expectAt('Sun 02:30 (Sat night, until 03:00)', '2026-12-13T02:30:00-05:00', true);
expectAt('Mon 02:30 (Sun night ended 02:00)', '2026-12-14T02:30:00-05:00', false);
expectAt('Wed 21:30', '2026-12-09T21:30:00-05:00', true);
expectAt('Thu 20:30', '2026-12-10T20:30:00-05:00', true);

console.log('edges');
expectAt('Thu 19:59', '2026-12-10T19:59:00-05:00', false);
expectAt('Thu 20:00 exactly', '2026-12-10T20:00:00-05:00', true);
expectAt('Wed 20:30 (Sun–Wed open at 21:00)', '2026-12-09T20:30:00-05:00', false);
expectAt('Sun 20:30 (Sunday is a 21:00 night)', '2026-12-13T20:30:00-05:00', false);
expectAt('Sun 21:00 exactly', '2026-12-13T21:00:00-05:00', true);
expectAt('Sat 03:00 exactly (Fri night closed)', '2026-12-12T03:00:00-05:00', false);
expectAt('Sat 02:59', '2026-12-12T02:59:00-05:00', true);
expectAt('Mon 01:59 (Sun night)', '2026-12-14T01:59:00-05:00', true);
expectAt('Fri 02:30 (Thu night, a Thu–Sat night)', '2026-12-11T02:30:00-05:00', true);
expectAt('Thu 02:30 (Wed night ended 02:00)', '2026-12-10T02:30:00-05:00', false);
expectAt('Sat 23:59', '2026-12-12T23:59:00-05:00', true);
expectAt('Sun 00:00 (Sat night)', '2026-12-13T00:00:00-05:00', true);
expectAt('Tue 12:00', '2026-12-15T12:00:00-05:00', false);

console.log('timezone + DST');
// Summer (EDT, UTC-4): a helper hard-wired to UTC-5 would read Thu 20:30 EDT as 19:30 and say closed.
expectAt('Thu 20:30 EDT (summer offset)', '2026-07-09T20:30:00-04:00', true);
expectAt('Thu 19:45 EDT (summer offset)', '2026-07-09T19:45:00-04:00', false);
// Spring forward, Sun 2026-03-08: 02:00 EST jumps to 03:00 EDT. Sat night (to 03:00) ends at the jump.
expectAt('Sun 01:30 EST before spring-forward (Sat night)', '2026-03-08T06:30:00Z', true);
expectAt('Sun 03:30 EDT just after spring-forward', '2026-03-08T07:30:00Z', false);
// Fall back, Sun 2026-11-01: 02:00 EDT returns to 01:00 EST, so 02:30 happens twice — both are Sat night.
expectAt('Sun 02:30 EDT (first pass, Sat night)', '2026-11-01T06:30:00Z', true);
expectAt('Sun 02:30 EST (second pass, Sat night)', '2026-11-01T07:30:00Z', true);
expectAt('Sun 03:00 EST (Sat night over)', '2026-11-01T08:00:00Z', false);
// Another zone: Fri 22:00 in Los Angeles is Sat 01:00 in Toronto — open either way, but a Los Angeles
// Wed 20:30 is Wed 23:30 in Toronto, so the tz argument has to be honoured.
expectAt('Wed 20:30 in America/Los_Angeles', '2026-12-09T20:30:00-08:00', false, 'America/Los_Angeles');
expectAt('same instant in Toronto (Wed 23:30)', '2026-12-09T20:30:00-08:00', true);
{
  let threw = false;
  try {
    isNightlifeHours(new Date('2026-12-11T22:00:00-05:00'), 'Not/AZone');
  } catch {
    threw = true;
  }
  check('unknown tz falls back to the device clock instead of throwing', !threw);
}

console.log('closing time (for "Open till …" copy)');
check('Fri 22:00 closes at 3am', nightlifeClosesAt(new Date('2026-12-11T22:00:00-05:00')) === 180);
check('Sat 01:00 (Fri night) closes at 3am', nightlifeClosesAt(new Date('2026-12-12T01:00:00-05:00')) === 180);
check('Wed 21:30 closes at 2am', nightlifeClosesAt(new Date('2026-12-09T21:30:00-05:00')) === 120);
check('Mon 01:00 (Sun night) closes at 2am', nightlifeClosesAt(new Date('2026-12-14T01:00:00-05:00')) === 120);
check('Fri 02:30 (Thu night) closes at 3am', nightlifeClosesAt(new Date('2026-12-11T02:30:00-05:00')) === 180);
check('closed → null', nightlifeClosesAt(new Date('2026-12-11T14:00:00-05:00')) === null);

console.log('constant');
check('seven nights', NIGHTLIFE_HOURS.length === 7);
check(
  'every night closes before any opens (windows never overlap a day)',
  NIGHTLIFE_HOURS.every((n) => n.closesAt < n.opensAt && n.opensAt < 24 * 60)
);

if (failures > 0) {
  console.error(`check-nightlife-hours: ${failures} failure(s)`);
  process.exit(1);
}
console.log('check-nightlife-hours: all good');
