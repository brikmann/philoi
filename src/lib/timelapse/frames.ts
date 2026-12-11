// TL-1 §2 / §4 · the frame budget. Pure: no React, no native, so scripts/check-timelapse.mts can
// run it under plain node.
//
// CAPTURE. One still every 2 seconds to start. Whenever the session folder passes MAX_FRAMES, every
// other frame is dropped and the interval doubles, so ANY length of session ends with at most
// MAX_FRAMES evenly spread stills — enough for a 30-second clip at 30 fps with nothing repeated,
// and a bounded folder (~600 × ~120 KB ≈ 70 MB worst case) however long someone studies.
//
// CLIP. A clip is seconds × fps output frames chosen evenly across what was kept; a short session
// with fewer stills than that repeats each one (a 3-minute lock-in has ~90 stills for 300 slots).

export const MAX_FRAMES = 600;
export const START_INTERVAL_MS = 2000;
export const CLIP_FPS = 30;
export const CLIP_LENGTHS = [10, 15, 30] as const;
export type ClipLength = (typeof CLIP_LENGTHS)[number];

export type CaptureState = {
  /** Milliseconds between stills right now. Only ever doubles. */
  intervalMs: number;
  /** Capture sequence numbers still on disk, oldest first. */
  kept: number[];
  /** The next sequence number to hand out. */
  nextSeq: number;
};

export function initialCapture(): CaptureState {
  return { intervalMs: START_INTERVAL_MS, kept: [], nextSeq: 0 };
}

/** Claim the sequence number for the still about to be taken. */
export function claimSeq(state: CaptureState): { state: CaptureState; seq: number } {
  return { state: { ...state, nextSeq: state.nextSeq + 1 }, seq: state.nextSeq };
}

/**
 * Record a still that was written to disk. Returns the sequence numbers the caller must now delete
 * (empty unless this frame pushed the folder past MAX_FRAMES).
 */
export function addFrame(state: CaptureState, seq: number): { state: CaptureState; drop: number[] } {
  const kept = [...state.kept, seq];
  if (kept.length <= MAX_FRAMES) return { state: { ...state, kept }, drop: [] };
  // Keep positions 0, 2, 4…: the first still always survives and spacing stays even.
  const survivors: number[] = [];
  const drop: number[] = [];
  kept.forEach((s, i) => (i % 2 === 0 ? survivors : drop).push(s));
  return { state: { ...state, kept: survivors, intervalMs: state.intervalMs * 2 }, drop };
}

/** Indices into `kept` (length frameCount) for a clip of `seconds` at `fps`. Empty if no frames. */
export function clipFrameIndices(frameCount: number, seconds: number, fps: number = CLIP_FPS): number[] {
  if (frameCount <= 0) return [];
  const slots = Math.max(1, Math.round(seconds * fps));
  const out: number[] = new Array(slots);
  for (let i = 0; i < slots; i++) out[i] = Math.min(frameCount - 1, Math.floor((i * frameCount) / slots));
  return out;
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
