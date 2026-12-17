import { useEffect, useId, useState } from 'react';

import { REVEAL_TUNING, type RewardRevealKind } from '@/components/economy/reward-rays';

// The fan and its tuning table live in reward-rays.tsx (so the unlock reveal can draw the same light
// without a require cycle); re-exported here so every existing import keeps working.
export {
  FullscreenRays,
  REVEAL_TUNING,
  RewardRays,
  type RewardRevealKind,
} from '@/components/economy/reward-rays';

// 🔒 PRESENTATION ONLY. NOTHING HERE GRANTS ANYTHING. Every reveal reads a result the server already
// wrote; a reveal that awarded on presentation would pay twice for one event.

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// THE FLOOR — one celebration on screen at a time, across presenters that render nothing alike.
//
// The challenge reveal is its own full-screen result screen, and challenge-info presents the same
// reveal through another door. Both used to present themselves the instant they had something,
// which stacked modals.
//
// So the arbiter does not own RENDERING, it owns PERMISSION. Every presenter asks for the floor
// and draws only while it holds it. That is what lets a component keep its own UI, its own state
// and its own share sheet while still taking its turn.
//
// Ordering is a crescendo: the LOWEST priority holds the floor first, so the small payouts clear
// first and the biggest is what you are left looking at.
//
// Listeners are notified on a microtask, not synchronously. A synchronous notify inside
// requestFloor would land the resulting setState in the caller's effect body, which is the
// cascading-render lint error this repo already carries in two dozen files.
// ═══════════════════════════════════════════════════════════════════════════════════════════════

type FloorWaiter = { id: string; priority: number };

let waiters: FloorWaiter[] = [];
const floorListeners = new Set<() => void>();

function notifyFloor(): void {
  queueMicrotask(() => {
    for (const listener of floorListeners) listener();
  });
}

function floorHolder(): string | null {
  if (waiters.length === 0) return null;
  return [...waiters].sort((a, b) => a.priority - b.priority)[0].id;
}

/**
 * Ask for the floor, or update the priority of a request already in flight — without releasing and
 * re-requesting, which would let another presenter cut in between the two calls.
 */
function requestFloor(id: string, priority: number): void {
  const existing = waiters.find((w) => w.id === id);
  if (existing) {
    if (existing.priority === priority) return;
    waiters = waiters.map((w) => (w.id === id ? { ...w, priority } : w));
  } else {
    waiters = [...waiters, { id, priority }];
  }
  notifyFloor();
}

function releaseFloor(id: string): void {
  if (!waiters.some((w) => w.id === id)) return;
  waiters = waiters.filter((w) => w.id !== id);
  notifyFloor();
}

/**
 * Hold the floor while `wants` is true. Returns whether this caller may draw right now.
 *
 * A presenter with something to show but no floor renders nothing and keeps waiting — it does not
 * lose the event, because `wants` stays true until it has actually been shown and dismissed.
 */
export function useRevealFloor(kind: RewardRevealKind, wants: boolean): boolean {
  const id = useId();
  const [granted, setGranted] = useState(false);

  useEffect(() => {
    const sync = () => setGranted(floorHolder() === id);
    floorListeners.add(sync);
    if (wants) requestFloor(id, REVEAL_TUNING[kind].priority);
    else releaseFloor(id);
    return () => {
      // Unsubscribe BEFORE releasing, so this component's own listener cannot be called back for a
      // notify it triggered on the way out.
      floorListeners.delete(sync);
      releaseFloor(id);
    };
  }, [id, kind, wants]);

  return granted;
}

/**
 * Whether ANY presenter currently holds or wants the floor — i.e. whether a celebration is on
 * screen or about to be.
 *
 * Exists for the coach-marks, which are NOT a reveal and must never take a turn in the crescendo.
 * So they read the floor instead of joining it, and simply decline to appear while it is occupied.
 *
 * A PLAIN FUNCTION, NOT A HOOK, deliberately: the callers ask once, in a timer callback, at the
 * moment they decide whether to raise a tooltip.
 *
 * `waiters.length > 0` rather than "someone is granted": a presenter that has asked but not yet been
 * granted is one microtask away from covering the screen.
 */
export function revealFloorBusy(): boolean {
  return waiters.length > 0;
}
