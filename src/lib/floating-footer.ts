import { useSyncExternalStore } from 'react';

// The bottom bar's height while it FLOATS over a full-bleed screen (the v2 Map). Normally the
// GlobalFooter sits under the navigator in normal flow, so no screen needs its height. On a
// full-bleed route it is absolutely positioned over the screen instead, and the screen insets its
// own floating controls by this much. 0 = not floating / not measured yet.

let height = 0;
const listeners = new Set<() => void>();

export function setFloatingFooterHeight(h: number) {
  const next = Math.round(h);
  if (next === height) return;
  height = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const read = () => height;

export function useFloatingFooterHeight(): number {
  return useSyncExternalStore(subscribe, read, read);
}

/** Routes the footer floats over instead of sitting under. */
export const FULL_BLEED_PATHS = new Set(['/map']);
