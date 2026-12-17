import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform, type AppStateStatus } from 'react-native';

import { getMyLocationSharing, SHARING_OFF, updateMyLiveLocation, type MyLocationSharing } from '@/lib/api/live-location';
import { checkInAt, fetchMyPresence, setPresenceVisibility, touchPlacePresence, type PresenceVisibility } from '@/lib/api/presence';
import {
  getForegroundLocationPermission,
  isLocationRequestInFlight,
  locationModule,
  requestForegroundLocationPermission,
  requestPreciseLocationPermission,
  type LocationObject,
  type LocationPermission,
} from '@/lib/location-permission';
import { supabase } from '@/lib/supabase';

import {
  getBackgroundLocationPermission,
  requestBackgroundLocationPermission,
  startBackgroundCheckIn,
  stopBackgroundCheckIn,
  type BackgroundPermission,
} from './background-checkin';
import { adopt, INITIAL_CHECKIN_STATE, nextDue, pause, step, type CheckInState } from './checkin-machine';
import { sampleFor, type PlaceFence } from './geofence';
import { fetchPlaceFences } from './place-fences';

// THE FOREGROUND LOCATION ENGINE (spec 21 §B + §C). One module-level singleton, so there is exactly
// one GPS watcher however many screens read it:
//
//   • auto check-in: feeds the dwell/exit machine (checkin-machine.ts) and calls set_presence
//   • live sharing:  posts my position via update_my_live_location every ~30 s while I'm sharing
//   • the Map:       my own dot, re-centre/follow, the "You're at {place}" chip
//
// The watcher runs while the app is in the FOREGROUND and the user is signed in + campus-verified.
// With "Allow all the time" granted, the background service (background-checkin.ts) keeps feeding
// the same machine after the app closes, through ingestBackgroundFixes: the machine's clocks then
// carry across backgrounding, and its state is saved to disk so a killed app can pick it back up.
// Without it, backgrounding stops the watcher and pauses the machine (no clock may span a gap we
// didn't observe). Resuming re-reads the server's presence either way.
// Ghost mode (presence.visibility 'off') pauses check-in AND live posting, and stops the service.
//
// Where it's hosted: useLocationEngineHost() — mounted by the Map screen, and meant to be mounted
// once app-wide (AutoCheckInHost) so check-in works on every tab.
//
// PRIVACY. The raw fix lives in this module's memory only. It goes to set_presence never (we send a
// venue id), and to update_my_live_location only while the user has chosen to share.

export type LocationStatus = 'unavailable' | 'checking' | 'undetermined' | 'denied' | 'granted';
export type DeviceFix = { lat: number; lng: number; accuracy: number | null; at: number };
/** "Allow all the time": the OS grant, and whether the background service is running. */
export type BackgroundState = { status: BackgroundPermission['status'] | 'checking'; canAskAgain: boolean; running: boolean };
/** What the background task hands us (expo-location's LocationObject). */
export type BackgroundFix = { timestamp: number; coords: { latitude: number; longitude: number; accuracy: number | null } };

export type EngineSnapshot = {
  status: LocationStatus;
  canAskAgain: boolean;
  /** false: granted but APPROXIMATE (blurred to km); the Map asks for precise. See location-permission. */
  precise: boolean;
  fix: DeviceFix | null;
  /** The venue I'm checked in at (auto or adopted from the server), with its name for the chip. */
  checkedIn: { id: string; name: string } | null;
  visibility: PresenceVisibility;
  ghost: boolean;
  sharing: MyLocationSharing;
  fences: PlaceFence[];
  background: BackgroundState;
};

/** Re-evaluate the last fix this often (a stationary phone sends no updates, but dwell time passes). */
const TICK_MS = 20_000;
/** Post my live position this often while sharing. */
const LIVE_POST_MS = 30_000;
/** Re-read venue boundaries on resume when older than this. */
const FENCES_TTL_MS = 60 * 60_000;
const PREV_VISIBILITY_KEY = 'philoi.ghost.prevVisibility';
/** A last-known fix wider than this never seeds the map (it's a cell tower, not a building). */
const SEED_MAX_ACCURACY_M = 100;
/** While checked in from the background, keep the place live (presence lapses 30 min untouched). */
const BG_TOUCH_MS = 5 * 60_000;
/** What a killed app needs to resume checking in: whose it is, the machine, ghost. */
const BG_STATE_KEY = 'philoi.location.bg.state.v1';
const BG_FENCES_KEY = 'philoi.location.bg.fences.v1';

let snap: EngineSnapshot = {
  status: locationModule() ? 'checking' : 'unavailable',
  canAskAgain: true,
  precise: true,
  fix: null,
  checkedIn: null,
  visibility: 'campus',
  ghost: false,
  sharing: SHARING_OFF,
  fences: [],
  background: { status: 'checking', canAskAgain: true, running: false },
};
const listeners = new Set<() => void>();

function set(patch: Partial<EngineSnapshot>) {
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function getLocationEngineSnapshot(): EngineSnapshot {
  return snap;
}

/** The engine's state, for any screen. Does not start anything: see useLocationEngineHost. */
export function useLocationEngine(): EngineSnapshot {
  return useSyncExternalStore(subscribe, getLocationEngineSnapshot, getLocationEngineSnapshot);
}

// ── internals ───────────────────────────────────────────────────────────────────────────────

let config: { userId: string | null; verified: boolean } = { userId: null, verified: false };
let hosts = 0;
let appActive = AppState.currentState === 'active';
let appSub: { remove: () => void } | null = null;
let watchSub: { remove: () => void } | null = null;
let watchToken = 0;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let liveTimer: ReturnType<typeof setInterval> | null = null;
let machine: CheckInState = INITIAL_CHECKIN_STATE;
let fencesAt = 0;
let writing = false;
/** The in-app "upgrade to precise" dialog was offered once this session; the next tap opens Settings. */
let preciseAsked = false;
/** Serialises start/stop of the background service. */
let bgChain: Promise<void> = Promise.resolve();
let bgTouchedAt = 0;
let persistedState = '';
/** Backgrounded: one wake for when the dwell or exit clock is due (see scheduleClockCheck). */
let clockTimer: ReturnType<typeof setTimeout> | null = null;

function fenceName(id: string | null): { id: string; name: string } | null {
  if (!id) return null;
  return { id, name: snap.fences.find((f) => f.id === id)?.name ?? 'a campus spot' };
}

function setMachine(next: CheckInState) {
  machine = next;
  persistState();
  const cur = snap.checkedIn?.id ?? null;
  if (cur !== next.checkedIn || (next.checkedIn && snap.checkedIn?.name === 'a campus spot')) {
    set({ checkedIn: fenceName(next.checkedIn) });
  }
}

function shouldRun(): boolean {
  return hosts > 0 && appActive && !!config.userId && config.verified && snap.status === 'granted';
}

/** The background service should be running: signed in, verified, precise + "all the time", visible. */
function wantBackground(): boolean {
  return (
    !!config.userId &&
    config.verified &&
    snap.status === 'granted' &&
    snap.precise &&
    snap.background.status === 'granted' &&
    !snap.ghost
  );
}

/**
 * Start or stop the background service to match wantBackground(). Starting only happens with the app
 * in the foreground (Android 12+ refuses a foreground-service start from the background); stopping
 * happens from anywhere.
 */
function reconcileBackground(): Promise<void> {
  bgChain = bgChain.then(async () => {
    const want = wantBackground();
    if (want && appActive && !snap.background.running) {
      const ok = await startBackgroundCheckIn();
      if (ok) {
        set({ background: { ...snap.background, running: true } });
        persistState();
      }
    } else if (!want && snap.background.running) {
      await stopBackgroundCheckIn();
      set({ background: { ...snap.background, running: false } });
    } else if (!want && snap.background.status !== 'checking') {
      // A service left running by an earlier session (ghost set elsewhere, permission revoked).
      await stopBackgroundCheckIn();
    }
  });
  return bgChain;
}

async function refreshBackgroundPermission() {
  const r = await getBackgroundLocationPermission();
  set({ background: { ...snap.background, status: r.status, canAskAgain: r.canAskAgain } });
}

/** Save what a killed app needs to keep checking in. Only for a signed-in, verified user. */
function persistState() {
  if (!config.userId || !config.verified) return;
  const next = JSON.stringify({ userId: config.userId, machine, ghost: snap.ghost });
  if (next === persistedState) return;
  persistedState = next;
  AsyncStorage.setItem(BG_STATE_KEY, next).catch(() => {});
}

function clearPersisted() {
  persistedState = '';
  AsyncStorage.multiRemove([BG_STATE_KEY, BG_FENCES_KEY]).catch(() => {});
}

/**
 * Make sure this JS runtime knows who it's checking in, for the background task. Warm (the app was
 * open earlier in this process): nothing to do. Cold (the OS woke a killed app just for the task):
 * restore what the last foreground run saved. false = no signed-in, verified user to check in.
 */
async function hydrateForBackground(): Promise<boolean> {
  let uid: string | null = null;
  try {
    uid = (await supabase.auth.getSession()).data.session?.user.id ?? null;
  } catch {
    return false;
  }
  if (!uid) return false;
  if (config.userId === uid && snap.fences.length > 0) return config.verified;
  try {
    const [[, rawState], [, rawFences]] = await AsyncStorage.multiGet([BG_STATE_KEY, BG_FENCES_KEY]);
    if (!rawState || !rawFences) return false;
    const saved = JSON.parse(rawState) as { userId: string; machine: CheckInState; ghost: boolean };
    const savedFences = JSON.parse(rawFences) as { userId: string; fences: PlaceFence[] };
    if (saved.userId !== uid || savedFences.userId !== uid || !Array.isArray(savedFences.fences)) return false;
    config = { userId: uid, verified: true };
    machine = saved.machine ?? INITIAL_CHECKIN_STATE;
    persistedState = rawState;
    set({
      fences: savedFences.fences,
      ghost: !!saved.ghost,
      visibility: saved.ghost ? 'off' : 'campus',
      status: 'granted',
      background: { status: 'granted', canAskAgain: true, running: true },
    });
    set({ checkedIn: fenceName(machine.checkedIn) });
    return savedFences.fences.length > 0;
  } catch {
    return false;
  }
}

function applyPermission(r: LocationPermission) {
  const wasPrecise = snap.precise;
  set({ status: r.status, canAskAgain: r.canAskAgain, precise: r.precise });
  restartIfPrecisionChanged(wasPrecise);
  reconcile();
}

/** Approximate ↔ precise: re-register the watcher so the fused provider serves the new granularity. */
function restartIfPrecisionChanged(wasPrecise: boolean) {
  if (wasPrecise !== snap.precise && tickTimer) stopWatch();
}

async function syncPresence() {
  const uid = config.userId;
  if (!uid || !config.verified) return;
  try {
    const me = await fetchMyPresence(uid);
    if (uid !== config.userId) return;
    const visibility = me?.visibility ?? 'campus';
    set({ visibility, ghost: visibility === 'off' });
    setMachine(adopt(machine, me?.place_id ?? null));
  } catch {
    // keep the last known view
  }
}

async function refreshFencesIfStale(force = false) {
  if (!config.userId || !config.verified) return;
  if (!force && Date.now() - fencesAt < FENCES_TTL_MS && snap.fences.length > 0) return;
  try {
    const fences = await fetchPlaceFences();
    fencesAt = Date.now();
    set({ fences });
    if (config.verified && config.userId) {
      AsyncStorage.setItem(BG_FENCES_KEY, JSON.stringify({ userId: config.userId, fences })).catch(() => {});
    }
    if (machine.checkedIn) set({ checkedIn: fenceName(machine.checkedIn) });
  } catch {
    // keep the last boundaries
  }
}

export async function refreshLocationSharing(): Promise<MyLocationSharing> {
  if (!config.userId) return snap.sharing;
  try {
    const sharing = await getMyLocationSharing();
    set({ sharing });
    reconcileLiveTimer();
    return sharing;
  } catch {
    return snap.sharing;
  }
}

/** Run the machine on a sample and carry out its action. */
async function evaluate(now: number) {
  const fix = snap.fix;
  if (!fix || snap.ghost || writing || snap.fences.length === 0) return;
  const { state, action } = step(machine, sampleFor(now, fix, snap.fences, machine.checkedIn));
  if (!action) {
    machine = state;
    if (!appActive) persistState();
    return;
  }
  writing = true;
  try {
    await checkInAt(action.type === 'check_in' ? action.placeId : null);
    setMachine(state);
  } catch {
    // The write failed (offline, 0308 missing, not on my campus): leave the machine where it was so
    // the next sample retries, but drop a dwell that can never succeed for an unknown venue.
    setMachine(action.type === 'check_in' ? { ...machine, candidate: null } : machine);
  } finally {
    writing = false;
  }
}

/**
 * Backgrounded with the service on, there is no foreground tick, and a phone sitting still may send
 * nothing for minutes (iOS reports by distance). The 2-minute dwell and 5-minute exit must not wait
 * for the user to move or open the app: wake once when the next clock is due and re-judge the last
 * fix, as the foreground tick does every TICK_MS. Ghost never gets here (evaluate returns first).
 */
function scheduleClockCheck() {
  if (clockTimer) clearTimeout(clockTimer);
  clockTimer = null;
  if (tickTimer || snap.ghost) return;
  const due = nextDue(machine);
  // Already due and the last fix didn't complete it (imprecise, a write in flight): the next real fix
  // decides. Never a retry loop.
  if (due == null || due < Date.now()) return;
  clockTimer = setTimeout(() => {
    clockTimer = null;
    if (tickTimer || snap.ghost) return;
    void evaluate(Date.now()).then(scheduleClockCheck);
  }, due - Date.now() + 500);
}

function cancelClockCheck() {
  if (clockTimer) clearTimeout(clockTimer);
  clockTimer = null;
}

function onFix(loc: LocationObject) {
  set({
    fix: { lat: loc.coords.latitude, lng: loc.coords.longitude, accuracy: loc.coords.accuracy ?? null, at: Date.now() },
  });
  void evaluate(Date.now());
}

async function postLive() {
  const fix = snap.fix;
  if (!fix || snap.ghost || !snap.sharing.sharing_now) return;
  try {
    const stored = await updateMyLiveLocation(fix.lat, fix.lng, fix.accuracy);
    // The server says I'm not sharing (expired, stopped on another device): re-read.
    if (!stored) await refreshLocationSharing();
  } catch {
    // next tick retries
  }
}

function reconcileLiveTimer() {
  const want = shouldRun() && snap.sharing.sharing_now && !snap.ghost;
  if (want && !liveTimer) {
    void postLive();
    liveTimer = setInterval(() => void postLive(), LIVE_POST_MS);
  } else if (!want && liveTimer) {
    clearInterval(liveTimer);
    liveTimer = null;
  }
}

function startWatch() {
  const L = locationModule();
  // tickTimer is set synchronously below, watchSub only once watchPositionAsync resolves: guarding on
  // watchSub alone let two hosts' near-simultaneous reconcile() start two watchers and leak a tick.
  if (!L || watchSub || tickTimer) return;
  const token = ++watchToken;
  // Seed from a recent last-known fix so the map centres at once indoors. Only a building-level one:
  // a cell-tower last-known (often 500 m+) drew the dot blocks away until the first watch update.
  L.getLastKnownPositionAsync({ maxAge: 2 * 60_000, requiredAccuracy: SEED_MAX_ACCURACY_M })
    .then((loc) => {
      if (token === watchToken && loc && !snap.fix) onFix(loc);
    })
    .catch(() => {});
  // High accuracy while the app is open: check-in needs <= 50 m, which Balanced (≈100 m on iOS)
  // rarely reports. Foreground-only, so the battery cost ends when the app closes.
  // distanceInterval 0, on purpose: Android's fused provider drops any update less than that far from
  // the last one DELIVERED, whatever its accuracy. With 10 m, a phone sitting still in the library
  // could keep its first coarse (60–100 m) fix for good: the tick re-judged that same fix forever,
  // the dwell never saw a precise sample, and it never checked in. Time-gated updates cost no extra
  // GPS (High already keeps it on); they just let a sharper fix through.
  L.watchPositionAsync({ accuracy: L.Accuracy.High, distanceInterval: 0, timeInterval: 10_000 }, (loc) => {
    if (token === watchToken) onFix(loc);
  })
    .then((s) => {
      if (token === watchToken) watchSub = s;
      else s.remove();
    })
    .catch(() => {
      // No watcher: drop the tick too, so the next reconcile() (resume, permission change) retries.
      if (token === watchToken) stopWatch();
    });
  cancelClockCheck(); // the tick takes over
  tickTimer = setInterval(() => void evaluate(Date.now()), TICK_MS);
}

/** keepClocks: the background service is taking over, so the dwell/exit clocks carry on. */
function stopWatch(keepClocks = false) {
  watchToken++;
  watchSub?.remove();
  watchSub = null;
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
  if (!keepClocks) machine = pause(machine);
  persistState();
  if (keepClocks) scheduleClockCheck();
  else cancelClockCheck();
}

function reconcile() {
  if (shouldRun()) startWatch();
  else stopWatch(snap.background.running && wantBackground());
  reconcileLiveTimer();
  void reconcileBackground();
}

async function onResume() {
  if (!isLocationRequestInFlight() && snap.status !== 'unavailable') {
    const wasPrecise = snap.precise;
    const r = await getForegroundLocationPermission();
    // An 'undetermined' read on resume is never applied (see use-device-location: it would disarm
    // the Map's first-open ask). Everything else is the OS's real answer.
    if (r.status !== 'unavailable' && r.status !== 'undetermined') set({ status: r.status, canAskAgain: r.canAskAgain, precise: r.precise });
    else if (snap.status === 'checking') set({ status: r.status, canAskAgain: r.canAskAgain, precise: r.precise });
    // Back from Settings with Precise Location switched on (or off).
    restartIfPrecisionChanged(wasPrecise);
  }
  await Promise.all([syncPresence(), refreshFencesIfStale(), refreshLocationSharing(), refreshBackgroundPermission()]);
  reconcile();
}

function onAppState(st: AppStateStatus) {
  const active = st === 'active';
  if (active === appActive) return;
  appActive = active;
  if (active) void onResume();
  else reconcile();
}

// ── public API ──────────────────────────────────────────────────────────────────────────────

/**
 * Mount once (or more: it's ref-counted) to run the engine for the signed-in user. The Map screen
 * mounts it; AutoCheckInHost mounts it app-wide.
 */
export function useLocationEngineHost(userId: string | null, verified: boolean) {
  useEffect(() => {
    hosts++;
    if (!appSub) appSub = AppState.addEventListener('change', onAppState);
    return () => {
      hosts--;
      if (hosts === 0) {
        appSub?.remove();
        appSub = null;
        reconcile();
      }
    };
  }, []);

  useEffect(() => {
    const changedUser = config.userId !== userId;
    config = { userId, verified };
    if (changedUser) {
      machine = INITIAL_CHECKIN_STATE;
      fencesAt = 0;
      set({ checkedIn: null, fences: [], sharing: SHARING_OFF, ghost: false, visibility: 'campus' });
      clearPersisted();
    }
    if (!userId || !verified) {
      reconcile();
      return;
    }
    void (async () => {
      if (snap.status === 'checking') {
        const r = await getForegroundLocationPermission();
        if (r.status !== 'undetermined' || snap.status === 'checking') set({ status: r.status, canAskAgain: r.canAskAgain, precise: r.precise });
      }
      await Promise.all([syncPresence(), refreshFencesIfStale(true), refreshLocationSharing(), refreshBackgroundPermission()]);
      reconcile();
    })();
  }, [userId, verified]);
}

/**
 * The background task's entry (background-task.ts). Feeds the OS's fixes through the same machine,
 * in time order, and keeps a live check-in from lapsing. Runs warm (app alive in the background) or
 * cold (the OS started a killed app just for this).
 */
export async function ingestBackgroundFixes(fixes: readonly BackgroundFix[]): Promise<void> {
  // The app is open with its own watcher on: that one is already feeding the machine.
  if (shouldRun() && watchSub) return;
  if (!(await hydrateForBackground())) {
    // Signed out (or never verified) since the service started: nothing to check in, so stop it.
    await stopBackgroundCheckIn();
    set({ background: { ...snap.background, running: false } });
    return;
  }
  if (snap.ghost) return;
  const ordered = [...fixes].filter((f) => f?.coords).sort((a, b) => a.timestamp - b.timestamp);
  for (const f of ordered) {
    set({ fix: { lat: f.coords.latitude, lng: f.coords.longitude, accuracy: f.coords.accuracy ?? null, at: f.timestamp } });
    await evaluate(f.timestamp);
  }
  if (machine.checkedIn && Date.now() - bgTouchedAt >= BG_TOUCH_MS) {
    bgTouchedAt = Date.now();
    await touchPlacePresence().catch(() => {});
  }
  persistState();
  scheduleClockCheck();
}

/**
 * "Check in automatically, even when Philoi is closed": call after the in-app disclosure. Asks for
 * "Allow all the time" (Android 11+ sends the user to the app's location settings to pick it), or
 * opens Settings when the OS won't ask again. true = granted and the service is starting.
 */
export async function enableBackgroundCheckIn(): Promise<boolean> {
  if (snap.status !== 'granted') {
    await requestLocation();
    // requestLocation() changed snap: re-read it (TS would keep the narrowed value).
    if (getLocationEngineSnapshot().status !== 'granted') return false;
  }
  if (snap.background.status === 'unavailable') return false;
  if (snap.background.status === 'denied' && !snap.background.canAskAgain) {
    await Linking.openSettings().catch(() => {});
    return false;
  }
  const r = await requestBackgroundLocationPermission();
  set({ background: { ...snap.background, status: r.status, canAskAgain: r.canAskAgain } });
  reconcile();
  return r.status === 'granted';
}

/** Sign-out: stop the service and forget the saved state (the auth context calls this). */
export async function resetBackgroundCheckIn(): Promise<void> {
  cancelClockCheck();
  clearPersisted();
  await stopBackgroundCheckIn();
  set({ background: { ...snap.background, running: false } });
}

/** The Map's first open: ask once if the OS has never been asked. Never re-prompts. */
export async function askLocationOnce(): Promise<void> {
  if (snap.status === 'granted' || snap.status === 'unavailable') return;
  let r = await getForegroundLocationPermission();
  if (r.status === 'undetermined' && r.canAskAgain) r = await requestForegroundLocationPermission();
  applyPermission(r);
}

/**
 * The "Turn on location" button: ask again if the OS still lets us, otherwise open Settings.
 * Granted but approximate: offer Android's in-app upgrade to precise once, then Settings (iOS has
 * no in-app upgrade, so straight to Settings → Precise Location).
 */
export async function requestLocation(): Promise<void> {
  if (!locationModule()) return;
  if (snap.status === 'granted' && !snap.precise) {
    if (Platform.OS === 'android' && !preciseAsked) {
      preciseAsked = true;
      applyPermission(await requestPreciseLocationPermission());
    } else {
      await Linking.openSettings().catch(() => {});
    }
    return;
  }
  if (!snap.canAskAgain) {
    await Linking.openSettings().catch(() => {});
    return;
  }
  applyPermission(await requestForegroundLocationPermission());
}

/**
 * Ghost mode. On: presence visibility 'off' (friends stop seeing me, venues stop counting me),
 * auto check-in and live posting pause. Off: the visibility I had before comes back.
 */
export async function setGhostMode(on: boolean): Promise<void> {
  if (on === snap.ghost) return;
  if (on) {
    const prev = snap.visibility === 'off' ? 'campus' : snap.visibility;
    await AsyncStorage.setItem(PREV_VISIBILITY_KEY, prev).catch(() => {});
    await setPresenceVisibility('off');
    machine = pause(machine);
    set({ ghost: true, visibility: 'off' });
    persistState();
  } else {
    const stored = await AsyncStorage.getItem(PREV_VISIBILITY_KEY).catch(() => null);
    const prev: PresenceVisibility = stored === 'friends' || stored === 'campus' ? stored : 'campus';
    await setPresenceVisibility(prev);
    set({ ghost: false, visibility: prev });
    persistState();
    void evaluate(Date.now());
  }
  reconcile();
}

/** Re-read the server's presence (after the map's own refresh, or a manual check-in elsewhere). */
export function syncLocationEnginePresence(): Promise<void> {
  return syncPresence();
}
