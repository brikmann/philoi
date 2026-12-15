import AsyncStorage from '@react-native-async-storage/async-storage';

import { normalizeTimelapsePrefs, TIMELAPSE_PREFS_VERSION, type TimelapsePrefs } from '@/lib/timelapse/prefs-model';

// TL-1 §1 / T7 · device-local timelapse settings. On this phone only, like the story-sticker prefs:
// the camera, the frames and the clips all live here, so the switches that govern them do too.
// The fields, their defaults and the v1→v2 front-camera migration are in prefs-model.ts.

export { DEFAULT_TIMELAPSE_PREFS, type CameraFacing, type TimelapsePrefs } from '@/lib/timelapse/prefs-model';

// Same key as v1: the blob carries its own `v`, so film/dim/firstRun/cameraAsked survive the bump.
const KEY = 'philoi_timelapse_prefs_v1';

export async function getTimelapsePrefs(): Promise<TimelapsePrefs> {
  try {
    return normalizeTimelapsePrefs(await AsyncStorage.getItem(KEY));
  } catch {
    return normalizeTimelapsePrefs(null);
  }
}

export async function setTimelapsePrefs(patch: Partial<TimelapsePrefs>): Promise<TimelapsePrefs> {
  const next = { ...(await getTimelapsePrefs()), ...patch, v: TIMELAPSE_PREFS_VERSION };
  await AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  return next;
}
