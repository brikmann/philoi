// The "Save N%" badge on the Philoi+ paywall (PHILOI_PLUS_SPEC §1). Pure, no imports, so
// scripts/check-plus-savings.mts runs it directly under node.

/** A store quote: the numeric price plus its currency, so two plans are only compared like for like. */
export type PlanQuote = { price: number; currencyCode: string };

/**
 * How much a multi-month plan saves against paying Monthly for the same months, as the NEAREST whole
 * percent (Noah, 9 Dec: the list prices read "Save 25%" / "Save 50%"; 14.99 vs 4 × 4.99 is 24.9%
 * and 29.99 vs 12 × 4.99 is 49.9%, so nearest is never more than half a point over). null (badge
 * hidden) when either quote is missing or not positive, the currencies differ, or the saving rounds
 * to under 1%.
 */
export function savingsPercent(
  monthly: PlanQuote | undefined,
  plan: PlanQuote | undefined,
  months: number,
): number | null {
  if (!monthly || !plan || months <= 1) return null;
  if (monthly.currencyCode !== plan.currencyCode) return null;
  if (!(monthly.price > 0) || !(plan.price > 0)) return null;
  // Integer cents, so 14.99 against 4 × 4.99 isn't pushed across a whole percent by float error.
  const fullCents = Math.round(monthly.price * 100) * months;
  const planCents = Math.round(plan.price * 100);
  const pct = Math.round(((fullCents - planCents) * 100) / fullCents);
  return pct >= 1 ? pct : null;
}
