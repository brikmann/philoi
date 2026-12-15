// The timelapse prefs' shape, defaults and the stored-blob reader — pure (no React Native imports)
// so scripts/check-timelapse.mts can exercise the migration under plain node. prefs.ts does the I/O.
//
//   film       "Film my lock-ins" — the ONE permanent opt-out (on by default). Off = every lock-in
//              starts as a plain timer. Camera off on T1/T3 is per session and never touches this.
//   dim        Dim the screen while filming (T2).
//   facing     The camera, front by default: a timelapse films the PERSON locking in (V4 §F). Flip
//              switches it and is remembered.
//   firstRunDone  The countdown's "not at other people" line has been shown once.
//   cameraAsked   We have asked for camera permission once. Never asked again automatically —
//                 Settings explains how to turn it back on (TL-1 §1).
//   v          Schema version. v1 blobs (no `v`) defaulted to the back camera; we can't tell a
//              deliberate "back" from that default, so reading a v1 blob moves it to front. Every
//              write stamps the current version, so a later deliberate flip to back sticks.

export type CameraFacing = 'back' | 'front';

export type TimelapsePrefs = {
  film: boolean;
  dim: boolean;
  facing: CameraFacing;
  firstRunDone: boolean;
  cameraAsked: boolean;
  v: number;
};

/** v2 = front-camera default (V4 §F). */
export const TIMELAPSE_PREFS_VERSION = 2;

export const DEFAULT_TIMELAPSE_PREFS: TimelapsePrefs = {
  film: true,
  dim: true,
  facing: 'front',
  firstRunDone: false,
  cameraAsked: false,
  v: TIMELAPSE_PREFS_VERSION,
};

/** A stored blob (any version, possibly junk) → current prefs. Never throws. */
export function normalizeTimelapsePrefs(raw: string | null): TimelapsePrefs {
  if (!raw) return DEFAULT_TIMELAPSE_PREFS;
  let parsed: Partial<TimelapsePrefs>;
  try {
    parsed = (JSON.parse(raw) ?? {}) as Partial<TimelapsePrefs>;
  } catch {
    return DEFAULT_TIMELAPSE_PREFS;
  }
  if (typeof parsed !== 'object') return DEFAULT_TIMELAPSE_PREFS;
  const current = typeof parsed.v === 'number' && parsed.v >= TIMELAPSE_PREFS_VERSION;
  return {
    film: parsed.film !== false,
    dim: parsed.dim !== false,
    // Pre-v2 blobs: the back camera was only ever the old default (or a flip we can't tell apart
    // from it) — move everyone to the person-facing camera once.
    facing: current && parsed.facing === 'back' ? 'back' : 'front',
    firstRunDone: parsed.firstRunDone === true,
    cameraAsked: parsed.cameraAsked === true,
    v: TIMELAPSE_PREFS_VERSION,
  };
}
