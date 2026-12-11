import AsyncStorage from '@react-native-async-storage/async-storage';

// TL-1 §1 / T7 · device-local timelapse settings. On this phone only, like the story-sticker prefs:
// the camera, the frames and the clips all live here, so the switches that govern them do too.
//
//   film       "Film my lock-ins" — the ONE permanent opt-out (on by default). Off = every lock-in
//              starts as a plain timer. Camera off on T1/T3 is per session and never touches this.
//   dim        Dim the screen while filming (T2).
//   facing     The last camera chosen with Flip (back by default).
//   firstRunDone  The countdown's "not at other people" line has been shown once.
//   cameraAsked   We have asked for camera permission once. Never asked again automatically —
//                 Settings explains how to turn it back on (TL-1 §1).

export type CameraFacing = 'back' | 'front';

export type TimelapsePrefs = {
  film: boolean;
  dim: boolean;
  facing: CameraFacing;
  firstRunDone: boolean;
  cameraAsked: boolean;
};

const KEY = 'philoi_timelapse_prefs_v1';

export const DEFAULT_TIMELAPSE_PREFS: TimelapsePrefs = {
  film: true,
  dim: true,
  facing: 'back',
  firstRunDone: false,
  cameraAsked: false,
};

export async function getTimelapsePrefs(): Promise<TimelapsePrefs> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return DEFAULT_TIMELAPSE_PREFS;
    const parsed = JSON.parse(raw) as Partial<TimelapsePrefs>;
    return {
      film: parsed.film !== false,
      dim: parsed.dim !== false,
      facing: parsed.facing === 'front' ? 'front' : 'back',
      firstRunDone: parsed.firstRunDone === true,
      cameraAsked: parsed.cameraAsked === true,
    };
  } catch {
    return DEFAULT_TIMELAPSE_PREFS;
  }
}

export async function setTimelapsePrefs(patch: Partial<TimelapsePrefs>): Promise<TimelapsePrefs> {
  const next = { ...(await getTimelapsePrefs()), ...patch };
  await AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  return next;
}
