// "A system prompt Philoi itself opened is on screen." Pure (no React Native import), so
// scripts/check-timelapse.mts can drive it with a fake clock.
//
// WHY. On Android a runtime-permission dialog (camera, photos, notifications) is its own activity:
// opening it backgrounds Philoi, and AppState reports 'background' exactly as if the person had
// left. HonestTimeSync read that as "left the app" and paused the brand-new lock-in at 0:00:00,
// sent the "your lock-in is paused" push, and showed the T4 grace card on return (device audit C).
// The same goes for anything else Philoi deliberately hands the screen to for a moment, like the
// system camera for a session photo.
//
// HOW. Wrap the request in withPermissionPrompt(). While any wrapped call is in flight, and for a
// short settle window after the last one ends (Android can deliver the 'background' change after
// the permission promise has already resolved), permissionPromptActive() is true and honest time
// ignores background events.

/** After the last prompt closes, background events this soon after still belong to it. */
export const PERMISSION_SETTLE_MS = 1500;

let inFlight = 0;
let lastEndedAt = Number.NEGATIVE_INFINITY;

/** Run a call that shows a system prompt (or system UI) Philoi opened itself. */
export async function withPermissionPrompt<T>(run: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  inFlight += 1;
  try {
    return await run();
  } finally {
    inFlight = Math.max(0, inFlight - 1);
    lastEndedAt = now();
  }
}

/** True while a wrapped prompt is open, or within PERMISSION_SETTLE_MS of the last one closing. */
export function permissionPromptActive(nowMs: number = Date.now()): boolean {
  return inFlight > 0 || nowMs - lastEndedAt < PERMISSION_SETTLE_MS;
}

/** Tests only. */
export function resetPermissionPromptForTests(): void {
  inFlight = 0;
  lastEndedAt = Number.NEGATIVE_INFINITY;
}
