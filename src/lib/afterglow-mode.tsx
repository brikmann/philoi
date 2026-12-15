import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { useAfterglowStatus } from '@/components/log/afterglow-toggle';
import type { AfterglowStatus } from '@/lib/afterglow';

// AFTERGLOW = AN APP-WIDE NIGHT TOGGLE (FEED_AND_NAV §5).
//
// Afterglow used to be a per-post switch in the composer. It is now a MODE: one moon toggle, and
// while it's on the whole interface gets the night treatment (starfield + glow, drawn by
// ScreenBackground) and everything you post is an Afterglow post. The per-post switch is gone.
//
// Nightlife hours gate it (lib/afterglow.ts → lib/nightlife-hours.ts: Thu–Sat 20:00–03:00,
// Sun–Wed 21:00–02:00): the mode can only be switched ON while the window is open, and it switches
// itself OFF when the window closes, so nobody is left in a starfield at noon. `on` is false
// outside the window whatever is stored, so the night theme never renders then. The server
// re-checks the window on every post (set_agora_post_meta), so this is presentation + intent.
//
// Persisted per device (a viewer convenience, like a theme) so reopening the app mid-night keeps it.

const KEY = 'philoi.afterglowMode';

type AfterglowMode = {
  /** The night treatment is showing (mode on AND the window is open). */
  on: boolean;
  status: AfterglowStatus;
  /** Returns false when the window is closed and the mode could not turn on. */
  setOn: (next: boolean) => boolean;
};

const Ctx = createContext<AfterglowMode | null>(null);

export function AfterglowModeProvider({ children }: { children: ReactNode }) {
  const status = useAfterglowStatus();
  const [wanted, setWanted] = useState(false);

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(KEY)
      .then((v) => {
        if (alive && v === '1') setWanted(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // The window closed under an "on" mode: drop it, and forget it, so next weekend starts off.
  useEffect(() => {
    if (status.open || !wanted) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the clock (status) is the external system here
    setWanted(false);
    AsyncStorage.removeItem(KEY).catch(() => {});
  }, [status.open, wanted]);

  const setOn = useCallback(
    (next: boolean) => {
      if (next && !status.open) return false;
      setWanted(next);
      (next ? AsyncStorage.setItem(KEY, '1') : AsyncStorage.removeItem(KEY)).catch(() => {});
      return true;
    },
    [status.open]
  );

  const value = useMemo<AfterglowMode>(() => ({ on: wanted && status.open, status, setOn }), [wanted, status, setOn]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const OFF: AfterglowMode = {
  on: false,
  status: { open: false, label: '', reason: '' },
  setOn: () => false,
};

/** Safe outside the provider (reads as off) so a stray ScreenBackground never throws. */
export function useAfterglowMode(): AfterglowMode {
  return useContext(Ctx) ?? OFF;
}

/**
 * For a screen that only exists during nightlife hours (V4 §G): the Afterglow reveal, "Share your
 * night", the Afterglow-seeded story builder. Returns whether it may render; once the window is
 * closed (opened by a stale link, or it closed while the screen was up) it leaves — back, or Home.
 * Render nothing while this is false. `applies` = false for a screen's non-Afterglow uses.
 */
export function useAfterglowRouteGate(applies = true): boolean {
  const { status } = useAfterglowMode();
  const router = useRouter();
  const blocked = applies && !status.open;
  useEffect(() => {
    if (!blocked) return;
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [blocked, router]);
  return !blocked;
}
