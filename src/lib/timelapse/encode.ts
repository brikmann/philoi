import type { TimelapseEncodeResult, TimelapseOverlay, TimelapseOverlayInk } from '../../../modules/timelapse-encoder';

import { clipFramePlan, overlayAt } from './frames';
import { frameFile } from './storage';

// TL-1 §4 + 22_FIX · stills → MP4 through modules/timelapse-encoder. 1080×1920 (9:16, the Story
// frame), 30 fps, H.264, no audio track.
//
// One encode per (length, ink): the stills cross-faded per frames.ts clipFramePlan, with the XP
// overlay drawn natively on every frame (time and XP counting up, the pop and the rays at the
// end). Save, Post and the Story background all use that one file — no second "baked" encode.
//
// Bitrate: 6 Mbps. A timelapse changes almost every pixel between frames (each still is its own
// exposure), so it needs more than a talking-head clip of the same size. That's ~7.5 MB for 10s,
// ~11 MB for 15s and ~22 MB for 30s — under the Agora 50 MB cap and Instagram's Story limits, and
// Post re-compresses to 720p on the way up anyway (prepareAgoraVideo).

export const CLIP_WIDTH = 1080;
export const CLIP_HEIGHT = 1920;
export const CLIP_BITRATE = 6_000_000;

type EncoderModule = {
  encode: (o: Record<string, unknown>) => Promise<TimelapseEncodeResult>;
  isScreenInteractive: () => boolean | null;
  addListener?: (event: 'onProgress', l: (e: { jobId: string; progress: number }) => void) => { remove: () => void };
};

let cached: EncoderModule | null | undefined;
function native(): EncoderModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    cached = (require('../../../modules/timelapse-encoder').default as EncoderModule | null) ?? null;
  } catch {
    cached = null;
  }
  return cached;
}

/** False on a build cut before the encoder existed: lock-ins there are plain timers. */
export function canMakeClips(): boolean {
  return native() !== null;
}

/** Android's lock/screen-off read for honest time (lib/timelapse/grace.ts). null = unknown. */
export function screenInteractive(): boolean | null {
  try {
    return native()?.isScreenInteractive() ?? null;
  } catch {
    return null;
  }
}

/** What the burned-in card says, and in which ink. The per-frame numbers come from frames.ts. */
export type ClipOverlayInput = {
  ink: TimelapseOverlayInk;
  label: string;
  place: string | null;
  handle: string | null;
  sessionSeconds: number;
  /** The check-in's xp_earned (server). Null/0 hides the pill. */
  xpEarned: number | null;
  ramp: { outer: string; mid: string; core: string };
};

let jobCounter = 0;

export async function encodeClip(input: {
  sessionId: string;
  /** Kept capture sequence numbers, oldest first. */
  seqs: number[];
  /** Capture time (ms) of each still in `seqs`. */
  times: number[];
  lengthS: number;
  outputUri: string;
  /** Null = the clean clip. */
  overlay: ClipOverlayInput | null;
  onProgress?: (progress: number) => void;
}): Promise<TimelapseEncodeResult> {
  const mod = native();
  if (!mod) throw new Error('This version of Philoi can’t make clips yet. Update the app to film your lock-ins.');
  if (input.seqs.length === 0) throw new Error('No frames were filmed in this lock-in.');
  const plan = clipFramePlan(input.times, input.lengthS);
  const frames = input.seqs.map((seq) => frameFile(input.sessionId, seq).uri);

  let overlay: TimelapseOverlay | null = null;
  if (input.overlay) {
    const o = input.overlay;
    const per = Array.from({ length: plan.total }, (_, f) => overlayAt(f, plan, o.sessionSeconds, o.xpEarned));
    overlay = {
      ink: o.ink,
      label: o.label,
      place: o.place,
      handle: o.handle,
      accentOuter: o.ramp.outer,
      accent: o.ramp.mid,
      accentCore: o.ramp.core,
      time: per.map((v) => v.time),
      xp: per.map((v) => (v.xp == null ? -1 : v.xp)),
      pop: per.map((v) => v.pop),
      rays: per.map((v) => (v.rays == null ? -1 : v.rays)),
    };
  }

  const jobId = `tl-${Date.now()}-${++jobCounter}`;
  const sub =
    input.onProgress && mod.addListener
      ? mod.addListener('onProgress', (e) => {
          if (e.jobId === jobId) input.onProgress?.(Math.min(1, Math.max(0, e.progress)));
        })
      : null;
  try {
    return await mod.encode({
      frames,
      a: plan.frames.map((p) => p.a),
      b: plan.frames.map((p) => p.b),
      t: plan.frames.map((p) => p.t),
      output: input.outputUri,
      width: CLIP_WIDTH,
      height: CLIP_HEIGHT,
      fps: plan.fps,
      bitrate: CLIP_BITRATE,
      overlay,
      jobId,
    });
  } finally {
    sub?.remove();
  }
}
