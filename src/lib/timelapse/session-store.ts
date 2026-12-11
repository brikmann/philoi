import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import type { LockInMode, ReturnState } from './grace';

// TL-1 · the little bit of timelapse state that must outlive the lock-in screen.
//
// The running session can be minimised (mini-map) while the app keeps going, and honest time
// (lib/timelapse/grace.ts) has to pause it whether or not that screen is mounted — so the
// AppState handling lives in a root-level <HonestTimeSync/> and the two talk through this store:
//   • mode       what the session screen is doing for `sessionId` (camera or plain timer)
//   • honest     a pause honest time made, persisted so a relaunch after a kill still knows the
//                pause was "left the app" (15-minute grace) and not a manual Pause (3-hour cap)
//   • returnState  set on coming back: the session screen shows Resume/Finish or auto-finishes

export type HonestPause = { sessionId: string; pausedAtMs: number; notificationId: string | null };

type State = {
  sessionId: string | null;
  mode: LockInMode;
  honest: HonestPause | null;
  returnState: ReturnState | null;
};

const KEY = 'philoi_timelapse_honest_v1';

let state: State = { sessionId: null, mode: 'timer', honest: null, returnState: null };
const listeners = new Set<() => void>();

function emit(next: Partial<State>): void {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function getTimelapseSession(): State {
  return state;
}

export function useTimelapseSession(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state
  );
}

/** The session screen reports what it is doing. */
export function setSessionMode(sessionId: string, mode: LockInMode): void {
  if (state.sessionId === sessionId && state.mode === mode) return;
  emit({ sessionId, mode });
}

export async function recordHonestPause(pause: HonestPause): Promise<void> {
  emit({ honest: pause, returnState: null });
  await AsyncStorage.setItem(KEY, JSON.stringify(pause)).catch(() => {});
}

export function setReturnState(returnState: ReturnState | null): void {
  emit({ returnState });
}

export async function clearHonestPause(): Promise<void> {
  emit({ honest: null, returnState: null });
  await AsyncStorage.removeItem(KEY).catch(() => {});
}

/** Relaunch: load a pause honest time made before the app was killed. */
export async function loadHonestPause(): Promise<HonestPause | null> {
  if (state.honest) return state.honest;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HonestPause;
    if (!parsed?.sessionId || typeof parsed.pausedAtMs !== 'number') return null;
    emit({ honest: parsed });
    return parsed;
  } catch {
    return null;
  }
}
