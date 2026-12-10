import { Platform } from 'react-native';

import { FITNESS_SYNC_ENABLED } from '@/constants/feature-flags';

const STEPS = 'Steps';
const SLEEP_SESSION = 'SleepSession';

// Google Health Connect — device-verified steps on Android (PHILOI_UI_SPEC.md §17). READ-ONLY:
// every permission requested below is `{ accessType: 'read' }`, never 'write' — same guarantee
// as src/lib/healthkit.ts's iOS counterpart.
//
// The native module (react-native-health-connect) isn't compiled into any build until the EAS
// dev-client rebuild ships (see FITNESS_SYNC_ENABLED) — every export here is guarded on
// isHealthConnectSupported() first and `require()`s the module lazily inside the guarded path,
// never at the top of this file, so importing this file is always safe even on iOS or an old
// binary that doesn't have the native code at all.
export function isHealthConnectSupported(): boolean {
  return Platform.OS === 'android' && FITNESS_SYNC_ENABLED;
}

// eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy-load, see file header
const healthConnect = () => require('react-native-health-connect') as typeof import('react-native-health-connect');

// Every Health Connect client call requires initialize() first, and it is NOT implied by having
// been granted permission in some earlier app session — permission persists across launches, the
// client's initialized state does not. Memoized on the promise so concurrent callers share one
// init and repeat calls are free; reset on failure so a transient error doesn't poison every
// later call with a permanently-rejected promise.
let initPromise: Promise<unknown> | null = null;
function ensureInitialized(): Promise<unknown> {
  if (!initPromise) {
    initPromise = healthConnect()
      .initialize()
      .catch((e) => {
        initPromise = null;
        throw e;
      });
  }
  return initPromise;
}

/** Why Health Connect isn't usable, when it isn't — 'unsupported' (wrong platform or the flag is
 * off), 'not_installed' (Android 13 and below, where it's a Play Store app), 'needs_update' (it's
 * there but too old). Distinguished because these need genuinely different things from the user
 * and collapsing them to a bare false is what made this failure invisible: the connect flow
 * reported the same "Could not connect" whether Health Connect was missing, stale, or fine. */
export type HealthConnectAvailability = 'available' | 'unsupported' | 'not_installed' | 'needs_update';

export async function getHealthConnectAvailability(): Promise<HealthConnectAvailability> {
  if (!isHealthConnectSupported()) return 'unsupported';
  const hc = healthConnect();
  const status = await hc.getSdkStatus();
  if (status === hc.SdkAvailabilityStatus.SDK_AVAILABLE) return 'available';
  if (status === hc.SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return 'needs_update';
  return 'not_installed';
}

/** Health Connect is native on Android 14+ but an installable Play Store app on older versions
 * — this never throws for "not installed," it just reports unavailable so the caller can fall
 * back to manual entry (§18 — never gate participation on this being present). */
export async function isHealthConnectAvailable(): Promise<boolean> {
  return (await getHealthConnectAvailability()) === 'available';
}

/** Requests read-only step-count access. Unlike HealthKit, Health Connect's permission API
 * reliably reports what was actually granted (no read-privacy obscuring), so the return value
 * here means what it says. */
export async function requestStepsAuthorization(): Promise<boolean> {
  // Throws rather than returning false for the two states the user can actually DO something
  // about — the caller turns these into a real message instead of the generic "not available
  // right now" that made a missing Health Connect app indistinguishable from a denied prompt.
  const availability = await getHealthConnectAvailability();
  if (availability === 'not_installed') {
    throw new Error('Health Connect isn’t set up on this phone. Install it from the Play Store, then try again.');
  }
  if (availability === 'needs_update') {
    throw new Error('Health Connect needs updating before Philoi can read your steps. Update it in the Play Store, then try again.');
  }
  if (availability !== 'available') return false;

  const hc = healthConnect();
  await ensureInitialized();
  const granted = await hc.requestPermission([{ accessType: 'read', recordType: STEPS }]);
  return granted.some((p) => p.recordType === STEPS && p.accessType === 'read');
}

/** Total steps in [startDate, endDate], aggregated on-device by Health Connect itself — the app
 * only ever sees this one number, never the underlying records. */
export async function getStepsBetween(startDate: Date, endDate: Date): Promise<number> {
  if (!isHealthConnectSupported()) return 0;
  const hc = healthConnect();
  // Not just in the permission path: this runs on its own on a later launch (a steps challenge
  // syncing against a permission granted days ago), where nothing else would have initialized.
  await ensureInitialized();
  const result = await hc.aggregateRecord({
    recordType: STEPS,
    timeRangeFilter: { operator: 'between', startTime: startDate.toISOString(), endTime: endDate.toISOString() },
  });
  return result.COUNT_TOTAL ?? 0;
}

/** Read-only sleep access. Separate from steps so a steps goal never asks for sleep. */
export async function requestSleepAuthorization(): Promise<boolean> {
  const availability = await getHealthConnectAvailability();
  if (availability === 'not_installed') {
    throw new Error('Health Connect isn’t set up on this phone. Install it from the Play Store, then try again.');
  }
  if (availability === 'needs_update') {
    throw new Error('Health Connect needs updating before Philoi can read your sleep. Update it in the Play Store, then try again.');
  }
  if (availability !== 'available') return false;

  const hc = healthConnect();
  await ensureInitialized();
  const granted = await hc.requestPermission([{ accessType: 'read', recordType: SLEEP_SESSION }]);
  return granted.some((p) => p.recordType === SLEEP_SESSION && p.accessType === 'read');
}

/**
 * Total hours asleep in [startDate, endDate], aggregated on-device by Health Connect itself.
 *
 * Unlike HealthKit this needs no stage filtering — Health Connect's SLEEP_DURATION_TOTAL already
 * excludes awake periods within a session, so the app gets one number and never sees the stages.
 */
export async function getSleepHoursBetween(startDate: Date, endDate: Date): Promise<number> {
  if (!isHealthConnectSupported()) return 0;
  const hc = healthConnect();
  await ensureInitialized();
  const result = await hc.aggregateRecord({
    recordType: SLEEP_SESSION,
    timeRangeFilter: { operator: 'between', startTime: startDate.toISOString(), endTime: endDate.toISOString() },
  });
  // Returned as an ISO-8601 duration string in some versions and as seconds in others; both are
  // handled rather than guessing, since a wrong unit here is a 3600x error in a user's goal.
  const total = (result as { SLEEP_DURATION_TOTAL?: number | string }).SLEEP_DURATION_TOTAL;
  if (total == null) return 0;
  if (typeof total === 'number') return total / 3600;
  const match = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(total);
  if (!match) return 0;
  return Number(match[1] ?? 0) + Number(match[2] ?? 0) / 60 + Number(match[3] ?? 0) / 3600;
}

/**
 * Whether the OS currently grants Philoi read access to a record type — the TRUE state, asked of
 * Health Connect itself rather than of Philoi's own record of having asked once.
 *
 * 🐛 THIS IS WHAT "RECONNECT DOES NOTHING" WAS MISSING. Philoi stored one local boolean
 * ('philoi_fitness_connected', use-fitness-connection.ts) meaning "we ran the connect flow on this
 * device", and every auto-track decision read THAT instead of the grant. The two drift constantly
 * and in both directions:
 *
 *   · the user revokes steps in Health Connect's own settings → the flag still says connected, so
 *     the app keeps claiming "⚡ Auto" over a goal nothing is filling;
 *   · the grant is live but the flag is missing — a reinstall, a restore to a new device, cleared
 *     app storage, or simply a second component that never re-read it — so the app demands a
 *     "reconnect" for permission it already has, and the sync gate in use-my-challenges stays shut.
 *
 * Unlike HealthKit, Health Connect reports read grants honestly (see requestStepsAuthorization),
 * so on Android there is no reason to guess. Returns false rather than throwing when Health
 * Connect is missing or stale — a caller asking "is this on?" wants an answer, not an error.
 */
async function hasReadPermission(recordType: string): Promise<boolean> {
  if (!isHealthConnectSupported()) return false;
  try {
    if ((await getHealthConnectAvailability()) !== 'available') return false;
    const hc = healthConnect();
    await ensureInitialized();
    const granted = await hc.getGrantedPermissions();
    return granted.some(
      (p) => (p as { recordType?: string }).recordType === recordType && (p as { accessType?: string }).accessType === 'read'
    );
  } catch {
    // Best-effort, like every other read in this file (§18 — a sync must never gate participation).
    return false;
  }
}

export function hasStepsPermission(): Promise<boolean> {
  return hasReadPermission(STEPS);
}

export function hasSleepPermission(): Promise<boolean> {
  return hasReadPermission(SLEEP_SESSION);
}

/** Opens Health Connect's own page for Philoi's access ("Manage in Health Connect", mock 26), where
 * the user can see and revoke each permission. Falls back to Health Connect's main settings on an
 * install too old for the per-app page. Returns false where Health Connect isn't usable. */
export function openHealthConnectManager(): boolean {
  if (!isHealthConnectSupported()) return false;
  try {
    healthConnect().openHealthConnectDataManagement();
    return true;
  } catch {
    try {
      healthConnect().openHealthConnectSettings();
      return true;
    } catch {
      return false;
    }
  }
}

const EXERCISE_SESSION = 'ExerciseSession';

/** A workout as the Health detail screen and the lock-in import see it (CORE-1 §E.23). */
export type DeviceWorkout = {
  id: string;
  kind: 'cardio' | 'strength' | 'other';
  title: string;
  startedAt: Date;
  durationSeconds: number;
  distanceM: number | null;
};

// ExerciseType values (react-native-health-connect constants). Cardio and strength are the two kinds
// a lock-in can be; everything else is shown but never imported.
const HC_CARDIO: Record<number, string> = { 56: 'Run', 57: 'Run', 79: 'Walk', 8: 'Ride', 9: 'Ride', 37: 'Hike' };
const HC_STRENGTH: Record<number, string> = { 70: 'Strength workout', 81: 'Strength workout', 36: 'HIIT' };

/** Read-only exercise access (READ_EXERCISE is already declared in app.config.ts). */
export async function requestWorkoutAuthorization(): Promise<boolean> {
  if ((await getHealthConnectAvailability()) !== 'available') return false;
  const hc = healthConnect();
  await ensureInitialized();
  const granted = await hc.requestPermission([{ accessType: 'read', recordType: EXERCISE_SESSION }]);
  return granted.some((p) => p.recordType === EXERCISE_SESSION && p.accessType === 'read');
}

export function hasWorkoutPermission(): Promise<boolean> {
  return hasReadPermission(EXERCISE_SESSION);
}

/** Exercise sessions that STARTED in [startDate, endDate]. Strava's own copies are skipped here
 * (Strava writes to Health Connect too); the server's ±10-minute rule catches the rest. */
export async function getWorkoutsBetween(startDate: Date, endDate: Date): Promise<DeviceWorkout[]> {
  if (!isHealthConnectSupported()) return [];
  if (!(await hasWorkoutPermission())) return [];
  const hc = healthConnect();
  await ensureInitialized();
  const result = await hc.readRecords(EXERCISE_SESSION, {
    timeRangeFilter: { operator: 'between', startTime: startDate.toISOString(), endTime: endDate.toISOString() },
  });
  return (result.records ?? [])
    .filter((r) => !/strava/i.test(r.metadata?.dataOrigin ?? ''))
    .map((r) => {
      const kind: DeviceWorkout['kind'] = HC_CARDIO[r.exerciseType] ? 'cardio' : HC_STRENGTH[r.exerciseType] ? 'strength' : 'other';
      const start = new Date(r.startTime);
      const end = new Date(r.endTime);
      return {
        id: r.metadata?.id ?? `${r.startTime}-${r.exerciseType}`,
        kind,
        title: r.title?.trim() || HC_CARDIO[r.exerciseType] || HC_STRENGTH[r.exerciseType] || 'Workout',
        startedAt: start,
        durationSeconds: Math.max(0, Math.round((end.getTime() - start.getTime()) / 1000)),
        distanceM: null,
      };
    });
}
