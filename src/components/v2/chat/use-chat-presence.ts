import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';

import { useGatedInterval } from '@/hooks/use-motion-active';
import { fetchFriendsOnMap, fetchPresence } from '@/lib/api/presence';
import type { PresenceRow } from '@/types/database';

// Presence for a chat surface (10). Two reads, both batched once per refresh, never per row:
//   · get_presence (0245)   — locked in / online / last active, every gate applied server-side
//   · friends_on_map (0308) — which venue a friend is checked in at (mutual + unghosted + live)
// Neither is a second liveness signal; they are the two existing ones, merged for painting.

export type ChatPresenceState = 'locked_in' | 'on_campus' | 'online' | null;

export type ChatPresence = {
  state: ChatPresenceState;
  /** Venue name when the friend is checked in somewhere (friends only, 0308). */
  venue: string | null;
  discipline: string | null;
  lastActiveAt: string | null;
};

const POLL_MS = 45_000;

const DISCIPLINE_LABEL: Record<string, string> = {
  study: 'Study',
  deep_work: 'Deep work',
  strength: 'Strength',
  cardio: 'Cardio',
};

export function presenceOf(row: PresenceRow | undefined, venue: string | null): ChatPresence {
  const state: ChatPresenceState = row?.locked_in ? 'locked_in' : venue ? 'on_campus' : row?.online ? 'online' : null;
  return { state, venue, discipline: row?.discipline ?? null, lastActiveAt: row?.last_active_at ?? null };
}

/** "Locked in · Study · at Library" / "On campus · at Library" / "Online" / "Active 7m ago" / null. */
export function presenceLine(p: ChatPresence | undefined, formatAgo: (iso: string) => string): string | null {
  if (!p) return null;
  const at = p.venue ? ` · at ${p.venue}` : '';
  if (p.state === 'locked_in') {
    const d = p.discipline ? DISCIPLINE_LABEL[p.discipline] : null;
    return `Locked in${d ? ` · ${d}` : ''}${at}`;
  }
  if (p.state === 'on_campus') return `On campus${at}`;
  if (p.state === 'online') return 'Online';
  if (p.lastActiveAt) return `Active ${formatAgo(p.lastActiveAt)}`;
  return null;
}

export function useChatPresence(userIds: (string | null | undefined)[]): Map<string, ChatPresence> {
  // Keyed on the joined ids so a re-render with the same list doesn't refire the reads.
  const key = [...new Set(userIds.filter((x): x is string => Boolean(x)))].sort().join(',');
  const ids = useMemo(() => (key ? key.split(',') : []), [key]);
  const [map, setMap] = useState<Map<string, ChatPresence>>(() => new Map());
  const [focused, setFocused] = useState(false);
  const run = useRef(0);

  const load = useCallback(async () => {
    if (ids.length === 0) {
      setMap(new Map());
      return;
    }
    const mine = (run.current += 1);
    const [rows, friends] = await Promise.all([
      fetchPresence(ids).catch(() => [] as PresenceRow[]),
      fetchFriendsOnMap().catch(() => []),
    ]);
    if (mine !== run.current) return;
    const byUser = new Map(rows.map((r) => [r.user_id, r]));
    const venueOf = new Map(friends.map((f) => [f.user_id, f.place_name]));
    const next = new Map<string, ChatPresence>();
    for (const id of ids) next.set(id, presenceOf(byUser.get(id), venueOf.get(id) ?? null));
    setMap(next);
  }, [ids]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void load();
      return () => setFocused(false);
    }, [load])
  );

  useGatedInterval(load, POLL_MS, focused && ids.length > 0);

  return map;
}
