#!/usr/bin/env node
/**
 * Data-export formatting guard (PHILOI_PLUS_SPEC §4). A caption with a comma, a quote or a newline
 * must survive the CSV intact, and a caption starting with "=" must never run as a formula.
 * Run: npm run check:export-format (part of `npm run typecheck`).
 */
import { csvField, exportBaseName, timelineCsv } from '../src/lib/export-format.ts';

let failures = 0;
let passes = 0;
function eq(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) passes++;
  else {
    failures++;
    console.error(`✗ ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

eq('plain', csvField('chem lab'), 'chem lab');
eq('null is empty', csvField(null), '');
eq('number', csvField(42), '42');
eq('negative number untouched', csvField(-3.5), '-3.5');
eq('comma quoted', csvField('a, b'), '"a, b"');
eq('quote doubled', csvField('say "hi"'), '"say ""hi"""');
eq('newline quoted', csvField('line1\nline2'), '"line1\nline2"');
eq('formula neutralised', csvField('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
eq('@ neutralised', csvField('@here'), "'@here");

const csv = timelineCsv({
  sessions: [
    {
      id: 's2', created_at: '2026-10-02T15:00:00Z', category: 'fitness', activity: 'cardio', goal_type: 'run',
      goal_label: null, goal_detail: '5k', duration_seconds: 1830, distance_m: 5040, caption: 'cold, but fine', status: 'verified', source: 'manual',
    },
    {
      id: 's1', created_at: '2026-10-01T15:00:00Z', category: null, activity: null, goal_type: 'study',
      goal_label: 'CP104', goal_detail: null, duration_seconds: null, distance_m: null, caption: null, status: 'verified', source: 'manual',
    },
  ],
  posts: [{ id: 'p1', created_at: '2026-10-01T18:00:00Z', body: 'library', photo_url: 'https://x/y.jpg' }],
});
const lines = csv.split('\r\n');
eq('header', lines[0], 'type,date,id,category,goal,minutes,distance_km,text,photo_url');
eq('oldest first, goal_type fallback', lines[1], 'session,2026-10-01T15:00:00Z,s1,study,CP104,,,,');
eq('post row', lines[2], 'post,2026-10-01T18:00:00Z,p1,,,,,library,https://x/y.jpg');
eq('minutes + km rounded, caption quoted', lines[3], 'session,2026-10-02T15:00:00Z,s2,fitness,5k,31,5.04,"cold, but fine",');
eq('ends with CRLF', csv.endsWith('\r\n'), true);
eq('base name', exportBaseName(new Date(2026, 0, 5)), 'philoi-export-2026-01-05');

if (failures > 0) {
  console.error(`check-export-format: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`check-export-format: ${passes} checks passed`);
