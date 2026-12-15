// TL-1 §3 / T4 · honest time. Pure, so scripts/check-timelapse.mts can drive it with a fake clock.
//
// Leaving the app pauses the lock-in (the server's pause, so paused time already earns nothing —
// 0218's lock_in_credited_seconds). Coming back within GRACE_MS shows Resume / Finish; after that
// the session finishes at the paused time and the frames are kept. Every lock-in — timer or camera —
// keeps counting through a LOCKED phone (QA 2026-12-15: "so long as you don't touch your phone it
// doesn't pause"). A camera lock-in simply films nothing while the screen is off and picks up again
// on return; only switching to another app (using the phone) pauses.
//
// TELLING A LOCK FROM AN APP SWITCH. JS only sees AppState, which reports both as 'background'.
//   • Android: the timelapse-encoder module's isScreenInteractive() reads PowerManager.isInteractive
//     + KeyguardManager the instant we background. false = the screen went off / locked. Reliable.
//   • iOS: no public API says "locked" at that instant, so isScreenInteractive() is null. iOS does
//     pass through 'inactive' first, and it lingers there while the app switcher is up; a lock or a
//     swipe home goes inactive → background in a blink. So a long 'inactive' dwell means "switched
//     apps" (pause); a short one is treated as a lock (keep counting). That misses a quick swipe to
//     the home screen, which keeps counting on iOS in timer mode — the deliberate side to err on,
//     because erring the other way would auto-finish every lock-in someone locks their phone
//     through.

export const GRACE_MS = 15 * 60 * 1000;
/** iOS: an 'inactive' spell at least this long before 'background' reads as the app switcher. */
export const SWITCHER_DWELL_MS = 350;

export type LockInMode = 'camera' | 'timer';

export type BackgroundSignal = {
  mode: LockInMode;
  /** Native read at the moment of backgrounding. null = unknown (iOS). */
  screenInteractive: boolean | null;
  /** How long the app sat in 'inactive' before 'background'. null = never went inactive (Android). */
  inactiveDwellMs: number | null;
  /**
   * A system prompt Philoi opened itself (camera / photos / notifications permission, the system
   * camera) is on screen — permission-prompt.ts. Android backgrounds the app for these; it isn't
   * the person leaving, so it never pauses, in either mode.
   */
  permissionPrompt?: boolean;
};

/** What leaving the app does to the clock. */
export function onBackground(signal: BackgroundSignal): 'pause' | 'keep' {
  if (signal.permissionPrompt) return 'keep';
  if (signal.screenInteractive === false) return 'keep'; // Android: locked / screen off.
  if (signal.screenInteractive === true) return 'pause'; // Android: switched apps.
  // iOS heuristic (see the header).
  if (signal.inactiveDwellMs != null && signal.inactiveDwellMs >= SWITCHER_DWELL_MS) return 'pause';
  return 'keep';
}

export type ReturnState =
  | { kind: 'grace'; awayMs: number; remainingMs: number }
  | { kind: 'expired'; awayMs: number };

/** Coming back to a lock-in that honest time paused at `pausedAtMs`. */
export function onReturn(pausedAtMs: number, nowMs: number): ReturnState {
  const awayMs = Math.max(0, nowMs - pausedAtMs);
  if (awayMs >= GRACE_MS) return { kind: 'expired', awayMs };
  return { kind: 'grace', awayMs, remainingMs: GRACE_MS - awayMs };
}

/** "4:12" (m:ss) for the grace card. */
export function formatMinSec(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "1:52:10" (h:mm:ss) for the notification. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/** "Paused 4:12 · 10:48 left" (T4). */
export function graceLine(state: Extract<ReturnState, { kind: 'grace' }>): string {
  return `Paused ${formatMinSec(state.awayMs)} · ${formatMinSec(state.remainingMs)} left`;
}
