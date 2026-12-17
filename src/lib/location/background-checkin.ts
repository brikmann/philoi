import { Platform } from 'react-native';

// BACKGROUND AUTO CHECK-IN (spec 21 §B, Phase 2). ON since 2026-12-15 (Noah: "it should be tracking
// via GPS the entire time and auto update when you arrive. Nobody would need to open the app").
//
// How: expo-location's background location updates (an Android foreground service with its own
// "Auto check-in is on" notification; iOS UIBackgroundModes location) deliver fixes to a TaskManager
// task, which feeds the SAME dwell/exit machine the foreground engine uses (engine.ts
// ingestBackgroundFixes). Not OS geofences: they are circles with a ~100 m practical floor and
// minutes of latency, and Peters and Lazaridis are 190 m apart.
//
// This file only talks to the native modules. The task itself is defined in background-task.ts,
// which the app entry (index.js) imports before expo-router, so the OS can wake a killed app into it.
//
// Privacy: the raw fix never leaves the phone for check-in (set_presence takes a venue id), exactly
// as in the foreground. Ghost mode, sign-out and revoking "Allow all the time" all stop the service.
//
// Store review: ACCESS_BACKGROUND_LOCATION needs Play Console's location-permissions declaration
// (with a video) before a production release; iOS "Always" needs an App Review justification.

export const BACKGROUND_CHECKIN_TASK = 'philoi-background-checkin';

/**
 * How often the background service asks for a fix (Android). The 2-minute dwell completes on the first
 * fix after it, so ~2:00–2:20 from walking in to checked in; iOS reports by distance instead, and the
 * engine wakes itself when a clock is due (engine.ts scheduleClockCheck).
 */
const BG_INTERVAL_MS = 20_000;

type PermissionResponse = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };
type TaskManagerModule = {
  defineTask: (name: string, fn: (body: { data: unknown; error: unknown }) => Promise<void> | void) => void;
  isTaskDefined: (name: string) => boolean;
};
type BackgroundLocationModule = {
  getBackgroundPermissionsAsync: () => Promise<PermissionResponse>;
  requestBackgroundPermissionsAsync: () => Promise<PermissionResponse>;
  startLocationUpdatesAsync: (task: string, options: Record<string, unknown>) => Promise<void>;
  stopLocationUpdatesAsync: (task: string) => Promise<void>;
  hasStartedLocationUpdatesAsync: (task: string) => Promise<boolean>;
  Accuracy: { High: number };
  ActivityType: { Other: number };
};

let cachedTM: TaskManagerModule | null | undefined;
let cachedL: BackgroundLocationModule | null | undefined;

/** expo-task-manager, or null in a binary built before it was added (the feature is then just off). */
export function taskManagerModule(): TaskManagerModule | null {
  if (cachedTM !== undefined) return cachedTM;
  if (Platform.OS === 'web') return (cachedTM = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const TM = require('expo-task-manager') as TaskManagerModule;
    cachedTM = typeof TM?.defineTask === 'function' ? TM : null;
  } catch {
    cachedTM = null;
  }
  return cachedTM;
}

function bgLocation(): BackgroundLocationModule | null {
  if (cachedL !== undefined) return cachedL;
  if (!taskManagerModule()) return (cachedL = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const L = require('expo-location') as BackgroundLocationModule;
    cachedL = typeof L?.startLocationUpdatesAsync === 'function' ? L : null;
  } catch {
    cachedL = null;
  }
  return cachedL;
}

export type BackgroundPermission = { status: 'unavailable' | 'undetermined' | 'denied' | 'granted'; canAskAgain: boolean };

/** "Allow all the time" (Android) / "Always" (iOS). Never prompts, never throws. */
export async function getBackgroundLocationPermission(): Promise<BackgroundPermission> {
  const L = bgLocation();
  if (!L) return { status: 'unavailable', canAskAgain: false };
  try {
    const r = await L.getBackgroundPermissionsAsync();
    return { status: r.status, canAskAgain: r.canAskAgain };
  } catch {
    return { status: 'unavailable', canAskAgain: false };
  }
}

/**
 * Ask for background location. Foreground must already be granted. Android 11+ cannot show this as a
 * dialog: the OS opens the app's location settings page, where the user picks "Allow all the time".
 * Call only after the in-app disclosure (Play's "prominent disclosure" rule). Never throws.
 */
export async function requestBackgroundLocationPermission(): Promise<BackgroundPermission> {
  const L = bgLocation();
  if (!L) return { status: 'unavailable', canAskAgain: false };
  try {
    const r = await L.requestBackgroundPermissionsAsync();
    return { status: r.status, canAskAgain: r.canAskAgain };
  } catch {
    return getBackgroundLocationPermission();
  }
}

/**
 * Start the background service. Call only while the app is in the FOREGROUND: Android 12+ refuses to
 * start a foreground service from the background. Idempotent. false = not started.
 */
export async function startBackgroundCheckIn(): Promise<boolean> {
  const L = bgLocation();
  if (!L || !taskManagerModule()?.isTaskDefined(BACKGROUND_CHECKIN_TASK)) return false;
  try {
    if (await L.hasStartedLocationUpdatesAsync(BACKGROUND_CHECKIN_TASK)) return true;
    await L.startLocationUpdatesAsync(BACKGROUND_CHECKIN_TASK, {
      accuracy: L.Accuracy.High,
      // Android: time-gated, distance 0 — a phone sitting still in the library must still report, or
      // its presence lapses (30 min) and a sharper indoor fix never replaces a coarse first one.
      timeInterval: BG_INTERVAL_MS,
      // iOS ignores timeInterval; a distance filter is what keeps it from reporting every second.
      distanceInterval: Platform.OS === 'ios' ? 10 : 0,
      pausesUpdatesAutomatically: false,
      activityType: L.ActivityType.Other,
      showsBackgroundLocationIndicator: false,
      foregroundService: {
        notificationTitle: 'Auto check-in is on',
        notificationBody: 'Philoi checks you in to campus spots as you arrive. Ghost mode turns this off.',
        notificationColor: '#FF7A3D',
        killServiceOnDestroy: false,
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Stop the background service (and its notification). Safe from anywhere, including the task. */
export async function stopBackgroundCheckIn(): Promise<void> {
  const L = bgLocation();
  if (!L) return;
  try {
    if (await L.hasStartedLocationUpdatesAsync(BACKGROUND_CHECKIN_TASK)) await L.stopLocationUpdatesAsync(BACKGROUND_CHECKIN_TASK);
  } catch {
    // already stopped
  }
}
