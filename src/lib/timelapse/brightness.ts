import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

// TL-1 §2 (T2) · the dim, and getting the user's brightness back no matter how the session ends.
//
// App-level brightness only (expo-brightness setBrightnessAsync) — never the SYSTEM setting, so no
// WRITE_SETTINGS permission and expo-brightness's config plugin is deliberately not registered.
//   • Android: a window override. Restoring = dropping the override (restoreSystemBrightnessAsync),
//     and the OS drops it anyway when the activity dies, so a crash cannot strand it.
//   • iOS: UIScreen brightness, which is DEVICE-WIDE and outlives the app. So the original value is
//     written to storage before dimming and put back on wake / pause / finish / background, and at
//     launch if the app died dimmed (restoreBrightnessOnLaunch, mounted in the root layout).
//
// Deferred require, like every other native module consumer: a build without expo-brightness gets
// a no-op dim (the near-black overlay still covers the screen) instead of a crash.

const KEY = 'philoi_timelapse_brightness_v1';
const DIM_LEVEL = 0.01;

type BrightnessModule = typeof import('expo-brightness');
let cached: BrightnessModule | null | undefined;
function native(): BrightnessModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    cached = require('expo-brightness') as BrightnessModule;
  } catch {
    cached = null;
  }
  return cached;
}

let dimmed = false;

export async function dimScreen(): Promise<void> {
  const b = native();
  if (!b || dimmed) return;
  try {
    // Only record the original once per dim: a second dim must not save the DIMMED level as "original".
    const saved = await AsyncStorage.getItem(KEY);
    if (!saved) {
      const original = await b.getBrightnessAsync();
      await AsyncStorage.setItem(KEY, JSON.stringify({ original }));
    }
    await b.setBrightnessAsync(DIM_LEVEL);
    dimmed = true;
  } catch {
    // A phone that won't dim still films; the overlay is nearly black anyway.
  }
}

export async function restoreScreen(): Promise<void> {
  const b = native();
  if (!b) return;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (Platform.OS === 'android') {
      await b.restoreSystemBrightnessAsync();
    } else if (raw) {
      const { original } = JSON.parse(raw) as { original?: number };
      if (typeof original === 'number') await b.setBrightnessAsync(original);
    }
    await AsyncStorage.removeItem(KEY);
  } catch {
    // Best effort; the launch check tries again.
  } finally {
    dimmed = false;
  }
}

/** At launch: if the app died while dimmed, put the user's brightness back. */
export async function restoreBrightnessOnLaunch(): Promise<void> {
  try {
    if (await AsyncStorage.getItem(KEY)) await restoreScreen();
  } catch {
    // Nothing to do.
  }
}
