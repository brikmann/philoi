#!/usr/bin/env node
/**
 * Philoi+ "Save N%" guard (PHILOI_PLUS_SPEC §1). The badge is a claim about money: nearest whole
 * percent (never more than half a point over), and it disappears rather than guess. Run: npm run check:plus-savings (part of `npm run typecheck`).
 */
import { savingsPercent } from '../src/lib/economy/plus-savings.ts';

let failures = 0;
let passes = 0;
function eq(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) passes++;
  else {
    failures++;
    console.error(`✗ ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

const usd = (price: number) => ({ price, currencyCode: 'USD' });

// The spec's list prices read 25% / 50% (24.9% and 49.9% to the nearest whole percent).
eq('semester at list prices', savingsPercent(usd(4.99), usd(14.99), 4), 25);
eq('annual at list prices', savingsPercent(usd(4.99), usd(29.99), 12), 50);
// Nearest, not up: 24.4% stays 24.
eq('24.4% says 24', savingsPercent(usd(5), usd(15.12), 4), 24);
// Exactly on a whole percent stays on it (no float drift below it).
eq('exact 25%', savingsPercent(usd(5), usd(15), 4), 25);
eq('exact 50%', savingsPercent(usd(5), usd(30), 12), 50);
// Localized store prices.
eq('CAD semester', savingsPercent({ price: 6.99, currencyCode: 'CAD' }, { price: 20.99, currencyCode: 'CAD' }, 4), 25);
// Hidden cases.
eq('missing monthly', savingsPercent(undefined, usd(14.99), 4), null);
eq('missing plan', savingsPercent(usd(4.99), undefined, 4), null);
eq('currency mismatch', savingsPercent(usd(4.99), { price: 14.99, currencyCode: 'CAD' }, 4), null);
eq('zero price', savingsPercent(usd(0), usd(14.99), 4), null);
eq('no saving', savingsPercent(usd(4.99), usd(19.96), 4), null);
eq('a sub-half-point saving shows nothing', savingsPercent(usd(5), usd(19.95), 4), null);
eq('dearer than monthly', savingsPercent(usd(4.99), usd(25), 4), null);
eq('monthly itself', savingsPercent(usd(4.99), usd(4.99), 1), null);

if (failures > 0) {
  console.error(`check-plus-savings: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`check-plus-savings: ${passes} checks passed`);
