import type { SecureStoreOptions } from 'expo-secure-store';

// Web stand-in for expo-secure-store: the same three calls the app makes, backed by localStorage.
// A browser has no keychain. localStorage is where the Supabase session itself lives on web, so
// the tokens kept here (calendar, Spotify, Strava, the welcome-back hint) are no less protected
// than the login. Keys are prefixed so they can't collide with supabase-js's own entries.
// Options (keychainAccessible, requireAuthentication, ...) have no web meaning and are ignored.
export type { SecureStoreOptions };

const PREFIX = 'philoi.securestore.';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // Storage blocked (private mode policies, sandboxed iframe): behave like an empty store.
    return null;
  }
}

export async function getItemAsync(key: string, _options?: SecureStoreOptions): Promise<string | null> {
  return storage()?.getItem(PREFIX + key) ?? null;
}

export async function setItemAsync(key: string, value: string, _options?: SecureStoreOptions): Promise<void> {
  storage()?.setItem(PREFIX + key, value);
}

export async function deleteItemAsync(key: string, _options?: SecureStoreOptions): Promise<void> {
  storage()?.removeItem(PREFIX + key);
}
