#!/usr/bin/env node
/**
 * Timelapse guard (TL-1 §2–§4): the frame budget and the honest-time state machine, with a fake clock.
 * Run: npm run check:timelapse (part of `npm run typecheck`).
 */
import {
  addFrame,
  availableLengths,
  canMakeClip,
  claimSeq,
  clipFramePlan,
  CLIP_FPS,
  defaultLength,
  END_HOLD_S,
  initialCapture,
  lengthHelperCopy,
  MAX_FRAMES,
  MAX_HOLD,
  maxBodyHold,
  MIN_CLIP_STILLS,
  overlayAt,
  START_INTERVAL_MS,
  stillsAfter,
  type CaptureState,
  type ClipFramePlan,
} from '../src/lib/timelapse/frames.ts';
import { formatClock, GRACE_MS, graceLine, onBackground, onReturn, SWITCHER_DWELL_MS } from '../src/lib/timelapse/grace.ts';
import {
  PERMISSION_SETTLE_MS,
  permissionPromptActive,
  resetPermissionPromptForTests,
  withPermissionPrompt,
} from '../src/lib/permission-prompt.ts';
import { DEFAULT_TIMELAPSE_PREFS, normalizeTimelapsePrefs, TIMELAPSE_PREFS_VERSION } from '../src/lib/timelapse/prefs-model.ts';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/** Run the capture loop for `seconds` of filming the way the camera does (one still per interval). */
function simulate(seconds: number, jitter = 0): { state: CaptureState; disk: Set<number>; maxOnDisk: number } {
  let state = initialCapture();
  const disk = new Set<number>();
  let maxOnDisk = 0;
  let t = 0;
  let k = 0;
  while (t <= seconds * 1000) {
    const claimed = claimSeq(state);
    state = claimed.state;
    disk.add(claimed.seq);
    const res = addFrame(state, claimed.seq, t);
    state = res.state;
    for (const d of res.drop) disk.delete(d);
    maxOnDisk = Math.max(maxOnDisk, disk.size);
    // A deterministic wobble standing in for takePictureAsync's real latency.
    t += state.intervalMs + (jitter ? Math.round(jitter * Math.sin(++k * 1.7)) : 0);
  }
  return { state, disk, maxOnDisk };
}

/** The plan never jumps or goes back: the lead still only moves forward, by at most `maxStep`. */
function continuous(plan: ClipFramePlan, n: number): boolean {
  if (plan.frames[0].a !== 0 || plan.frames[plan.total - 1].a !== n - 1) return false;
  const maxStep = Math.ceil((n - 1) / Math.max(1, plan.body - 1)) + 1;
  for (let f = 1; f < plan.total; f++) {
    const step = plan.frames[f].a - plan.frames[f - 1].a;
    if (step < 0 || step > maxStep) return false;
  }
  return plan.frames.every((p) => p.t >= 0 && p.t <= 1 && (p.t === 0 || p.b === p.a + 1));
}

const chipLine = (kept: number) =>
  availableLengths(kept)
    .map((c) => `${c.length}s${c.auto ? '(auto)' : ''}${c.enabled ? '' : '(off)'}`)
    .join(' ');

console.log('frames · capture');
{
  const six = simulate(6 * 3600);
  check(`6h session ends with <= ${MAX_FRAMES} frames`, six.state.kept.length <= MAX_FRAMES, `${six.state.kept.length}`);
  check('6h session can still fill 30s (>= 450 stills)', six.state.kept.length >= 450, `${six.state.kept.length}`);
  check(`disk never holds more than ${MAX_FRAMES + 1} stills`, six.maxOnDisk <= MAX_FRAMES + 1, `${six.maxOnDisk}`);
  check('disk matches the kept list', six.disk.size === six.state.kept.length);
  check('6h interval is sensible (16–64s)', six.state.intervalMs >= 16_000 && six.state.intervalMs <= 64_000, `${six.state.intervalMs}ms`);
  check('capture times stay parallel to kept stills', six.state.times.length === six.state.kept.length);
  check('kept stills and their times stay in order', six.state.kept.every((s, i) => i === 0 || (s > six.state.kept[i - 1] && six.state.times[i] > six.state.times[i - 1])));
  check(`capture starts at ${START_INTERVAL_MS}ms`, initialCapture().intervalMs === 500);

  const short = simulate(180);
  check('3-min session keeps every still (~361 at 0.5s)', Math.abs(short.state.kept.length - 361) <= 2, `${short.state.kept.length}`);
  check('3-min session never doubled the interval', short.state.intervalMs === START_INTERVAL_MS);
  // Once 30s is unlocked it stays unlocked: a thinning never drops below 450.
  let lost = '';
  for (let m = 4; m <= 6 * 60; m++) {
    if (!availableLengths(stillsAfter(m * 60)).every((c) => c.enabled)) {
      lost = `${m} min`;
      break;
    }
  }
  check('from 4 min on, every length stays enabled through every thinning', lost === '', lost);
}

console.log('frames · lengths');
{
  check(`under ${MIN_CLIP_STILLS} stills → no clip, no chips`, !canMakeClip(22) && availableLengths(22).length === 0 && defaultLength(22) === null);
  const cases: [string, number, string][] = [
    ['20s', 20, '3s(auto) 15s(off) 30s(off)'],
    ['64s', 64, '8s(auto) 15s(off) 30s(off)'],
    ['2m', 120, '10s 15s 30s(off)'],
    ['4m', 240, '10s 15s 30s'],
    ['30m', 1800, '10s 15s 30s'],
    ['3h', 3 * 3600, '10s 15s 30s'],
  ];
  for (const [name, secs, want] of cases) {
    const kept = stillsAfter(secs);
    check(`${name} lock-in (${kept} stills) → chips ${want}`, chipLine(kept) === want, chipLine(kept));
  }
  check('the auto chip is the default when it shows', defaultLength(stillsAfter(64)) === 8);
  check('10s is the default otherwise', defaultLength(stillsAfter(1800)) === 10);
  check(
    'helper copy, from the schedule',
    lengthHelperCopy(stillsAfter(64)) === 'Short lock-in, short clip. Lock in 2 min+ for 15s, 4 min+ for 30s.',
    String(lengthHelperCopy(stillsAfter(64)))
  );
  check('helper copy at 2m names only 30s', lengthHelperCopy(stillsAfter(120)) === 'Lock in 4 min+ for 30s.', String(lengthHelperCopy(stillsAfter(120))));
  check('no helper copy when every length is open', lengthHelperCopy(stillsAfter(1800)) === null);
}

console.log('frames · the clip plan');
{
  const endHold = Math.round(END_HOLD_S * CLIP_FPS);
  // Every enabled fixed chip, across every still count a session can end with: no hold over
  // MAX_HOLD, no jumps, the exact length, and the end hold on the last still.
  let bad = '';
  for (let n = MIN_CLIP_STILLS; n <= MAX_FRAMES && !bad; n++) {
    const times = Array.from({ length: n }, (_, i) => i * 500);
    for (const c of availableLengths(n)) {
      if (!c.enabled || c.auto) continue;
      const plan = clipFramePlan(times, c.length);
      if (plan.total !== c.length * CLIP_FPS) bad = `${n} stills ${c.length}s: ${plan.total} frames`;
      else if (maxBodyHold(plan) > MAX_HOLD) bad = `${n} stills ${c.length}s: hold ${maxBodyHold(plan)}`;
      else if (!continuous(plan, n)) bad = `${n} stills ${c.length}s: a jump`;
      else if (plan.endHold !== endHold || plan.frames.slice(plan.body - 1).some((p) => p.a !== n - 1 || p.t !== 0)) bad = `${n} stills ${c.length}s: end hold`;
    }
  }
  check(`sweep ${MIN_CLIP_STILLS}..${MAX_FRAMES} stills: every enabled length holds <= ${MAX_HOLD}, no jumps, ${END_HOLD_S}s end hold`, bad === '', bad);

  let autoWorst = 0;
  for (let n = MIN_CLIP_STILLS; n < 150; n++) {
    const chip = availableLengths(n)[0];
    if (chip.auto) autoWorst = Math.max(autoWorst, maxBodyHold(clipFramePlan(Array.from({ length: n }, (_, i) => i * 500), chip.length)));
  }
  check('auto chip (short lock-ins, floor 3s) holds a still at most 3 frames', autoWorst <= 3, `${autoWorst}`);

  // Positive control: the old plan (30 stills stretched to 10s, QA 2026-12-15) fails the metric.
  check('control: 30 stills over a 10s clip holds stills for 8+ frames', maxBodyHold(clipFramePlan(Array.from({ length: 30 }, (_, i) => i * 2000), 10)) >= 8);

  // Real capture times: jittery spacing and a 2-minute stall (locked phone) don't open a gap.
  const real = simulate(10 * 60, 140);
  const t = [...real.state.times];
  const half = Math.floor(t.length / 2);
  for (let i = half; i < t.length; i++) t[i] += 120_000;
  const plan = clipFramePlan(t, 10);
  check('jittery times + a 2-min stall: still continuous, hold <= 2', continuous(plan, t.length) && maxBodyHold(plan) <= MAX_HOLD, `hold ${maxBodyHold(plan)}`);
  const stallFrames = plan.frames.filter((p) => p.a === half - 1).length;
  check('the stall is squeezed, not a long cross-fade', stallFrames <= MAX_HOLD, `${stallFrames} frames`);
  check('cross-fade frames carry a blend', plan.frames.some((p) => p.t > 0 && p.t < 1));
}

console.log('frames · overlay');
{
  const plan = clipFramePlan(Array.from({ length: 600 }, (_, i) => i * 500), 10);
  const first = overlayAt(0, plan, 4320, 240);
  const mid = overlayAt(Math.floor((plan.body - 1) / 2), plan, 4320, 240);
  const land = overlayAt(plan.body - 1, plan, 4320, 240);
  const last = overlayAt(plan.total - 1, plan, 4320, 240);
  check('frame 0 starts at 0s / +0 XP', first.time === '0s' && first.xp === 0 && !first.end && first.rays === null, JSON.stringify(first));
  check('halfway is about half the time and XP', mid.xp! >= 115 && mid.xp! <= 125 && (mid.time === '35m' || mid.time === '36m'), JSON.stringify(mid));
  check('the landing frame has the final values', land.time === '1h 12m' && land.xp === 240 && land.end, JSON.stringify(land));
  check('the end hold keeps the final values with rays on', last.xp === 240 && last.rays !== null && last.rays > 0, JSON.stringify(last));
  const pops = Array.from({ length: plan.total }, (_, f) => overlayAt(f, plan, 4320, 240).pop);
  const peak = Math.max(...pops);
  check('the pill pops to ~1.22 and settles back to 1', peak >= 1.2 && peak <= 1.221 && pops[plan.total - 1] === 1 && pops[plan.body - 2] === 1, `${peak}`);
  check('XP null or 0 hides the pill', overlayAt(10, plan, 600, null).xp === null && overlayAt(10, plan, 600, 0).xp === null);
}

console.log('grace');
{
  check('camera lock-in + phone locked keeps counting', onBackground({ mode: 'camera', screenInteractive: false, inactiveDwellMs: null }) === 'keep');
  check('camera lock-in + app switch pauses', onBackground({ mode: 'camera', screenInteractive: true, inactiveDwellMs: null }) === 'pause');
  check('iOS camera lock-in + quick lock keeps counting', onBackground({ mode: 'camera', screenInteractive: null, inactiveDwellMs: 40 }) === 'keep');
  check('Android timer + locked screen keeps counting', onBackground({ mode: 'timer', screenInteractive: false, inactiveDwellMs: null }) === 'keep');
  check('Android timer + app switch pauses', onBackground({ mode: 'timer', screenInteractive: true, inactiveDwellMs: null }) === 'pause');
  check('iOS timer + switcher dwell pauses', onBackground({ mode: 'timer', screenInteractive: null, inactiveDwellMs: SWITCHER_DWELL_MS + 200 }) === 'pause');
  check('iOS timer + instant background (lock) keeps counting', onBackground({ mode: 'timer', screenInteractive: null, inactiveDwellMs: 40 }) === 'keep');

  const t0 = 1_000_000;
  const back4 = onReturn(t0, t0 + (4 * 60 + 12) * 1000);
  check('back after 4:12 is inside the grace window', back4.kind === 'grace');
  check(
    'grace card copy matches T4',
    back4.kind === 'grace' && graceLine(back4) === 'Paused 4:12 · 10:48 left',
    back4.kind === 'grace' ? graceLine(back4) : back4.kind
  );
  check('back at 14:59 still grace', onReturn(t0, t0 + GRACE_MS - 1000).kind === 'grace');
  check('back at exactly 15:00 auto-finishes', onReturn(t0, t0 + GRACE_MS).kind === 'expired');
  check('back after 2h auto-finishes', onReturn(t0, t0 + 2 * 3600_000).kind === 'expired');
  check('clock in the notification reads H:MM:SS', formatClock(6730) === '1:52:10', formatClock(6730));
  check('a clock skew (return before pause) is grace, not negative', onReturn(t0, t0 - 5000).kind === 'grace');
}

console.log('permission prompt (audit C: the camera dialog paused a new lock-in at 0:00:00)');
{
  // The state machine: Philoi's own prompt never pauses, in either mode, whatever the other signals say.
  check(
    'camera lock-in + own permission prompt keeps counting',
    onBackground({ mode: 'camera', screenInteractive: true, inactiveDwellMs: null, permissionPrompt: true }) === 'keep'
  );
  check(
    'timer + app-switch signal + own prompt keeps counting',
    onBackground({ mode: 'timer', screenInteractive: true, inactiveDwellMs: null, permissionPrompt: true }) === 'keep'
  );
  check(
    'iOS switcher dwell + own prompt keeps counting',
    onBackground({ mode: 'timer', screenInteractive: null, inactiveDwellMs: SWITCHER_DWELL_MS + 500, permissionPrompt: true }) === 'keep'
  );
  // Positive controls: the same signals WITHOUT the prompt still pause, so the checks above discriminate.
  check(
    'control: camera lock-in, no prompt, still pauses',
    onBackground({ mode: 'camera', screenInteractive: true, inactiveDwellMs: null, permissionPrompt: false }) === 'pause'
  );
  check(
    'control: timer app switch, no prompt, still pauses',
    onBackground({ mode: 'timer', screenInteractive: true, inactiveDwellMs: null }) === 'pause'
  );

  // The flag, with a fake clock.
  resetPermissionPromptForTests();
  let now = 1_000_000;
  const clock = () => now;
  check('flag is off before any prompt', !permissionPromptActive(now));
  let release: (v: boolean) => void = () => {};
  const pending = withPermissionPrompt(() => new Promise<boolean>((r) => (release = r)), clock);
  check('flag is on while the prompt is open', permissionPromptActive(now));
  now += 60_000; // someone reads the dialog for a minute
  check('flag stays on however long the prompt is open', permissionPromptActive(now));
  release(true);
  const granted = await pending;
  check('the wrapped result passes through', granted === true);
  check('flag holds through the settle window right after', permissionPromptActive(now + PERMISSION_SETTLE_MS - 1));
  check('flag clears after the settle window', !permissionPromptActive(now + PERMISSION_SETTLE_MS));

  // A failing request still clears the flag (finally), and nested prompts hold it until the last ends.
  resetPermissionPromptForTests();
  now = 2_000_000;
  await withPermissionPrompt(() => Promise.reject(new Error('no camera')), clock).catch(() => {});
  check('a rejected prompt clears after the settle window', !permissionPromptActive(now + PERMISSION_SETTLE_MS));
  resetPermissionPromptForTests();
  let releaseA: () => void = () => {};
  let releaseB: () => void = () => {};
  const a = withPermissionPrompt(() => new Promise<void>((r) => (releaseA = r)), clock);
  const b = withPermissionPrompt(() => new Promise<void>((r) => (releaseB = r)), clock);
  releaseA();
  await a;
  check('nested: still on while the second prompt is open', permissionPromptActive(now + PERMISSION_SETTLE_MS * 10));
  releaseB();
  await b;
  check('nested: clears after the last one + settle', !permissionPromptActive(now + PERMISSION_SETTLE_MS));
  resetPermissionPromptForTests();
}

console.log('prefs: front camera by default (V4 §F)');
{
  check('new install films the person (front)', normalizeTimelapsePrefs(null).facing === 'front');
  check('DEFAULT_TIMELAPSE_PREFS.facing is front', DEFAULT_TIMELAPSE_PREFS.facing === 'front');
  const v1Back = normalizeTimelapsePrefs(JSON.stringify({ film: false, dim: false, facing: 'back', firstRunDone: true, cameraAsked: true }));
  check('v1 blob on the old back default migrates to front', v1Back.facing === 'front', v1Back.facing);
  check(
    'v1 migration keeps the other switches',
    !v1Back.film && !v1Back.dim && v1Back.firstRunDone && v1Back.cameraAsked && v1Back.v === TIMELAPSE_PREFS_VERSION
  );
  check('v1 blob already on front stays front', normalizeTimelapsePrefs(JSON.stringify({ facing: 'front' })).facing === 'front');
  const v2Back = normalizeTimelapsePrefs(JSON.stringify({ facing: 'back', v: TIMELAPSE_PREFS_VERSION }));
  check('a deliberate flip to back after the bump is kept', v2Back.facing === 'back', v2Back.facing);
  const v2Front = normalizeTimelapsePrefs(JSON.stringify({ facing: 'front', v: TIMELAPSE_PREFS_VERSION }));
  check('v2 front stays front', v2Front.facing === 'front');
  check('junk blob reads as defaults', normalizeTimelapsePrefs('{nope').facing === 'front');
  check('null JSON reads as defaults', normalizeTimelapsePrefs('null').facing === 'front');
}

if (failures > 0) {
  console.error(`check-timelapse: ${failures} failure(s)`);
  process.exit(1);
}
console.log('check-timelapse: all good');
