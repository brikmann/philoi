import type { TimelapseEncodeResult } from '../../../modules/timelapse-encoder';

import { CLIP_FPS, clipFrameIndices } from './frames';
import { frameFile } from './storage';

// TL-1 §4 · stills → MP4 through modules/timelapse-encoder. 1080×1920 (9:16, the Story frame),
// 30 fps, H.264, no audio track.
//
// Bitrate: 6 Mbps. A timelapse changes almost every pixel between frames (each still is its own
// exposure), so it needs more than a talking-head clip of the same size. That's ~7.5 MB for 10s,
// ~11 MB for 15s and ~22 MB for 30s — under the Agora 50 MB cap and Instagram's Story limits, and
// Post re-compresses to 720p on the way up anyway (prepareAgoraVideo).

export const CLIP_WIDTH = 1080;
export const CLIP_HEIGHT = 1920;
export const CLIP_BITRATE = 6_000_000;

type EncoderModule = {
  encode: (o: {
    frames: string[];
    output: string;
    width: number;
    height: number;
    fps: number;
    bitrate: number;
    overlay?: string | null;
  }) => Promise<TimelapseEncodeResult>;
  isScreenInteractive: () => boolean | null;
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

export async function encodeClip(input: {
  sessionId: string;
  /** Kept capture sequence numbers, oldest first. */
  seqs: number[];
  lengthS: number;
  outputUri: string;
  overlayUri?: string | null;
}): Promise<TimelapseEncodeResult> {
  const mod = native();
  if (!mod) throw new Error('This version of Philoi can’t make clips yet. Update the app to film your lock-ins.');
  if (input.seqs.length === 0) throw new Error('No frames were filmed in this lock-in.');
  const frames = clipFrameIndices(input.seqs.length, input.lengthS, CLIP_FPS).map(
    (i) => frameFile(input.sessionId, input.seqs[i]).uri
  );
  return mod.encode({
    frames,
    output: input.outputUri,
    width: CLIP_WIDTH,
    height: CLIP_HEIGHT,
    fps: CLIP_FPS,
    bitrate: CLIP_BITRATE,
    overlay: input.overlayUri ?? null,
  });
}
