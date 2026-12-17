import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

// Device-local preferences for what the app does to your senses: haptics, and whether the screen
// is allowed to sleep on you mid-session.
//
// This file is the single definition point for these keys. Settings owns them; the lock-in screen
// and the haptic layer (`reward-feedback.ts`) read them. Nothing else should invent its own storage
// key for these, or the toggle in Settings and the behaviour on the device drift apart.
//
// Device-local rather than server-side on purpose. Every one of these is about THIS phone in
// THIS room — whether this display should stay lit. Syncing them to the profile would push a gym
// decision onto a laptop.

const HAPTICS_KEY = 'philoi_reward_haptics_enabled';
const KEEP_AWAKE_KEY = 'philoi_keep_screen_awake';

export type RewardPreferences = {
  haptics: boolean;
  /** Hold the display on for the duration of a lock-in. A sleeping screen stops the flare
   * animations, so this defaults ON (COSMETIC_UI_FIXES §7). */
  keep_screen_awake: boolean;
};

export const DEFAULT_REWARD_PREFERENCES: RewardPreferences = {
  haptics: true,
  keep_screen_awake: true,
};

// In-memory cache, kept in sync with AsyncStorage — the haptic layer reads this synchronously so a
// buzz can land on the same frame instead of gating on an AsyncStorage read every time. The lock-in
// screen reads keep_screen_awake the same way, on the frame the session starts.
let cache: RewardPreferences = { ...DEFAULT_REWARD_PREFERENCES };

// A stored value only overrides the default when it is literally 'false'. Anything else —
// missing key, a value written by an older build, a corrupt entry — resolves to the default,
// which is what "on unless you turned it off" means.
function readBool(raw: string | null | undefined, fallback: boolean): boolean {
  if (raw === null || raw === undefined) return fallback;
  return raw !== 'false';
}

export async function loadRewardPreferences(): Promise<RewardPreferences> {
  const entries = await AsyncStorage.multiGet([HAPTICS_KEY, KEEP_AWAKE_KEY]);
  const stored = Object.fromEntries(entries) as Record<string, string | null>;
  cache = {
    haptics: readBool(stored[HAPTICS_KEY], DEFAULT_REWARD_PREFERENCES.haptics),
    keep_screen_awake: readBool(stored[KEEP_AWAKE_KEY], DEFAULT_REWARD_PREFERENCES.keep_screen_awake),
  };
  return cache;
}

export function getRewardPreferencesSync(): RewardPreferences {
  return cache;
}

export async function setHapticsEnabled(enabled: boolean): Promise<void> {
  cache = { ...cache, haptics: enabled };
  await AsyncStorage.setItem(HAPTICS_KEY, String(enabled));
}

export async function setKeepScreenAwake(enabled: boolean): Promise<void> {
  cache = { ...cache, keep_screen_awake: enabled };
  await AsyncStorage.setItem(KEEP_AWAKE_KEY, String(enabled));
}

/** Gate the lock-in screen's keep-awake hold on this. */
export function isKeepScreenAwakeEnabled(): boolean {
  return cache.keep_screen_awake;
}

/**
 * The keep-awake preference as a hook, re-read whenever the lock-in screen regains focus.
 *
 * Focus is the right invalidation point and not a shortcut: the only way to change this is to walk
 * to Settings and back, so the screen sees the new value the moment the user returns to a session
 * that is still running.
 *
 * Seeds from the cache rather than from `true`. The cache is warmed in _layout on boot and every
 * write goes through it, so by the time any lock-in screen mounts it holds the real value.
 */
export function useKeepScreenAwakePref(): boolean {
  const [enabled, setEnabled] = useState(isKeepScreenAwakeEnabled);

  useFocusEffect(
    useCallback(() => {
      setEnabled(isKeepScreenAwakeEnabled());
    }, []),
  );

  return enabled;
}
