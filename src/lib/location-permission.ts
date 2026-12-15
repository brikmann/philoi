// Foreground location permission, shared by the v2 Map (hooks/use-device-location) and any opt-in
// step that wants to ask up front (onboarding). Foreground "when in use" only; the background
// ("all the time") grant for auto check-in lives in location/background-checkin.ts.
//
// expo-location is a NATIVE module. It is required lazily, inside try/catch, so that:
//   • a binary built before expo-location was compiled in degrades to 'unavailable' (the Map then
//     reads exactly like a denied permission: places list + manual check-in) instead of crashing;
//   • the bundle still builds before the package is installed. Expo's Metro config sets
//     allowOptionalDependencies, so a require() inside try/catch that does not resolve turns into
//     a runtime throw, not a bundle error.
//
// ONE REQUEST AT A TIME. On Android, expo-modules-core's PermissionsService THROWS ("Another
// permissions request is in progress") if a second request starts while the system dialog is still
// up. The Map's first-focus effect can re-run while the dialog is showing (focus/verified flips), and
// onboarding may ask too, so every caller here shares the one in-flight request instead of racing it.
// That throw used to land in the Map's catch and park the status at 'unavailable' for the session:
// no automatic location, and a chip that could not be tapped.

import { Platform } from 'react-native';

export type LocationPermissionStatus = 'unavailable' | 'undetermined' | 'denied' | 'granted';

export type LocationPermission = {
  status: LocationPermissionStatus;
  /** false: the OS will not show the dialog again; only Settings can turn it on. */
  canAskAgain: boolean;
  /**
   * false: granted, but only APPROXIMATE (Android 12+ "Approximate", iOS 14+ Precise Location off).
   * Those fixes are blurred to ~1–3 km, so the dot lands blocks away and no venue (25–100 m) can
   * ever check you in. expo-location still reports status 'granted' for them.
   */
  precise: boolean;
};

type PermissionResponse = {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
  android?: { accuracy?: 'fine' | 'coarse' | 'none' };
  ios?: { accuracy?: 'full' | 'reduced' };
};
export type LocationObject = { coords: { latitude: number; longitude: number; accuracy: number | null } };
type Subscription = { remove: () => void };
export type LocationModule = {
  getForegroundPermissionsAsync: () => Promise<PermissionResponse>;
  requestForegroundPermissionsAsync: () => Promise<PermissionResponse>;
  getLastKnownPositionAsync: (options?: { maxAge?: number; requiredAccuracy?: number }) => Promise<LocationObject | null>;
  watchPositionAsync: (
    options: { accuracy: number; distanceInterval?: number; timeInterval?: number },
    cb: (loc: LocationObject) => void
  ) => Promise<Subscription>;
  Accuracy: { Balanced: number; High: number };
};

let cached: LocationModule | null | undefined;

/** expo-location, or null when this binary doesn't have it. */
export function locationModule(): LocationModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, see header
    const mod = require('expo-location') as LocationModule;
    cached = typeof mod?.requestForegroundPermissionsAsync === 'function' ? mod : null;
  } catch {
    cached = null;
  }
  return cached;
}

const UNAVAILABLE: LocationPermission = { status: 'unavailable', canAskAgain: false, precise: true };

function toPermission(r: PermissionResponse): LocationPermission {
  const approximate = r.android?.accuracy === 'coarse' || r.ios?.accuracy === 'reduced';
  return { status: r.status, canAskAgain: r.canAskAgain, precise: !(r.status === 'granted' && approximate) };
}

let inFlight: Promise<LocationPermission> | null = null;

/** True while the system permission dialog is (or may be) on screen. */
export function isLocationRequestInFlight(): boolean {
  return inFlight != null;
}

/** Read the current foreground grant without prompting. Never throws. */
export async function getForegroundLocationPermission(): Promise<LocationPermission> {
  const L = locationModule();
  if (!L) return UNAVAILABLE;
  // A dialog is up: its answer is the one that matters, and reading now would report 'undetermined'.
  if (inFlight) return inFlight;
  try {
    return toPermission(await L.getForegroundPermissionsAsync());
  } catch {
    return UNAVAILABLE;
  }
}

/**
 * Ask for foreground ("while using the app") location. Never throws.
 *
 * - Already granted: resolves immediately, no dialog.
 * - Undetermined, or denied but the OS still allows asking: shows the system dialog once and
 *   resolves with the answer. Concurrent callers share the same dialog.
 * - Denied for good (`canAskAgain: false`): resolves without a dialog; send the user to Settings
 *   (Linking.openSettings()) if you need it on.
 * - No expo-location in this binary: `{ status: 'unavailable' }`.
 */
export function requestForegroundLocationPermission(): Promise<LocationPermission> {
  return requestPermission(false);
}

/**
 * Granted but approximate: ask Android 12+ to upgrade to precise (the system's "Change to precise
 * location?" dialog). Re-requesting FINE while only COARSE is held is how Android offers it. iOS has
 * no in-app upgrade through expo-location (Settings → Precise Location), so there this only re-reads.
 * Never throws; the OS may also decline silently after repeated refusals (the result stays approximate).
 */
export function requestPreciseLocationPermission(): Promise<LocationPermission> {
  return requestPermission(true);
}

function requestPermission(upgradeApproximate: boolean): Promise<LocationPermission> {
  const L = locationModule();
  if (!L) return Promise.resolve(UNAVAILABLE);
  if (inFlight) return inFlight;
  const p = (async (): Promise<LocationPermission> => {
    try {
      const current = await L.getForegroundPermissionsAsync();
      const upgrade = upgradeApproximate && Platform.OS === 'android' && !toPermission(current).precise;
      if ((current.status === 'granted' && !upgrade) || !current.canAskAgain) return toPermission(current);
      return toPermission(await L.requestForegroundPermissionsAsync());
    } catch {
      // A failed request is not "no location module": re-read what the OS actually has.
      try {
        return toPermission(await L.getForegroundPermissionsAsync());
      } catch {
        return UNAVAILABLE;
      }
    }
  })();
  inFlight = p;
  p.finally(() => {
    if (inFlight === p) inFlight = null;
  });
  return p;
}
