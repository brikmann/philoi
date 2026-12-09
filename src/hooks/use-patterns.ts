import { useCallback, useEffect, useState } from 'react';

import { fetchFirstSessionAt, fetchMyPlaces, fetchMySessions } from '@/lib/api/patterns';
import { useAuth } from '@/lib/auth/auth-context';
import { toSessions, type Range, type Session } from '@/lib/patterns';

// usePatterns(range) — your completed sessions in a range, ready for the pure maths in lib/patterns
// (PHILOI_PLUS_SPEC §3). One fetch per (user, range); the screen asks for the union of everything
// it draws (the term, this week, the peak window) and slices it with the pure functions.

export type PatternsState = {
  /** null while loading. */
  sessions: Session[] | null;
  /** When you first locked in (oldest term in the switcher); null = never / unknown. */
  firstAt: Date | null;
  error: boolean;
  /** place id -> campus place name, for "Where you lock in best"; empty before 0316 or with location off. */
  placeNames: Map<string, string>;
  reload: () => void;
};

const NO_PLACES = new Map<string, string>();

export function usePatterns(range: Range): PatternsState {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const [nonce, setNonce] = useState(0);
  const key = `${userId ?? ''}:${range.start.getTime()}:${range.end.getTime()}:${nonce}`;
  const [result, setResult] = useState<{ key: string; sessions: Session[]; firstAt: Date | null; error: boolean; placeNames: Map<string, string> } | null>(null);

  const start = range.start.getTime();
  const end = range.end.getTime();
  useEffect(() => {
    if (!userId) return;
    let live = true;
    const r = { start: new Date(start), end: new Date(end) };
    Promise.all([fetchMySessions(userId, r), fetchFirstSessionAt(userId).catch(() => null), fetchMyPlaces(userId, r)])
      .then(([rows, firstAt, places]) => {
        if (!live) return;
        const placed = rows.map((row) => (row.id && places.byCheckIn.has(row.id) ? { ...row, place_id: places.byCheckIn.get(row.id) } : row));
        setResult({ key, sessions: toSessions(placed), firstAt, error: false, placeNames: places.names });
      })
      .catch(() => live && setResult({ key, sessions: [], firstAt: null, error: true, placeNames: NO_PLACES }));
    return () => {
      live = false;
    };
  }, [userId, start, end, key]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const mine = result?.key === key ? result : null;
  return { sessions: mine ? mine.sessions : null, firstAt: mine?.firstAt ?? null, error: mine?.error ?? false, placeNames: mine?.placeNames ?? NO_PLACES, reload };
}
