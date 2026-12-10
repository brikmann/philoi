import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { useGatedInterval } from '@/hooks/use-motion-active';
import { fetchFriendActivity, type FriendActivity } from '@/lib/api/friend-activity';

// THE ONE HOOK for friends' online dot + listening note (CORE-1 §F, 0323).
//
// POLL, NOT REALTIME. Every 60s while a list that paints friends is focused and the app is in the
// foreground (useGatedInterval: immediate read on focus/resume, nothing in the background). A
// Realtime channel would need the server to compute a per-VIEWER gated answer (mutual friends,
// reciprocal show_online, the note switch) and push it on every change — one private channel per
// viewer plus a cron to notice "went offline" and "song changed", for a signal nobody looks at
// unless a friend list is open. The poll costs one request per open list per minute and only
// while someone is looking, and the Spotify side is capped server-side at one read per friend per
// minute no matter how many viewers ask.
//
// SHARED STORE. Rows live in one module-level map, so the friends list, the DM header and the
// song sheet stacked over them all paint the same answer, and the sheet sees a song change (or
// "stopped listening") the moment any open surface's poll lands.

const POLL_MS = 60_000;

const rows = new Map<string, FriendActivity>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const getVersion = () => version;

const inflight = new Map<string, Promise<void>>();

async function load(key: string): Promise<void> {
  const pending = inflight.get(key);
  if (pending) return pending;
  const ids = key.split(',');
  const run = fetchFriendActivity(ids)
    .then((result) => {
      // Ids missing from the answer are not (or no longer) visible friends: forget them rather than
      // leave an old dot glowing.
      for (const id of ids) rows.delete(id);
      for (const r of result) rows.set(r.user_id, r);
      emit();
    })
    // Decoration. A failed read keeps what is on screen; the next tick retries.
    .catch(() => {})
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, run);
  return run;
}

export function useFriendActivity(userIds: (string | null | undefined)[]): Record<string, FriendActivity> {
  const key = [...new Set(userIds.filter((x): x is string => Boolean(x)))].sort().join(',');
  const tick = useCallback(() => {
    if (key) void load(key);
  }, [key]);
  useGatedInterval(tick, POLL_MS, key !== '');

  const v = useSyncExternalStore(subscribe, getVersion, getVersion);
  return useMemo(() => {
    void v;
    const out: Record<string, FriendActivity> = {};
    if (!key) return out;
    for (const id of key.split(',')) {
      const r = rows.get(id);
      if (r) out[id] = r;
    }
    return out;
  }, [key, v]);
}

/** Single friend — a profile card, the DM header, the song sheet. */
export function useFriendActivityOf(userId: string | null | undefined): FriendActivity | undefined {
  const map = useFriendActivity([userId]);
  return userId ? map[userId] : undefined;
}
