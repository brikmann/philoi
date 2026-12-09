import type { PostgrestError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

// TERM DROPS (PHILOI_PLUS_SPEC §5c, 0316). Three cosmetics per term; a Philoi+ member claims each
// one during that term only, and a claimed item stays theirs forever (wearable while subscribed).
// No randomness, no currency, no purchase: you see exactly what you get.
//
// The server is the gate: claim_term_drop checks Plus + the window + not-owned, and equip_cosmetic
// (restated in 0316) only lets a term drop be worn by an owner who is Plus right now. Before 0316 is
// applied the table doesn't exist: the read comes back empty and the Locker shelf simply hides.

export type TermDrop = {
  item_id: string;
  slot: 'flame' | 'flare' | 'card';
  term_key: string;
  starts_at: string;
  ends_at: string;
};

type UntypedFrom = (table: string) => {
  select: (cols: string) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;
};
type UntypedRpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;

let warned = false;

/** Every drop, past and present (past ones label the items you claimed). [] if unavailable. */
export async function fetchTermDrops(): Promise<TermDrop[]> {
  const { data, error } = await (supabase.from as unknown as UntypedFrom)
    .call(supabase, 'term_drops')
    .select('item_id, slot, term_key, starts_at, ends_at');
  if (error) {
    if (!warned) {
      warned = true;
      console.warn('[term-drops] term_drops read failed; the Locker shelf stays hidden.', error.message);
    }
    return [];
  }
  return (data ?? []) as TermDrop[];
}

/** Drops claimable right now, soonest-ending first. */
export function openDrops(drops: TermDrop[], now: Date = new Date()): TermDrop[] {
  const t = now.getTime();
  return drops
    .filter((d) => Date.parse(d.starts_at) <= t && t < Date.parse(d.ends_at))
    .sort((a, b) => Date.parse(a.ends_at) - Date.parse(b.ends_at));
}

/** Claim one. Idempotent: an item you already own comes back { claimed: false, already_owned: true }. */
export async function claimTermDrop(itemId: string): Promise<{ claimed: boolean; already_owned: boolean }> {
  const { data, error } = await (supabase.rpc as unknown as UntypedRpc).call(supabase, 'claim_term_drop', { p_item_id: itemId });
  if (error) throw error;
  const r = (data ?? {}) as { claimed?: boolean; already_owned?: boolean };
  return { claimed: r.claimed === true, already_owned: r.already_owned === true };
}
