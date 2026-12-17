// Client side of owned cosmetics. Every function here is a thin call onto a security-definer RPC —
// the server is the only thing allowed to grant or move an item (REWARD_ECONOMY §0.4).

import { track } from '@/lib/analytics';
import { type CatalogItem, type EquipSlot } from '@/lib/economy/catalog';
import { isConnectionLost, supabase } from '@/lib/supabase';

export type OwnedCosmetic = {
  id: string;
  cosmetic_key: string;
  slot: string | null;
  source: 'earned' | 'paid' | 'box' | 'forge_pass';
  provenance: string | null;
  equipped: boolean;
  acquired_at: string;
  /** 21j placement grants: overrides the catalog rarity for display. */
  rarity_override: string | null;
  /** "🌍 GLOBAL #1 · S1" — the scope stamp shown beside a placement title. */
  season_stamp: string | null;
};

export type OwnedBadge = {
  id: string;
  badge_key: string;
  source: 'earned' | 'paid' | 'box' | 'forge_pass';
  provenance: string | null;
  equipped: boolean;
  earned_at: string;
};

export type PassState = {
  season_id: string;
  pass_xp: number;
  owns_premium: boolean;
  claims: { tier: number; lane: 'free' | 'premium' }[];
  achievements: { key: string; period_key: string; xp: number }[];
};

export type Inventory = {
  /**
   * slot -> cosmetic_key, straight off the equipped_loadout table (migration 0070). This is the
   * authority on what's worn; `OwnedCosmetic.equipped` is a legacy field.
   */
  loadout: Record<string, string>;
  cosmetics: OwnedCosmetic[];
  badges: OwnedBadge[];
  pass: PassState;
};

/**
 * 🐛 CRITICAL (device triage): opening Inventory on iOS failed with "fetch failed … The network
 * connection was lost (Promise.swift:56)". Not the payload — the heaviest prod inventory is ~120
 * rows in one STABLE call, no per-item fetches — but the transport: iOS tore down the pooled
 * connection and the request died on the first try. lib/supabase's retryingFetch re-sends exactly
 * this, but only for GETs, and an rpc() is a POST by default, so get_inventory got zero retries.
 *
 * `get: true` sends it as a GET. get_inventory is STABLE and PostgREST only serves GET for
 * STABLE/IMMUTABLE functions (in a read-only transaction), so repeating it can't change anything.
 * That covers the sub-second flake; one slower retry here covers a drop that outlasts it (Wi-Fi to
 * cellular handoff) before the screen falls back to its "couldn't load — retry" state.
 */
export async function fetchInventory(): Promise<Inventory> {
  let { data, error } = await supabase.rpc('get_inventory', undefined, { get: true });
  if (error && isConnectionLost(error)) {
    await new Promise((r) => setTimeout(r, 1200));
    ({ data, error } = await supabase.rpc('get_inventory', undefined, { get: true }));
  }
  if (error) throw error;
  const inv = data as Inventory;
  // A server still on 0067 doesn't send `loadout` at all. Defaulting keeps every downstream `?.`
  // and `Object.entries` honest rather than letting an undefined reach the loadout store.
  return { ...inv, loadout: inv.loadout ?? {} };
}

/** Equip an item into a slot — its catalog slot unless one is passed. */
export async function equipCosmetic(item: CatalogItem, slot?: EquipSlot): Promise<void> {
  const target = slot ?? item.slot;
  if (!target) throw new Error('That item has no slot to equip into.');
  const { error } = await supabase.rpc('equip_cosmetic', { p_key: item.id, p_slot: target });
  if (error) throw error;
  track('cosmetic_equipped', { item: item.id, slot: target });
}

/** Empty one slot. Keyed by SLOT, not item. */
export async function unequipCosmetic(slot: EquipSlot): Promise<void> {
  const { error } = await supabase.rpc('unequip_cosmetic', { p_slot: slot });
  if (error) throw error;
  track('cosmetic_unequipped', { slot });
}
