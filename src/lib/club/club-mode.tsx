import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { fetchMyClubs, type MyClub } from '@/lib/api/clubs';
import { useAuth } from '@/lib/auth/auth-context';

// CLUB MODE (EVENTS_AND_CLUBS §2). A verified student who runs a club can switch the app into that
// club's face: same shell and gestures, but Home is the club dashboard and the center button reads
// Broadcast. In club mode nobody locks in or posts personally; you're acting as the club.
//
// The active club is remembered per user on this device. The server never trusts it: every club
// RPC re-checks is_club_admin, so a stale id here can only render a dashboard that fails to load.

type ClubModeValue = {
  /** Clubs the signed-in user runs (pending ones included). Empty with the flag off. */
  clubs: MyClub[];
  /** The club the app is acting as, or null for the student face. */
  activeClub: MyClub | null;
  loaded: boolean;
  enterClubMode: (clubId: string) => Promise<void>;
  exitClubMode: () => Promise<void>;
  refresh: () => Promise<MyClub[]>;
};

const ClubModeContext = createContext<ClubModeValue>({
  clubs: [],
  activeClub: null,
  loaded: false,
  enterClubMode: async () => {},
  exitClubMode: async () => {},
  refresh: async () => [],
});

const keyFor = (userId: string) => `philoi.clubMode.${userId}`;

export function ClubModeProvider({ children }: { children: ReactNode }) {
  const { session, needsHandle, needsConsent, needsAccountDisabled } = useAuth();
  const userId = session?.user.id ?? null;
  const usable = CLUBS_ENABLED && Boolean(userId) && !needsHandle && !needsConsent && !needsAccountDisabled;

  // Keyed by the user it was loaded for, so a sign-out / account switch reads as empty immediately
  // (derived below) instead of resetting state inside an effect.
  const [state, setState] = useState<{ key: string | null; clubs: MyClub[]; activeId: string | null }>({
    key: null,
    clubs: [],
    activeId: null,
  });
  const current = usable && state.key === userId ? state : null;

  const refresh = useCallback(async () => {
    if (!usable || !userId) return [];
    const next = await fetchMyClubs().catch(() => null);
    if (next) setState((s) => (s.key === userId ? { ...s, clubs: next } : { key: userId, clubs: next, activeId: null }));
    return next ?? [];
  }, [usable, userId]);

  useEffect(() => {
    if (!usable || !userId) return;
    let cancelled = false;
    Promise.all([fetchMyClubs().catch(() => [] as MyClub[]), AsyncStorage.getItem(keyFor(userId)).catch(() => null)]).then(
      ([list, stored]) => {
        if (cancelled) return;
        // A remembered club you no longer run (left, revoked) silently drops you back to student.
        const activeId = stored && list.some((c) => c.id === stored && c.status !== 'revoked') ? stored : null;
        setState({ key: userId, clubs: list, activeId });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [usable, userId]);

  const enterClubMode = useCallback(
    async (clubId: string) => {
      if (!userId) return;
      setState((s) => ({ ...s, activeId: clubId }));
      await AsyncStorage.setItem(keyFor(userId), clubId).catch(() => {});
    },
    [userId],
  );

  const exitClubMode = useCallback(async () => {
    setState((s) => ({ ...s, activeId: null }));
    if (userId) await AsyncStorage.removeItem(keyFor(userId)).catch(() => {});
  }, [userId]);

  const value = useMemo<ClubModeValue>(() => {
    const clubs = current?.clubs ?? [];
    return {
      clubs,
      activeClub: clubs.find((c) => c.id === current?.activeId && c.status !== 'revoked') ?? null,
      loaded: !usable || current !== null,
      enterClubMode,
      exitClubMode,
      refresh,
    };
  }, [current, usable, enterClubMode, exitClubMode, refresh]);

  return <ClubModeContext.Provider value={value}>{children}</ClubModeContext.Provider>;
}

export function useClubMode(): ClubModeValue {
  return useContext(ClubModeContext);
}
