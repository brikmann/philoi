import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';

import {
  getForegroundLocationPermission,
  isLocationRequestInFlight,
  locationModule,
  requestForegroundLocationPermission,
  type LocationObject,
  type LocationPermission,
} from '@/lib/location-permission';

// The v2 Map's device location (FIX-E). PRECISE-IN, VENUE-OUT: the fix this hook returns lives in
// component memory only. It centres the map, draws your own "you are here" dot, and is handed to
// set_presence, which snaps it to a campus venue server-side and discards it (0308). Nothing
// persists it and nothing shows it to anyone else.
//
// The permission plumbing (lazy native require, one shared in-flight request) lives in
// lib/location-permission so onboarding can ask with the same code. Foreground "when in use" only.

export type LocationStatus = 'unavailable' | 'checking' | 'undetermined' | 'denied' | 'granted';

/** Never persisted, never sent anywhere except set_presence (which discards it). */
export type DeviceFix = { lat: number; lng: number; /** metres, 68% radius */ accuracy: number | null };

/** A fix at or under this radius reads as "Precise"; anything wider is "Approximate". */
export const PRECISE_ACCURACY_M = 65;

/** A last-known position younger than this seeds the map before the first watch update lands. */
const LAST_KNOWN_MAX_AGE_MS = 5 * 60_000;

function toFix(loc: LocationObject): DeviceFix {
  return { lat: loc.coords.latitude, lng: loc.coords.longitude, accuracy: loc.coords.accuracy ?? null };
}

/**
 * @param active  watch the position only while true (the Map tab is focused). The permission is
 *                asked for the first time `active` is true and the status is still undetermined.
 */
export function useDeviceLocation(active: boolean) {
  const [status, setStatus] = useState<LocationStatus>(() => (locationModule() ? 'checking' : 'unavailable'));
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [fix, setFix] = useState<DeviceFix | null>(null);

  const apply = useCallback((r: LocationPermission) => {
    setCanAskAgain(r.canAskAgain);
    setStatus(r.status);
    return r;
  }, []);

  // First focus: read the current grant, and ask once if it has never been answered. If this effect
  // is torn down mid-dialog (focus or verification flipped), the re-run awaits the SAME request
  // instead of starting a second one, so the answer is never dropped.
  useEffect(() => {
    if (!active || status !== 'checking') return;
    let alive = true;
    (async () => {
      let r = await getForegroundLocationPermission();
      if (r.status === 'undetermined' && r.canAskAgain) r = await requestForegroundLocationPermission();
      if (alive) apply(r);
    })();
    return () => {
      alive = false;
    };
  }, [active, status, apply]);

  // Watch while focused + granted. A recent last-known position lands first so the map centres on
  // you straight away (Android's first watch update can take seconds indoors). High, not Balanced:
  // Android's Balanced never turns on GPS and reports 40–100 m+, wider than most venues (19–60 m), so
  // the composer's auto-tag picked the neighbouring spot. No distance filter: Android drops updates
  // closer than it to the last one delivered, so a sharper fix for a still phone never arrived. The
  // composer is the only caller and watches only while it is still detecting, so the cost is brief.
  useEffect(() => {
    const L = locationModule();
    if (!L || !active || status !== 'granted') return;
    let alive = true;
    let gotLive = false;
    let sub: { remove: () => void } | null = null;
    L.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS })
      .then((loc) => {
        if (alive && loc && !gotLive) setFix(toFix(loc));
      })
      .catch(() => {});
    L.watchPositionAsync({ accuracy: L.Accuracy.High, distanceInterval: 0, timeInterval: 5_000 }, (loc) => {
      if (!alive) return;
      gotLive = true;
      setFix(toFix(loc));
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
    if (!locationModule()) return;
    if (!canAskAgain) {
      await Linking.openSettings().catch(() => {});
      return;
    }
    apply(await requestForegroundLocationPermission());
  }, [apply, canAskAgain]);

  /** Re-read the grant (coming back from Settings). Skipped while a dialog is up: Android pauses
   *  the activity for it, and reading on that resume would report 'undetermined' over the answer.
   *  An 'undetermined' read is never applied either: the Map tab stays mounted from launch, so an
   *  app resume before its first focus used to flip 'checking' to 'undetermined' and the first-open
   *  ask never ran (location then needed a tap). Leaving it alone keeps that ask armed. */
  const recheck = useCallback(async () => {
    if (!locationModule() || isLocationRequestInFlight()) return;
    const r = await getForegroundLocationPermission();
    if (r.status === 'unavailable' || r.status === 'undetermined') return;
    apply(r);
  }, [apply]);

  return { status, fix: status === 'granted' ? fix : null, canAskAgain, request, recheck };
}
