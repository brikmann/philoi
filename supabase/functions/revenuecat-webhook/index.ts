// RevenueCat → Philoi. The ONLY thing allowed to turn money into embers or an entitlement (#71).
//
// RevenueCat POSTs an event whenever a purchase changes state and retries until it gets a 2xx. Two
// consequences shape everything below:
//
//   1. IDEMPOTENCE IS MANDATORY. The same event WILL arrive twice. grant_iap_purchase is keyed on
//      RevenueCat's own event id and no-ops on a repeat, so a retry cannot double-grant.
//   2. A 200 MEANS "STOP SENDING THIS". So we answer 200 for events we deliberately ignore
//      (renewals of things we don't sell, cancellations, billing issues) and reserve non-2xx for
//      "we genuinely failed, please retry" — returning 500 for an event type we simply don't handle
//      would have RevenueCat redelivering it forever.
//
// Auth is the shared secret configured on the RevenueCat webhook, compared in constant time against
// REVENUECAT_WEBHOOK_SECRET. Without it this endpoint is a public "give me embers" button.

import { createClient } from 'npm:@supabase/supabase-js@2';

// MONEY-CRITICAL. Must match src/lib/economy/iap.ts and src/lib/economy/forge-pass.ts exactly, and
// both must match App Store Connect. Duplicated rather than imported because an edge function
// cannot reach into the app bundle.
//
// Because nothing in the type system connects these two copies, the pairing is enforced by
// `npm run check:iap` (scripts/check-iap-ids.js), which parses BOTH files and exits non-zero if the
// ids or the amounts disagree. Run it before any store-facing release — a silent drift here is a
// charged card and an empty account.
const FORGE_PASS_PRODUCT_ID = 'app.philoi.forge_pass.season';
//
// Amounts are the TOTAL granted (base + bonus) — the Pouch sells as "500 +50 bonus" and credits 550.
const EMBERS_BY_PRODUCT: Record<string, number> = {
  'app.philoi.embers.remnant': 200,
  'app.philoi.embers.pouch': 550,
  'app.philoi.embers.chest': 1_200,
  // Vault sells under two ids. The App Store keeps the original; Play had to be re-cut as `.vault2`
  // because `.vault` is stuck as a soft-deleted RevenueCat ghost on the Play app that Import skips
  // and "+ New" rejects. Both are LIVE and sellable — this is not a legacy id, which is why they
  // sit here and not in LEGACY_EMBERS_BY_PRODUCT.
  'app.philoi.embers.vault': 2_600,   // iOS / App Store
  'app.philoi.embers.vault2': 2_600,  // Android / Play
};

// RETIRED ids, still honoured. The app no longer sells these, but a purchase can outlive the build
// that started it — a PAYMENT_PENDING that clears days later, or someone on a build that predates the
// re-cut — and an unknown id here means a charged card and an empty account. Each grants exactly
// what it was sold as. Kept apart from EMBERS_BY_PRODUCT so `npm run check:iap` still pins the
// sellable set to the app exactly; the check separately forbids an id from appearing in both.
const LEGACY_EMBERS_BY_PRODUCT: Record<string, number> = {
  'app.philoi.embers.500': 500,
  'app.philoi.embers.1200': 1_200,
  'app.philoi.embers.2600': 2_600,
  'app.philoi.embers.7000': 7_000,
};

/**
 * Event types that MOVE VALUE TO THE USER. Everything else is acknowledged and dropped.
 *
 * NON_RENEWING_PURCHASE is the Forge Pass (it's a one-time-per-season product) and every ember
 * pack. INITIAL_PURCHASE/RENEWAL are here so that flipping the Pass to an auto-renewing
 * subscription later doesn't need a webhook change. UNCANCELLATION restores an entitlement the user
 * had already paid for.
 *
 * Refunds and expirations are deliberately NOT handled: revoking a cosmetic someone has been
 * wearing, or clawing back embers they have already spent on a box, needs a product decision about
 * what a negative balance even means. Logged and ignored until that decision exists.
 */
const GRANTING_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'NON_RENEWING_PURCHASE',
  'RENEWAL',
  'UNCANCELLATION',
]);

// ─────────────────────────────── Philoi+ (0313) ───────────────────────────────
// MONEY-CRITICAL. Must match PHILOI_PLUS_PLANS in src/lib/economy/iap.ts (pinned by check:iap).
// Philoi+ is a subscription, so unlike embers it has a lifecycle: every event below WRITES the
// membership row (plus_set_membership), which is what equip_cosmetic checks server-side. The client
// also reads RevenueCat directly for display; this row is the server's source of truth.
const PHILOI_PLUS_PRODUCTS = new Set([
  'app.philoi.plus.monthly',
  'app.philoi.plus.semester',
  'app.philoi.plus.annual',
]);
/** Semester may be sold as a NON-renewing 4-month pass (neither store has a 4-month auto-renew).
 *  If RevenueCat sends no expiration for it, the pass runs this long from purchase. */
const SEMESTER_PASS_MS = 122 * 24 * 60 * 60 * 1000;

/** Events after which the member HAS Philoi+ (until expiration_at_ms). CANCELLATION only turns off
 *  auto-renew — access runs to the period end — so it is an "active until" write too. */
const PLUS_ACTIVE_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'NON_RENEWING_PURCHASE',
  'RENEWAL',
  'UNCANCELLATION',
  'PRODUCT_CHANGE',
  'CANCELLATION',
  'BILLING_ISSUE',
  'SUBSCRIPTION_EXTENDED',
  'TEMPORARY_ENTITLEMENT_GRANT',
]);
/** Events after which access has ended. */
const PLUS_ENDED_EVENTS = new Set(['EXPIRATION', 'SUBSCRIPTION_PAUSED']);

function plusExpiry(event: Record<string, unknown>, productId: string): string | null {
  const exp = Number(event.expiration_at_ms ?? 0);
  if (exp > 0) return new Date(exp).toISOString();
  if (productId === 'app.philoi.plus.semester') {
    const bought = Number(event.purchased_at_ms ?? 0) || Date.now();
    return new Date(bought + SEMESTER_PASS_MS).toISOString();
  }
  return null; // lifetime / unknown: active with no expiry
}

/** Timing-safe compare, so the secret can't be recovered a byte at a time. */
function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i += 1) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  const expected = Deno.env.get('REVENUECAT_WEBHOOK_SECRET');
  if (!expected) {
    // Refuse to run unauthenticated rather than defaulting open. 500 so RevenueCat retries once the
    // secret is actually configured, instead of silently discarding real purchases.
    console.error('[revenuecat] REVENUECAT_WEBHOOK_SECRET is not set — refusing to process');
    return new Response('Webhook not configured', { status: 500 });
  }
  if (!secretMatches(req.headers.get('Authorization'), expected)) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: { event?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    // Malformed JSON will never become valid on retry.
    return new Response('Bad request', { status: 400 });
  }

  const event = body.event;
  if (!event || typeof event.id !== 'string') {
    return new Response('Bad request', { status: 400 });
  }

  const eventId = event.id as string;
  const eventType = String(event.type ?? '');
  const appUserId = String(event.app_user_id ?? '');
  // Google Play subscriptions arrive as `productId:basePlanId` (app.philoi.plus.monthly:monthly).
  // Every table below is keyed by the base id, so strip the base plan; App Store ids have no colon.
  const productId = String(event.product_id ?? '').split(':')[0];
  // "SANDBOX" | "PRODUCTION". StoreKit/Play sandbox purchases (TestFlight, internal testing, license
  // testers) fire real webhooks before an IAP is ever approved for sale — and they cost nothing. If
  // we grant on those, anyone on a test build gets the Flame Pass and every ember pack for free. We
  // honour sandbox ONLY for sanctioned dev/test accounts (so IAP testing still works); for everyone
  // else a sandbox event is acknowledged and dropped.
  // (Ported into the launch integration branch from the main tree's uncommitted copy, so deploying
  // this branch does not drop the ember/Pass gate. handlePlus applies the same rule to Philoi+.)
  const environment = String(event.environment ?? '');

  if (PHILOI_PLUS_PRODUCTS.has(productId)) {
    return handlePlus(event, eventId, eventType, appUserId, productId);
  }

  if (!GRANTING_EVENTS.has(eventType)) {
    // Acknowledged on purpose — see the note about 200 meaning "stop sending this".
    console.log(`[revenuecat] ignoring ${eventType} (${eventId})`);
    return new Response(JSON.stringify({ ok: true, ignored: eventType }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const isPass = productId === FORGE_PASS_PRODUCT_ID;
  const embers = EMBERS_BY_PRODUCT[productId] ?? LEGACY_EMBERS_BY_PRODUCT[productId] ?? 0;

  if (!isPass && embers === 0) {
    // A product we don't recognise. Loud, because it almost certainly means a product id was
    // created in App Store Connect that doesn't match this file — a purchase that charges real
    // money and grants nothing. Still 200: retrying won't teach us the id.
    console.error(`[revenuecat] UNKNOWN PRODUCT "${productId}" on ${eventType} (${eventId}) — granted nothing`);
    return new Response(JSON.stringify({ ok: true, unknownProduct: productId }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const service = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  const { data: userId, error: lookupError } = await service.rpc('profile_id_for_app_user', {
    p_app_user_id: appUserId,
  });

  if (lookupError) {
    console.error('[revenuecat] user lookup failed', lookupError);
    return new Response('Lookup failed', { status: 500 });
  }

  if (!userId) {
    // An anonymous RevenueCat id, or an account deleted since purchase. Retrying cannot fix either,
    // so acknowledge — but log loudly, because this is somebody who paid and got nothing.
    console.error(`[revenuecat] NO PROFILE for app_user_id "${appUserId}" on ${eventId} — granted nothing`);
    return new Response(JSON.stringify({ ok: true, unmatchedUser: appUserId }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Sandbox gate. A sandbox purchase is free and fires a real webhook before the IAP is ever
  // approved for sale — so honouring it for ordinary users hands out the Flame Pass and every ember
  // pack for nothing.
  //
  // THE REVIEW EXCEPTION: Apple/Google review testers exercise the IAP in the SAME store sandbox. If
  // their purchase doesn't grant the product, the IAP is rejected as non-functional. So while the
  // IAPs are under review, HONOR_SANDBOX_IAP=true keeps every sandbox grant working. Once the IAPs
  // are approved and real purchases arrive as PRODUCTION, unset that env var: sandbox then grants
  // ONLY for dev/test accounts, and ordinary test-build users can no longer mint a free Pass.
  const honorSandbox = Deno.env.get('HONOR_SANDBOX_IAP') === 'true';
  if (environment !== 'PRODUCTION' && !honorSandbox) {
    const { data: prof } = await service
      .from('profiles')
      .select('is_dev, is_test')
      .eq('id', userId)
      .maybeSingle();
    const sanctioned = Boolean(prof?.is_dev || prof?.is_test);
    if (!sanctioned) {
      console.warn(
        `[revenuecat] dropping ${environment || 'NON-PROD'} ${eventType} ${productId} for non-tester ${userId} (${eventId}) — granted nothing`
      );
      return new Response(JSON.stringify({ ok: true, droppedSandbox: environment || 'non-production' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const { data, error } = await service.rpc('grant_iap_purchase', {
    p_event_id: eventId,
    p_user: userId,
    p_event_type: eventType,
    p_product_id: productId,
    p_embers: embers,
    p_is_pass: isPass,
    p_payload: event,
  });

  if (error) {
    // A real failure — the DB was unreachable, or grant_forge_pass refused because the season is
    // closed. 500 so RevenueCat retries; the event id keeps that retry safe.
    console.error(`[revenuecat] grant failed for ${eventId}`, error);
    return new Response('Grant failed', { status: 500 });
  }

  console.log(`[revenuecat] ${eventType} ${productId} → user ${userId}`, data);
  return new Response(JSON.stringify({ ok: true, result: data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Philoi+ lifecycle → plus_memberships (source 'store'). Idempotent: it is a state write, not a
 *  credit, so a redelivered event just rewrites the same row. */
async function handlePlus(
  event: Record<string, unknown>,
  eventId: string,
  eventType: string,
  appUserId: string,
  productId: string
): Promise<Response> {
  const active = PLUS_ACTIVE_EVENTS.has(eventType);
  if (!active && !PLUS_ENDED_EVENTS.has(eventType)) {
    console.log(`[revenuecat] plus: ignoring ${eventType} (${eventId})`);
    return json({ ok: true, ignored: eventType });
  }

  const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: userId, error: lookupError } = await service.rpc('profile_id_for_app_user', {
    p_app_user_id: appUserId,
  });
  if (lookupError) {
    console.error('[revenuecat] plus: user lookup failed', lookupError);
    return new Response('Lookup failed', { status: 500 });
  }
  if (!userId) {
    console.error(`[revenuecat] plus: NO PROFILE for app_user_id "${appUserId}" on ${eventId}`);
    return json({ ok: true, unmatchedUser: appUserId });
  }

  // Same sandbox rule as the ember/Pass path in the handler above: a
  // sandbox purchase is free, so it grants Philoi+ only to dev/test accounts unless
  // HONOR_SANDBOX_IAP=true (store review). Without this a TestFlight build is free Philoi+.
  const environment = String(event.environment ?? '');
  if (environment !== 'PRODUCTION' && Deno.env.get('HONOR_SANDBOX_IAP') !== 'true') {
    const { data: prof } = await service.from('profiles').select('is_dev, is_test').eq('id', userId).maybeSingle();
    if (!(prof?.is_dev || prof?.is_test)) {
      console.warn(`[revenuecat] plus: dropping ${environment || 'NON-PROD'} ${eventType} for non-tester ${userId} (${eventId})`);
      return json({ ok: true, droppedSandbox: environment || 'non-production' });
    }
  }

  const { data, error } = await service.rpc('plus_set_membership', {
    p_user: userId,
    p_source: 'store',
    p_active: active,
    p_product_id: productId,
    p_expires_at: active ? plusExpiry(event, productId) : new Date().toISOString(),
  });
  if (error) {
    console.error(`[revenuecat] plus: write failed for ${eventId}`, error);
    return new Response('Membership write failed', { status: 500 });
  }
  console.log(`[revenuecat] plus ${eventType} ${productId} → user ${userId} member=${String(data)}`);
  return json({ ok: true, member: data });
}
