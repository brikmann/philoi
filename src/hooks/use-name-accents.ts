import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { cachedNameAccent, loadNameAccents, nameAccentsVersion, subscribeNameAccents } from '@/lib/api/name-accents';
import { accentColor, type NameAccentKey } from '@/lib/name-accent';

// useNameAccents(ids) — the accent colour for each of these people who is Philoi+ right now
// (PHILOI_PLUS_SPEC §5b). Batched and cached across screens (lib/api/name-accents.ts). A missing
// key means "no accent": the caller falls back to whatever colour that surface already used.
//
// For Rooms chat, DMs and your own profile header only. Never call this for a Board / leaderboard
// row or anything ranked.

export function useNameAccents(userIds: (string | null | undefined)[]): Record<string, string> {
  const version = useSyncExternalStore(subscribeNameAccents, nameAccentsVersion, nameAccentsVersion);
  const ids = useMemo(() => [...new Set(userIds.filter((id): id is string => Boolean(id)))].sort(), [userIds]);
  const key = ids.join(',');

  useEffect(() => {
    if (key) void loadNameAccents(key.split(','));
  }, [key]);

  return useMemo(() => {
    void version; // re-read the cache whenever it changes
    const out: Record<string, string> = {};
    for (const id of key ? key.split(',') : []) {
      const c = accentColor(cachedNameAccent(id));
      if (c) out[id] = c;
    }
    return out;
  }, [key, version]);
}

/** Your own stored accent key (null = none), for the Locker's picker. */
export function useMyNameAccent(userId: string | null | undefined): NameAccentKey | null | undefined {
  useSyncExternalStore(subscribeNameAccents, nameAccentsVersion, nameAccentsVersion);
  useEffect(() => {
    if (userId) void loadNameAccents([userId]);
  }, [userId]);
  return userId ? cachedNameAccent(userId) : null;
}
