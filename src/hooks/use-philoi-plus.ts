import type { PostgrestError } from '@supabase/supabase-js';
import { useEffect, useSyncExternalStore } from 'react';

import { useAuth } from '@/lib/auth/auth-context';
import { addPlusListener, storeSaysPlusActive } from '@/lib/billing';
import { supabase } from '@/lib/supabase';

// ── PHILOI+ MEMBERSHIP (FIX-I) ──
//
// isPlus = the store's `philoi_plus` entitlement (RevenueCat) OR the server's record
// (`my_philoi_plus()`, migration 0313, which also covers complimentary grants). Either is enough to
// show the self-facing extras; neither touches XP or standing, so a stale "yes" for a beat costs
// nothing.
//
// One module-level store, not per-component state, so every consumer (paywall, archive, Locker)
// flips together the moment a purchase clears or RevenueCat pushes a renewal / expiry.

type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: PostgrestError | null; status: number }>;

/** isPlus = store OR server (what the self-facing extras draw from). serverPlus = the server's own
 *  record alone (plus_memberships via my_philoi_plus) — the ONLY one equip_cosmetic /
 *  set_name_accent / claim_term_drop honour. They differ while a store purchase has not reached the
 *  webhook yet, or when the webhook dropped it (a sandbox purchase on a play-internal / TestFlight
 *  build by a non-tester, QA3 6b). Anything that calls a Plus-gated RPC must gate on serverPlus. */
type Snapshot = { isPlus: boolean; serverPlus: boolean; loading: boolean };

let storeActive = false;
let serverActive = false;
let snapshot: Snapshot = { isPlus: false, serverPlus: false, loading: true };
/** The user the current answer belongs to. undefined = never checked. */
let currentUserId: string | null | undefined;
/** Bumped per refresh, so a slow answer for a previous user (or an older refresh) is dropped. */
let seq = 0;
let rcUnsubscribe: (() => void) | null = null;
const listeners = new Set<() => void>();

function emit(next: Partial<Snapshot>) {
  const isPlus = storeActive || serverActive;
  const loading = next.loading ?? snapshot.loading;
  const serverPlus = serverActive;
  if (snapshot.isPlus === isPlus && snapshot.serverPlus === serverPlus && snapshot.loading === loading) return;
  snapshot = { isPlus, serverPlus, loading };
  for (const l of listeners) l();
}

async function serverSaysPlus(): Promise<boolean> {
  try {
    const { data, error } = await (supabase.rpc as unknown as UntypedRpc).call(supabase, 'my_philoi_plus', {});
    // An error (including the function not existing before 0313 is applied) reads as "no".
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

async function refreshPlus(): Promise<void> {
  const mine = ++seq;
  const userId = currentUserId;
  if (!userId) {
    storeActive = false;
    serverActive = false;
    emit({ loading: false });
    return;
  }
  const [store, server] = await Promise.all([storeSaysPlusActive(), serverSaysPlus()]);
  if (mine !== seq || currentUserId !== userId) return;
  storeActive = store;
  serverActive = server;
  emit({ loading: false });
}

function setUser(userId: string | null) {
  if (currentUserId === userId) return;
  currentUserId = userId;
  storeActive = false;
  serverActive = false;
  emit({ loading: userId !== null });
  void refreshPlus();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!rcUnsubscribe) {
    rcUnsubscribe = addPlusListener((active) => {
      if (!currentUserId) return;
      storeActive = active;
      emit({});
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): Snapshot {
  return snapshot;
}

export function usePhiloiPlus(): { isPlus: boolean; serverPlus: boolean; loading: boolean; refresh: () => Promise<void> } {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const { isPlus, serverPlus, loading } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    setUser(userId);
  }, [userId]);

  return { isPlus, serverPlus, loading, refresh: refreshPlus };
}
