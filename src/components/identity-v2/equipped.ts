// THE EQUIPPED-COSMETIC CONTRACT (P2_GUIDE "Patterns that repeat").
//
// One selector answers "what is this person wearing" for every v2 identity surface — Profile, the
// Locker's live card, Session Done. It reads the SAME loadout store the production screens read
// (lib/economy/loadout.ts, fed by <LoadoutSync/> in _layout), so an equip lands everywhere off one
// write and there is no per-screen cosmetics query to fall out of step.
//
// It returns exactly what the three renderers in ./renderers.tsx take:
//   • flameColor   — the three-stop ramp (useFlameRamp's rule: an equipped flare tints the flame)
//   • flareBehavior + flareColor — the aura (None / Glow / Pulse / Aurora / Sparkle)
//   • cardTheme    — the profile-card background gradient
//   • appIcon      — the home-screen icon on THIS device (lib/app-icon; device-scoped, own only)
//
// The four Philoi+ cosmetics (launch FIX-J). Flare intensity is the CALLER's choice per surface:
// <IdentityAvatar intensity="reduced"> on board rows and feed posts, 'full' everywhere it's yours.
//
// Owned items and their data are untouched: this only READS the loadout. Nothing here can buy,
// spend, or grant — the v2 economy shows earned identity, it doesn't rebuild the economy (P3/18).

import { BASE_FLAME_RAMP, rampFor, type FlameRamp } from '@/lib/economy/flame-ramp';
import type { CatalogItem, FlareEffect } from '@/lib/economy/catalog';
import { useLoadout, type Loadout } from '@/lib/economy/loadout';
import { currentAppIcon, type AppIconKey } from '@/lib/app-icon';
import { Colors } from '@/constants/theme';

export type FlareBehavior = 'none' | 'glow' | 'pulse' | 'aurora' | 'sparkle';

export const FLARE_BEHAVIORS: { key: FlareBehavior; label: string }[] = [
  { key: 'none', label: 'None' },
  { key: 'glow', label: 'Glow' },
  { key: 'pulse', label: 'Pulse' },
  { key: 'aurora', label: 'Aurora' },
  { key: 'sparkle', label: 'Sparkle' },
];

export type CardTheme = { from: string; to: string; name: string | null };

export type EquippedCosmetics = {
  flameColor: FlameRamp;
  flareBehavior: FlareBehavior;
  flareColor: string;
  cardTheme: CardTheme;
  /** Set only for the signed-in user's own cosmetics (an icon is per device, never public). */
  appIcon?: AppIconKey;
};

/** The stock v2 card — twilight to plum — for an empty card slot. */
export const DEFAULT_CARD_THEME: CardTheme = { from: '#1A1230', to: '#3A2E5C', name: null };

/**
 * The production catalog's flare effects are bespoke full-screen motions (FlarePerimeter). The v2
 * avatar aura has five behaviours, so each effect folds onto the nearest one. Unknown effects (a
 * newer season's flare on this build) fall back to Glow rather than vanishing.
 */
const BEHAVIOR_FOR_EFFECT: Record<FlareEffect, FlareBehavior> = {
  glow: 'glow',
  'aura-counter': 'glow',
  plasma: 'pulse',
  flames: 'pulse',
  emberfall: 'pulse',
  smoke: 'aurora',
  zaps: 'sparkle',
  hammer: 'sparkle',
  falling: 'sparkle',
};

export function flareBehaviorFor(item: Pick<CatalogItem, 'flare'> | undefined): FlareBehavior {
  if (!item?.flare) return 'none';
  return BEHAVIOR_FOR_EFFECT[item.flare.effect] ?? 'glow';
}

/** Pure resolver — usable for a visitor's public loadout or a Locker preview loadout. */
export function resolveCosmetics(loadout: Loadout): EquippedCosmetics {
  const flare = loadout.flare;
  const flame = loadout.flame;
  const flameColor = flare?.flare?.colour
    ? rampFor({ art: { from: flare.flare.colour, to: Colors.ember } })
    : flame
      ? rampFor(flame)
      : BASE_FLAME_RAMP;
  const card = loadout.card;
  return {
    flameColor,
    flareBehavior: flareBehaviorFor(flare),
    // Tinted to the flame colour (§9): the aura and the flame read as one fire.
    flareColor: flare?.flare?.colour ?? flameColor.outer,
    cardTheme: card ? { from: card.art.from, to: card.art.to, name: card.name } : DEFAULT_CARD_THEME,
  };
}

/** The signed-in user's equipped cosmetics, live. Pass a loadout to resolve someone else's. */
export function useEquippedCosmetics(override?: Loadout): EquippedCosmetics {
  const mine = useLoadout();
  const resolved = resolveCosmetics(override ?? mine);
  return override ? resolved : { ...resolved, appIcon: currentAppIcon() };
}
