// TL-1 §2 / §4 + 22_FIX · the frame budget and the clip plan. Pure: no React, no native, so
// scripts/check-timelapse.mts can run it under plain node.
//
// CAPTURE. One still every 0.5 s to start. Whenever the session folder passes MAX_FRAMES, every
// other frame is dropped and the interval doubles, so ANY length of session ends with at most
// MAX_FRAMES evenly spread stills and a bounded folder. 0.5 s is a target: the camera loop takes
// the next still only after the last one landed, so each still's REAL capture time is kept beside
// its sequence number, and the clip places stills by that time, not by index.
//
// MAX_FRAMES is 900, not 600 (22_FIX §A1 said keep 600). With MAX_HOLD = 2 a 30 s clip needs 450
// stills; with a 600 cap every thinning halves the folder to 300, so a 30-minute lock-in could
// have 30 s one minute and lose it the next. At 900 the floor after a thinning is 450: once a
// length is unlocked it stays unlocked.
//
// CLIP. A slideshow was the bug (QA 2026-12-15): a 1-minute lock-in had 30 stills stretched over
// 300 output frames, each held for 10. Now no still is held for more than MAX_HOLD output frames;
// neighbouring stills CROSS-FADE (each output frame is "still a, then still b at alpha t"), so
// motion reads as continuous. A short lock-in gets a short clip, never a stretched one. The last
// END_HOLD_S of every clip holds the final still — that's where the overlay lands.

export const MAX_FRAMES = 900;
export const START_INTERVAL_MS = 500;
export const CLIP_FPS = 30;
export const CLIP_LENGTHS = [10, 15, 30] as const;
export type ClipLength = (typeof CLIP_LENGTHS)[number];
/** No still is shown for more than this many output frames (outside the end hold). */
export const MAX_HOLD = 2;
/** The clip's closing hold on the last still, counted inside the chosen length. */
export const END_HOLD_S = 0.8;
/** The shortest clip the auto chip offers. */
export const MIN_CLIP_S = 3;
/** Fewer stills than this (a lock-in under ~20 s) makes no clip at all. */
export const MIN_CLIP_STILLS = 23;

export type CaptureState = {
  /** Milliseconds between stills right now. Only ever doubles. */
  intervalMs: number;
  /** Capture sequence numbers still on disk, oldest first. */
  kept: number[];
  /** Capture time (epoch ms) of each kept still, parallel to `kept`. */
  times: number[];
  /** The next sequence number to hand out. */
  nextSeq: number;
};

export function initialCapture(): CaptureState {
  return { intervalMs: START_INTERVAL_MS, kept: [], times: [], nextSeq: 0 };
}

/** Claim the sequence number for the still about to be taken. */
export function claimSeq(state: CaptureState): { state: CaptureState; seq: number } {
  return { state: { ...state, nextSeq: state.nextSeq + 1 }, seq: state.nextSeq };
}

/**
 * Record a still that was written to disk at `atMs`. Returns the sequence numbers the caller must
 * now delete (empty unless this frame pushed the folder past MAX_FRAMES).
 */
export function addFrame(state: CaptureState, seq: number, atMs: number): { state: CaptureState; drop: number[] } {
  const kept = [...state.kept, seq];
  const times = [...state.times, atMs];
  if (kept.length <= MAX_FRAMES) return { state: { ...state, kept, times }, drop: [] };
  // Keep positions 0, 2, 4…: the first still always survives and spacing stays even.
  const survivors: number[] = [];
  const survivorTimes: number[] = [];
  const drop: number[] = [];
  kept.forEach((s, i) => {
    if (i % 2 === 0) {
      survivors.push(s);
      survivorTimes.push(times[i]);
    } else drop.push(s);
  });
  return { state: { ...state, kept: survivors, times: survivorTimes, intervalMs: state.intervalMs * 2 }, drop };
}

// ─────────────────────────────── lengths ───────────────────────────────

/** Seconds of clip the stills can fill without holding any still for more than MAX_HOLD frames. */
export function maxSmoothLength(kept: number): number {
  return (Math.max(0, kept) * MAX_HOLD) / CLIP_FPS;
}

export function canMakeClip(kept: number): boolean {
  return kept >= MIN_CLIP_STILLS;
}

export type LengthChip = { length: number; enabled: boolean; auto: boolean };

/**
 * The Length chips. Every fixed length the stills can fill is enabled; the rest are shown greyed.
 * When even the shortest can't be filled, one AUTO chip leads with the largest whole second that
 * can (floor MIN_CLIP_S) and is the one selected. Empty when there's no clip at all.
 */
export function availableLengths(kept: number): LengthChip[] {
  if (!canMakeClip(kept)) return [];
  const max = maxSmoothLength(kept);
  const fixed = CLIP_LENGTHS.map((length) => ({ length, enabled: length <= max + 1e-9, auto: false }));
  if (fixed[0].enabled) return fixed;
  const auto = Math.max(MIN_CLIP_S, Math.floor(max + 1e-9));
  return [{ length: auto, enabled: true, auto: true }, ...fixed.slice(1)];
}

/** The chip to start on: the shortest enabled one (10 s, or the auto chip). Null = no clip. */
export function defaultLength(kept: number): number | null {
  const chip = availableLengths(kept).find((c) => c.enabled);
  return chip ? chip.length : null;
}

/** Stills on disk after filming `seconds` on the capture schedule (no stalls). */
export function stillsAfter(seconds: number): number {
  let state = initialCapture();
  let t = 0;
  while (t <= seconds * 1000) {
    const c = claimSeq(state);
    state = addFrame(c.state, c.seq, t).state;
    t += state.intervalMs;
  }
  return state.kept.length;
}

const minutesCache = new Map<number, number>();

/** Whole minutes of lock-in before `length` seconds can be filled smoothly (from the schedule). */
export function minutesFor(length: number): number {
  const hit = minutesCache.get(length);
  if (hit !== undefined) return hit;
  const need = Math.ceil((length * CLIP_FPS) / MAX_HOLD);
  // Before the first thinning the folder grows by one still per START_INTERVAL_MS, and with
  // MAX_FRAMES 900 it never drops below 450 afterwards, so the first second the count is reached
  // is the answer.
  let answer = Math.ceil((6 * 3600) / 60);
  for (let s = 1; s <= 6 * 3600; s++) {
    if (stillsAfter(s) >= need) {
      answer = Math.max(1, Math.ceil(s / 60));
      break;
    }
  }
  minutesCache.set(length, answer);
  return answer;
}

/** The line under the chips when some lengths are greyed: "Lock in 2 min+ for 15s, 4 min+ for 30s." */
export function lengthHelperCopy(kept: number): string | null {
  const chips = availableLengths(kept);
  const off = chips.filter((c) => !c.enabled);
  if (off.length === 0) return null;
  const parts = off.map((c) => `${minutesFor(c.length)} min+ for ${c.length}s`);
  const lead = chips[0]?.auto ? 'Short lock-in, short clip. ' : '';
  return `${lead}Lock in ${parts.join(', ')}.`;
}

// ─────────────────────────────── the clip plan ───────────────────────────────

/** One output frame: still `a`, then still `b` drawn over it at alpha `t` (t = 0: `a` alone). */
export type PlanFrame = { a: number; b: number; t: number };

export type ClipFramePlan = {
  frames: PlanFrame[];
  fps: number;
  /** Output frames in the whole clip (frames.length). */
  total: number;
  /** Closing frames that hold the last still. */
  endHold: number;
  /** total − endHold: the frames that move. */
  body: number;
};

/**
 * Film time of each still: its capture time with long gaps (a pause, a locked phone, a stall)
 * squeezed to 1.5× the typical spacing, so a clip never sits in a slow cross-fade across a pause.
 */
export function filmTimes(times: number[]): number[] {
  if (times.length === 0) return [];
  const gaps = times.slice(1).map((t, i) => Math.max(0, t - times[i]));
  const sorted = [...gaps].sort((x, y) => x - y);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const cap = median > 0 ? median * 1.5 : Infinity;
  const out = [0];
  for (const g of gaps) out.push(out[out.length - 1] + Math.min(g, cap));
  return out;
}

/** Evenly spaced stand-in times for stills whose capture times weren't recorded. */
export function evenTimes(count: number): number[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => i * START_INTERVAL_MS);
}

/**
 * The plan for a clip of `lengthS` seconds over stills captured at `times` (ms, oldest first).
 * Body frame f sits at film time T·f/(body−1) and cross-fades the two stills either side of it;
 * the end hold repeats the last still.
 */
export function clipFramePlan(times: number[], lengthS: number, fps: number = CLIP_FPS): ClipFramePlan {
  const n = times.length;
  if (n === 0) return { frames: [], fps, total: 0, endHold: 0, body: 0 };
  const total = Math.max(1, Math.round(lengthS * fps));
  const endHold = Math.min(total - 1, Math.max(0, Math.round(END_HOLD_S * fps)));
  const body = total - endHold;
  const frames: PlanFrame[] = new Array(total);
  const last = n - 1;
  const ft = filmTimes(times);
  const span = ft[last];
  let i = 0;
  for (let f = 0; f < body; f++) {
    if (f === body - 1 || last === 0) {
      frames[f] = { a: last, b: last, t: 0 };
      continue;
    }
    // A zero span (every still at one instant) falls back to index spacing.
    const tau = span > 0 ? (span * f) / (body - 1) : (last * f) / (body - 1);
    const at = (k: number) => (span > 0 ? ft[k] : k);
    while (i < last - 1 && at(i + 1) <= tau) i++;
    const lo = at(i);
    const hi = at(i + 1);
    let t = hi > lo ? (tau - lo) / (hi - lo) : 0;
    t = Math.min(1, Math.max(0, t));
    // Quantise: a near-zero blend skips the second draw; a near-one blend IS the next still.
    if (t < 0.02) frames[f] = { a: i, b: i, t: 0 };
    else if (t > 0.98) frames[f] = { a: i + 1, b: i + 1, t: 0 };
    else frames[f] = { a: i, b: i + 1, t: Math.round(t * 1000) / 1000 };
  }
  for (let f = body; f < total; f++) frames[f] = { a: last, b: last, t: 0 };
  return { frames, fps, total, endHold, body };
}

/** Longest run of consecutive BODY frames led by the same still (the "hold" MAX_HOLD caps). */
export function maxBodyHold(plan: ClipFramePlan): number {
  let best = 0;
  let run = 0;
  let prev = -1;
  for (let f = 0; f < plan.body - 1; f++) {
    const lead = plan.frames[f].a;
    run = lead === prev ? run + 1 : 1;
    prev = lead;
    best = Math.max(best, run);
  }
  return best;
}

// ─────────────────────────────── the overlay, per frame ───────────────────────────────

export type OverlayFrame = {
  /** "1h 12m" — counts up with the clip. */
  time: string;
  /** XP on the pill, or null when the pill is hidden (no XP on this check-in). */
  xp: number | null;
  /** True from the last body frame on: the landing. */
  end: boolean;
  /** The XP pill's scale (the end-frame pop: 1 → 1.22 → 1 over ~180 ms). */
  pop: number;
  /** Rays rotation in degrees, or null when the rays are off (everywhere but the end). */
  rays: number | null;
};

/** One full turn every 6 s, as in the mock. */
const RAYS_DEG_PER_S = 60;
const POP_S = 0.18;

/**
 * What the overlay shows on output frame `f`. The ONE function both encoders' per-frame overlay and
 * the in-app preview read, so the export and the preview can't drift. XP is the server's
 * xp_earned scaled by progress — never computed here.
 */
export function overlayAt(
  f: number,
  plan: Pick<ClipFramePlan, 'body' | 'fps'>,
  sessionSeconds: number,
  xpEarned: number | null | undefined
): OverlayFrame {
  const p = plan.body <= 1 ? 1 : Math.min(1, Math.max(0, f / (plan.body - 1)));
  const end = f >= plan.body - 1;
  const xp = xpEarned != null && xpEarned > 0 ? Math.round(xpEarned * p) : null;
  const e = Math.max(0, f - (plan.body - 1)) / plan.fps;
  const pop = end && e <= POP_S ? 1 + 0.22 * Math.sin((Math.PI * e) / POP_S) : 1;
  return {
    time: formatClipDuration(sessionSeconds * p),
    xp,
    end,
    pop: Math.round(pop * 1000) / 1000,
    rays: end ? Math.round(((e * RAYS_DEG_PER_S) % 360) * 10) / 10 : null,
  };
}

/** "1h 52m" / "18m" / "45s" — the sticker's time line. */
export function formatClipDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}
