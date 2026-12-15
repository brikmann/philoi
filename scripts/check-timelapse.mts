#!/usr/bin/env node
/**
 * Timelapse guard (TL-1 §2–§4): the frame budget and the honest-time state machine, with a fake clock.
 * Run: npm run check:timelapse (part of `npm run typecheck`).
 */
import {
  addFrame,
  claimSeq,
  clipFrameIndices,
  initialCapture,
  MAX_FRAMES,
  START_INTERVAL_MS,
  type CaptureState,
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

/** Run the capture loop for `seconds` of filming the way the session screen does. */
function simulate(seconds: number): { state: CaptureState; disk: Set<number>; maxOnDisk: number } {
  let state = initialCapture();
  const disk = new Set<number>();
  let maxOnDisk = 0;
  let t = 0;
  while (t <= seconds * 1000) {
    const claimed = claimSeq(state);
    state = claimed.state;
    disk.add(claimed.seq);
    const res = addFrame(state, claimed.seq);
    state = res.state;
    for (const d of res.drop) disk.delete(d);
    maxOnDisk = Math.max(maxOnDisk, disk.size);
    t += state.intervalMs;
  }
  return { state, disk, maxOnDisk };
}

console.log('frames');
{
  const six = simulate(6 * 3600);
  check('6h session ends with <= 600 frames', six.state.kept.length <= MAX_FRAMES, `${six.state.kept.length}`);
  check('6h session keeps a usable clip (>= 300 frames)', six.state.kept.length >= 300, `${six.state.kept.length}`);
  check('disk never holds more than 601 stills', six.maxOnDisk <= MAX_FRAMES + 1, `${six.maxOnDisk}`);
  check('disk matches the kept list', six.disk.size === six.state.kept.length);
  check(
    '6h interval is sensible (32–64s)',
    six.state.intervalMs >= 32_000 && six.state.intervalMs <= 64_000,
    `${six.state.intervalMs}ms`
  );
  const gaps = six.state.kept.slice(1).map((s, i) => s - six.state.kept[i]);
  check('kept frames stay in order', gaps.every((g) => g > 0));

  const short = simulate(180);
  check('3-min session keeps every still (~90)', short.state.kept.length >= 85 && short.state.kept.length <= 95, `${short.state.kept.length}`);
  check('3-min session never doubled the interval', short.state.intervalMs === START_INTERVAL_MS);

  const fortyFive = simulate(45 * 60);
  check('45-min session <= 600 frames', fortyFive.state.kept.length <= MAX_FRAMES, `${fortyFive.state.kept.length}`);

  const tenS = clipFrameIndices(90, 10);
  check('10s clip = 300 output frames', tenS.length === 300);
  check('short session repeats frames, in order, covering first..last', tenS[0] === 0 && tenS[299] === 89 && tenS.every((v, i) => i === 0 || v >= tenS[i - 1]));
  const thirty = clipFrameIndices(600, 30);
  check('30s clip of 600 frames is 900 slots using every frame', thirty.length === 900 && new Set(thirty).size === 600);
  check('clip of zero frames is empty', clipFrameIndices(0, 10).length === 0);
}

console.log('grace');
{
  check('camera lock-in always pauses', onBackground({ mode: 'camera', screenInteractive: false, inactiveDwellMs: null }) === 'pause');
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
