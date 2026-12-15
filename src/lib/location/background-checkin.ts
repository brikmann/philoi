import { checkInAt } from '@/lib/api/presence';

import { metresBetween, type PlaceFence } from './geofence';

// PHASE 2 — BACKGROUND GEOFENCING (spec 21 §B). NOT SHIPPED.
//
// Off until Play production access is granted: Google Play reviews ACCESS_BACKGROUND_LOCATION
// separately (declaration + video), and adding it to a closed-test build risks delaying production.
// While BACKGROUND_CHECKIN_ENABLED is false:
//   • nothing here runs, and nothing requires expo-task-manager (it is not installed);
//   • app.config.ts declares no ACCESS_BACKGROUND_LOCATION, no "Always" usage string, and no
//     UIBackgroundModes location.
//
// To turn on (a native build, never OTA): install expo-task-manager, add the background permission +
// NSLocationAlwaysAndWhenInUseUsageDescription + expo-location's isIosBackgroundLocationEnabled in
// app.config.ts, call defineBackgroundCheckInTask() at module scope from the app entry, then flip this.
//
// OS geofences are circles, so a polygon venue registers as its centre + farthest vertex. The OS
// applies its own enter latency (≈20 s+ on iOS), which stands in for the foreground 2-minute dwell.

export const BACKGROUND_CHECKIN_ENABLED = false;
export const BACKGROUND_CHECKIN_TASK = 'philoi-background-checkin';

/** iOS monitors at most 20 regions per app. */
const MAX_REGIONS = 20;

type Region = { identifier: string; latitude: number; longitude: number; radius: number; notifyOnEnter: boolean; notifyOnExit: boolean };
type GeofencingEvent = { eventType: number; region: { identifier?: string } };
type TaskManagerModule = {
  defineTask: (name: string, fn: (body: { data: unknown; error: unknown }) => Promise<void> | void) => void;
  isTaskRegisteredAsync: (name: string) => Promise<boolean>;
};
type BackgroundLocationModule = {
  requestBackgroundPermissionsAsync: () => Promise<{ status: string }>;
  startGeofencingAsync: (task: string, regions: Region[]) => Promise<void>;
  stopGeofencingAsync: (task: string) => Promise<void>;
  GeofencingEventType: { Enter: number; Exit: number };
};

function modules(): { TM: TaskManagerModule; L: BackgroundLocationModule } | null {
  if (!BACKGROUND_CHECKIN_ENABLED) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Phase 2 only; not installed yet
    const TM = require('expo-task-manager') as TaskManagerModule;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const L = require('expo-location') as BackgroundLocationModule;
    return { TM, L };
  } catch {
    return null;
  }
}

/** A venue as an OS circle region. */
export function fenceToRegion(f: PlaceFence): Region {
  let radius = f.radiusM;
  if (f.polygon) {
    for (const [lng, lat] of f.polygon[0]) radius = Math.max(radius, metresBetween(lat, lng, f.lat, f.lng));
  }
  return { identifier: f.id, latitude: f.lat, longitude: f.lng, radius, notifyOnEnter: true, notifyOnExit: true };
}

/** Must run at module scope (app entry) before the OS can deliver a background event. */
export function defineBackgroundCheckInTask(): void {
  const m = modules();
  if (!m) return;
  m.TM.defineTask(BACKGROUND_CHECKIN_TASK, async ({ data, error }) => {
    if (error || !data) return;
    const { eventType, region } = data as GeofencingEvent;
    if (!region?.identifier) return;
    try {
      if (eventType === m.L.GeofencingEventType.Enter) await checkInAt(region.identifier);
      else if (eventType === m.L.GeofencingEventType.Exit) await checkInAt(null);
    } catch {
      // the next foreground run reconciles
    }
  });
}

/** Register the nearest venues with the OS. false = Phase 2 off or "Always" not granted. */
export async function startBackgroundCheckIn(fences: PlaceFence[], near: { lat: number; lng: number }): Promise<boolean> {
  const m = modules();
  if (!m) return false;
  const perm = await m.L.requestBackgroundPermissionsAsync();
  if (perm.status !== 'granted') return false;
  const regions = [...fences]
    .sort((a, b) => metresBetween(near.lat, near.lng, a.lat, a.lng) - metresBetween(near.lat, near.lng, b.lat, b.lng))
    .slice(0, MAX_REGIONS)
    .map(fenceToRegion);
  await m.L.startGeofencingAsync(BACKGROUND_CHECKIN_TASK, regions);
  return true;
}

export async function stopBackgroundCheckIn(): Promise<void> {
  const m = modules();
  if (!m) return;
  if (await m.TM.isTaskRegisteredAsync(BACKGROUND_CHECKIN_TASK)) await m.L.stopGeofencingAsync(BACKGROUND_CHECKIN_TASK);
}
