// Which cosmetics come with Philoi+ (launch FIX-I/J, migration 0313).
//
// MIRRORS public.plus_cosmetics, which 0313 seeds from this exact rule: the FLAME / FLARE / CARD
// items that used to come out of loot boxes or meme drops. The forge-pass-S1 set is NOT Plus — it
// was sold as "never re-issued" and stays exclusive to the people who own it. Earned items stay
// earned. The server is the gate (equip_cosmetic checks plus_cosmetics + is_philoi_plus); this is
// the client's copy for drawing the right lock, so a drift here only mislabels a tile.

import type { CatalogItem, ItemType } from '@/lib/economy/catalog';

export const PLUS_COSMETIC_TYPES: readonly ItemType[] = ['FLAME', 'FLARE', 'CARD'];

export function isPlusCosmetic(item: Pick<CatalogItem, 'type' | 'acquisition'>): boolean {
  return PLUS_COSMETIC_TYPES.includes(item.type) && (item.acquisition === 'box' || item.acquisition === 'drop');
}
