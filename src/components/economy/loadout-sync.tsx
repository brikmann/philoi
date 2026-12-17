import { usePathname } from 'expo-router';
import { useEffect } from 'react';

import { fetchInventory } from '@/lib/api/inventory';
import { useAuth } from '@/lib/auth/auth-context';
import { clearLoadout, setLoadoutFromInventory } from '@/lib/economy/loadout';
import { clearPassHolders, setOwnPassHolder } from '@/lib/economy/pass-holders';
import { clearSealOwners, ownsSeal, setOwnSealOwner } from '@/lib/economy/seal-owners';
import { clearIdentityBadges } from '@/lib/house/identity-badges';

// Renders nothing. Its whole job is to keep the module-level loadout store fed, so the live flame,
// the profile card and the leaderboard rows can all read the equipped set without each of them opening
// its own subscription.
//
// Mounted once in _layout above the navigator — the flame appears on screens all over the app, so
// this can't live inside any one of them.
export function LoadoutSync() {
  const { session } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    if (!session) {
      // Sign-out must drop the previous account's cosmetics immediately. Leaving them would paint
      // the next user's flame in the last user's colourway — the same class of bug as the stale
      // "verified at {school}" panel that survived sign-out.
      clearLoadout();
      // Same rule for the burning name: the next account must not inherit this one's fire.
      clearPassHolders();
      clearSealOwners();
      // And the house stack — the next account on this device has its own program (0264).
      clearIdentityBadges();
      return;
    }

    let cancelled = false;
    fetchInventory()
      .then((inv) => {
        // The owned rows travel with the slot map so the store can carry each item's placement
        // rarity and season stamp — that is what lets your own entry stand in for a public loadout
        // on every list without dropping "🌍 GLOBAL #1 · S1" off your title.
        if (cancelled) return;
        setLoadoutFromInventory(inv.loadout, inv.cosmetics);
        setOwnPassHolder(session.user.id, inv.pass?.owns_premium ?? false);
        setOwnSealOwner(session.user.id, ownsSeal(inv.cosmetics));
      })
      // Cosmetics are decoration. A failed read must leave the base look in place, never surface an
      // error or block a screen.
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // Re-reads on navigation because equipping happens on the inventory screen and the flame that
    // has to change is on a different one. setLoadoutFromInventory bails when nothing actually
    // changed, so the common case costs one query and zero renders.
  }, [session, pathname]);

  return null;
}
