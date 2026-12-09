// Foreground location permission, shared by the v2 Map (hooks/use-device-location) and any opt-in
// step that wants to ask up front (onboarding). Foreground "when in use" ONLY: no background, ever.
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

export type LocationPermissionStatus = 'unavailable' | 'undetermined' | 'denied' | 'granted';

export type LocationPermission = {
  status: LocationPermissionStatus;
  /** false: the OS will not show the dialog again; only Settings can turn it on. */
  canAskAgain: boolean;
};

type PermissionResponse = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };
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

const UNAVAILABLE: LocationPermission = { status: 'unavailable', canAskAgain: false };

function toPermission(r: PermissionResponse): LocationPermission {
  return { status: r.status, canAskAgain: r.canAskAgain };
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
  const L = locationModule();
  if (!L) return Promise.resolve(UNAVAILABLE);
  if (inFlight) return inFlight;
  const p = (async (): Promise<LocationPermission> => {
    try {
      const current = await L.getForegroundPermissionsAsync();
      if (current.status === 'granted' || !current.canAskAgain) return toPermission(current);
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
