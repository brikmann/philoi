import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';

// The v2 Map's device location (FIX-E). PRECISE-IN, VENUE-OUT: the fix this hook returns lives in
// component memory only. It centres the map, draws your own "you are here" dot, and is handed to
// set_presence, which snaps it to a campus venue server-side and discards it (0308). Nothing
// persists it and nothing shows it to anyone else.
//
// expo-location is a NATIVE module. It is required lazily, inside try/catch, so that:
//   • a binary built before expo-location was compiled in degrades to 'unavailable' (the Map then
//     reads exactly like a denied permission: places list + manual check-in) instead of crashing;
//   • the bundle still builds before the package is installed. Expo's Metro config sets
//     allowOptionalDependencies, so a require() inside try/catch that does not resolve turns into
//     a runtime throw, not a bundle error.
// Foreground "when in use" only. No background location, ever.

export type LocationStatus = 'unavailable' | 'checking' | 'undetermined' | 'denied' | 'granted';

/** Never persisted, never sent anywhere except set_presence (which discards it). */
export type DeviceFix = { lat: number; lng: number; /** metres, 68% radius */ accuracy: number | null };

type PermissionResponse = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };
type LocationObject = { coords: { latitude: number; longitude: number; accuracy: number | null } };
type Subscription = { remove: () => void };
type LocationModule = {
  getForegroundPermissionsAsync: () => Promise<PermissionResponse>;
  requestForegroundPermissionsAsync: () => Promise<PermissionResponse>;
  watchPositionAsync: (
    options: { accuracy: number; distanceInterval?: number; timeInterval?: number },
    cb: (loc: LocationObject) => void
  ) => Promise<Subscription>;
  Accuracy: { Balanced: number; High: number };
};

let cached: LocationModule | null | undefined;

function locationModule(): LocationModule | null {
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

/** A fix at or under this radius reads as "Precise"; anything wider is "Approximate". */
export const PRECISE_ACCURACY_M = 65;

/**
 * @param active  watch the position only while true (the Map tab is focused). The permission is
 *                asked for the first time `active` is true and the status is still undetermined.
 */
export function useDeviceLocation(active: boolean) {
  const [status, setStatus] = useState<LocationStatus>(() => (locationModule() ? 'checking' : 'unavailable'));
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [fix, setFix] = useState<DeviceFix | null>(null);

  const apply = useCallback((r: PermissionResponse) => {
    setCanAskAgain(r.canAskAgain);
    setStatus(r.status === 'granted' ? 'granted' : r.status === 'denied' ? 'denied' : 'undetermined');
    return r;
  }, []);

  // First focus: read the current grant, and ask once if it has never been answered.
  useEffect(() => {
    const L = locationModule();
    if (!L || !active || status !== 'checking') return;
    let alive = true;
    (async () => {
      try {
        let r = await L.getForegroundPermissionsAsync();
        if (r.status === 'undetermined' && r.canAskAgain) r = await L.requestForegroundPermissionsAsync();
        if (alive) apply(r);
      } catch {
        if (alive) setStatus('unavailable');
      }
    })();
    return () => {
      alive = false;
    };
  }, [active, status, apply]);

  // Watch while focused + granted. Balanced accuracy is building-level, which is all a venue snap
  // needs; 15 m between updates keeps the dot honest without burning battery.
  useEffect(() => {
    const L = locationModule();
    if (!L || !active || status !== 'granted') return;
    let alive = true;
    let sub: Subscription | null = null;
    L.watchPositionAsync({ accuracy: L.Accuracy.Balanced, distanceInterval: 15, timeInterval: 10_000 }, (loc) => {
      if (!alive) return;
      setFix({ lat: loc.coords.latitude, lng: loc.coords.longitude, accuracy: loc.coords.accuracy ?? null });
    })
      .then((s) => {
        if (alive) sub = s;
        else s.remove();
      })
      .catch(() => {
        if (alive) setFix(null);
      });
    return () => {
      alive = false;
      sub?.remove();
    };
  }, [active, status]);

  /** The "Turn on location" button: ask again if the OS still lets us, otherwise open Settings. */
  const request = useCallback(async () => {
    const L = locationModule();
    if (!L) return;
    if (!canAskAgain) {
      await Linking.openSettings().catch(() => {});
      return;
    }
    try {
      apply(await L.requestForegroundPermissionsAsync());
    } catch {
      setStatus('unavailable');
    }
  }, [apply, canAskAgain]);

  /** Re-read the grant (coming back from Settings). */
  const recheck = useCallback(async () => {
    const L = locationModule();
    if (!L) return;
    try {
      apply(await L.getForegroundPermissionsAsync());
    } catch {
      // keep what we had
    }
  }, [apply]);

  return { status, fix: status === 'granted' ? fix : null, canAskAgain, request, recheck };
}
