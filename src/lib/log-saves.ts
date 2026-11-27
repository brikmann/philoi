import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/lib/auth/auth-context';

// SAVE-TO-LOG (PHILOI_v2_DIRECTION §6 "Log"): the bookmark on a Log post. A private keepsake — the
// author never learns about it and nothing counts it, which is the whole point of having it instead
// of a like.
//
// Device-local for now, keyed per account so a shared phone never mixes two people's saves. The
// Archive (15) is where saves become server-side; when it does, swap the storage here and keep the
// hook's shape. Every storage call is best-effort: a failed write keeps the in-memory toggle.

const MAX_SAVES = 500;

function storageKey(userId: string): string {
  return `philoi.log.saves.v1:${userId}`;
}

export function logItemKey(item: { item_type: string; id: string }): string {
  return `${item.item_type}:${item.id}`;
}

export function useLogSaves(): { isSaved: (key: string) => boolean; toggle: (key: string) => void } {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [saved, setSaved] = useState<{ owner: string | null; keys: string[] }>({ owner: null, keys: [] });

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    AsyncStorage.getItem(storageKey(userId))
      .then((raw) => {
        if (!alive) return;
        const keys = raw ? (JSON.parse(raw) as unknown) : [];
        setSaved({ owner: userId, keys: Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [] });
      })
      .catch(() => {
        if (alive) setSaved({ owner: userId, keys: [] });
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  // Another account's list is never shown, even for the frame before the new one loads.
  const keys = useMemo(() => (saved.owner === userId ? saved.keys : []), [saved, userId]);

  const isSaved = useCallback((key: string) => keys.includes(key), [keys]);

  const toggle = useCallback(
    (key: string) => {
      if (!userId) return;
      const next = keys.includes(key) ? keys.filter((k) => k !== key) : [key, ...keys].slice(0, MAX_SAVES);
      setSaved({ owner: userId, keys: next });
      AsyncStorage.setItem(storageKey(userId), JSON.stringify(next)).catch(() => {});
    },
    [keys, userId]
  );

  return { isSaved, toggle };
}
