import { useSyncExternalStore } from 'react';

// The v4 shell's floating bottom bar (components/v2/shell/floating-tab-bar.tsx), as seen by screens.
//
// Under UI_V2 the bar ALWAYS floats: absolutely positioned 14px above the home indicator. Two numbers
// are published by components/nav/global-footer.tsx:
//
//   useFloatingFooterHeight()    — how much of the screen's bottom the bar covers RIGHT NOW: the
//                                  clearance on a full-bleed route (FULL_BLEED_PATHS), 0 elsewhere
//                                  (there a spacer keeps the screen above the bar). The Map insets
//                                  its floating controls by this.
//   useFloatingFooterClearance() — the same clearance whenever the bar is showing at all, whatever
//                                  the route. Full-bleed screens pad their scroll content with it
//                                  (`paddingBottom: clearance + 24`). Stable across tab switches, so
//                                  a frozen tab never re-lays out when you return to it.
//
// Both are 0 when the bar is hidden, and always 0 with UI_V2 off (the v1 bar sits in normal flow).

function store() {
  let value = 0;
  const listeners = new Set<() => void>();
  return {
    set(v: number) {
      const next = Math.round(v);
      if (next === value) return;
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    read: () => value,
  };
}

const covering = store();
const clearance = store();

export function setFloatingFooterHeight(h: number) {
  covering.set(h);
}

export function setFloatingFooterClearance(h: number) {
  clearance.set(h);
}

export function useFloatingFooterHeight(): number {
  return useSyncExternalStore(covering.subscribe, covering.read, covering.read);
}

export function useFloatingFooterClearance(): number {
  return useSyncExternalStore(clearance.subscribe, clearance.read, clearance.read);
}

/**
 * Routes whose content runs full-bleed BENEATH the floating bar (spec 21 §E): the five main tabs.
 * Each pads its own scroll content with useFloatingFooterClearance(). Every other route gets a spacer
 * under the navigator instead, so screens that never heard of the bar still end above it.
 */
export const FULL_BLEED_PATHS = new Set(['/', '/map', '/lock-in', '/chat', '/profile']);
