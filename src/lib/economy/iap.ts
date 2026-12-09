// The store-facing half of the economy: product ids, the entitlement name, and the season binding.
//
// Everything here must match App Store Connect and the RevenueCat dashboard EXACTLY. A typo is not
// a compile error — it is a purchase that succeeds and grants nothing, which is the worst failure
// this system has. That is why the ids live in one file rather than inline at each call site.

import { Platform } from 'react-native';

import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { EMBER_PACKS, EMBER_PACK_BY_PRODUCT, type EmberPack } from '@/lib/economy/forge-pass';
import { savingsPercent, type PlanQuote } from '@/lib/economy/plus-savings';

/**
 * The RevenueCat entitlement that means "this account owns the current season's Forge Pass".
 *
 * One entitlement, not one per season. The SEASON binding lives on the grant (grant_forge_pass
 * writes forge_pass_state.season_id for whatever season was live at purchase time), not on the
 * entitlement — so a Season 2 purchase re-uses this same name and the server decides which season
 * it paid for.
 */
export const FORGE_PASS_ENTITLEMENT = 'forge_pass';

/**
 * The Forge Pass product. ONE id reused every season, deliberately.
 *
 * The alternative — `app.philoi.forge_pass.s1`, `...s2` — means creating and re-reviewing a new App
 * Store product every single season, and any season where that slips is a season nobody can buy.
 * A generic id costs nothing because the server already binds the grant to the live season, and
 * `season_phase()` (migration 0074) refuses the grant outside the window regardless.
 *
 * NON-RENEWING, per the Phase 4 decision: you buy a season, it ends, nothing auto-charges. See
 * PASS_FINE_PRINT — the old "auto-renews each season" copy was written against a subscription model
 * and had to change with it.
 */
export const FORGE_PASS_PRODUCT_ID = 'app.philoi.forge_pass.season';

/**
 * The id to ASK THE RUNNING STORE for — the forward direction, and the only one a purchase or a
 * price lookup may use.
 *
 * Vault is the same pack sold under two ids: `app.philoi.embers.vault` on the App Store, and
 * `app.philoi.embers.vault2` on Play, because the original Play id is stuck as a soft-deleted
 * RevenueCat ghost that Import skips and "+ New" rejects. RevenueCat's offering only ever carries
 * the id for the store the app is running against, so reading `pack.productId` on Android asks for
 * a product Play does not sell: `findPackage` returns null and the tile renders "—" and refuses to
 * buy. That is a silent loss of the highest-value pack, so this resolution belongs in one place
 * rather than at each call site.
 *
 * The reverse direction — a store id coming BACK, e.g. on the purchase-success screen — goes
 * through EMBER_PACK_BY_PRODUCT, which knows both ids regardless of platform.
 */
export function storeProductId(pack: EmberPack): string {
  return Platform.OS === 'android' && pack.productIdAndroid ? pack.productIdAndroid : pack.productId;
}

// ─────────────────────────────── Philoi+ (direction §10) ───────────────────────────────
//
// One honest supporter tier. Sells expression, your own data and convenience — never rank, reach
// or effort metrics. These ids are PROPOSED: none exist in App Store Connect, Play Console or the
// RevenueCat dashboard yet. Create all three under the `philoi_plus` entitlement, in the Current
// offering, before a build with ECONOMY_V2_ENABLED ships — until then the tiles show no price and
// refuse to buy (billing.ts diagnoses exactly which id is missing).
//
// ⚠️ Semester: neither store has a 4-month auto-renew period (Apple: 1w/1m/2m/3m/6m/1y; Play:
// 1w/1m/3m/6m/1y). Either sell it as a NON-RENEWING 4-month pass (iOS non-renewing subscription +
// Play one-time product, with the expiry tracked server-side), or make it a 6-month auto-renew
// labelled "Semester". Decide before creating the product — the id below fits either.

export const PHILOI_PLUS_ENTITLEMENT = 'philoi_plus';

export type PhiloiPlusPlan = {
  key: 'monthly' | 'semester' | 'annual';
  productId: string;
  label: string;
  /** Fallback list price (PHILOI_PLUS_SPEC §1). Shown ONLY when the store can't answer for this
   *  plan, beside "Prices confirmed at checkout"; the store's localized priceString wins otherwise. */
  listPrice: string;
  period: string;
  /** Months one purchase covers, for the "Save N%" badge (vs paying Monthly that long). */
  months: number;
  /** A fixed line under the label. The savings badge is NOT a field: plusSavingsPercent works it
   *  out from live store prices and it is hidden when they're missing. */
  caption?: string;
};

export const PHILOI_PLUS_PLANS: PhiloiPlusPlan[] = [
  { key: 'monthly', productId: 'app.philoi.plus.monthly', label: 'Monthly', listPrice: '$4.99', period: 'a month', months: 1 },
  {
    key: 'semester',
    productId: 'app.philoi.plus.semester',
    label: 'Semester · 4 mo',
    listPrice: '$14.99',
    period: 'a semester',
    months: 4,
    caption: 'Best for students',
  },
  { key: 'annual', productId: 'app.philoi.plus.annual', label: 'Annual', listPrice: '$29.99', period: 'a year', months: 12 },
];

/** "Save N%" for a plan from LIVE store quotes (keyed by base product id); null hides the badge. */
export function plusSavingsPercent(plan: PhiloiPlusPlan, quotes: Record<string, PlanQuote | undefined>): number | null {
  const monthly = PHILOI_PLUS_PLANS.find((p) => p.key === 'monthly');
  if (!monthly || plan.key === 'monthly') return null;
  return savingsPercent(quotes[monthly.productId], quotes[plan.productId], plan.months);
}

export function isPhiloiPlusProduct(productId: string): boolean {
  return PHILOI_PLUS_PLANS.some((p) => p.productId === productId);
}

/** Every product this app can sell ON THIS PLATFORM. Used to sanity-check an offering against what
 *  we expect — so it must carry the same ids the store will actually list (see storeProductId).
 *  Declared after PHILOI_PLUS_PLANS on purpose: it reads it at module load. */
export const ALL_PRODUCT_IDS: string[] = ECONOMY_V2_ENABLED
  ? // Economy v2: ember packs are retired; the Pass id stays so an owned Pass still diagnoses cleanly.
    [FORGE_PASS_PRODUCT_ID, ...PHILOI_PLUS_PLANS.map((p) => p.productId)]
  : [FORGE_PASS_PRODUCT_ID, ...EMBER_PACKS.map(storeProductId)];

export function emberPackForProduct(productId: string): EmberPack | undefined {
  return EMBER_PACK_BY_PRODUCT[productId];
}

export function isForgePassProduct(productId: string): boolean {
  return productId === FORGE_PASS_PRODUCT_ID;
}
