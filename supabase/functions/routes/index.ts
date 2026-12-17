// Supabase Edge Function: routes (spec 24 item 5, mock E)
// The in-app walking route preview: POST { origin: {lat,lng}, destination: {lat,lng} } →
//   { duration_s, distance_m, polyline, steps: [{ instruction, maneuver, start, end }], cached }
//
// Google Routes API v2 computeRoutes, travelMode WALK, with the SERVER key (GOOGLE_MAPS_SERVER_KEY,
// the same secret geocode uses). The key never leaves this function.
//
// BILLING. The field mask is the route's duration, distance, encoded polyline and the steps'
// navigation instruction + start/end — no traffic, no tolls, no waypoints, no side-of-road/heading
// modifiers — so every call bills as "Compute Routes Essentials" (10,000 free a month, then
// $5 per 1,000 at the time of writing). Adding a Pro/Enterprise feature here changes the SKU for
// every call: check the SKU list before widening the request.
//
// CACHE. 60 s per (origin, destination) rounded to a ~20 m grid, IN MEMORY: per isolate, lost on a
// cold start, never shared between isolates. Good enough at campus volume: its job is to absorb
// re-renders and two phones on the same walk, not to be a durable store. Each user is also held to
// UPSTREAM_PER_USER calls per 10 minutes (in memory too) so a misbehaving client can't run up a bill.
//
// COUNTING. There is no PostHog server key/helper in _shared, so each upstream call writes one
// structured log line ({"evt":"routes_upstream_call",...}, searchable in the function logs) and the
// response says `cached`, which the app sends to PostHog as `directions_route_fetched`
// (upstream = !cached). Neither carries a coordinate.
//
// PRIVACY. Coordinates are used for the one request and the 60 s cache entry, and are never logged
// or stored. The caller must be signed in (JWT checked below; verify_jwt is on by default).
//
// Deploy: supabase functions deploy routes   (NOT deployed by the agent that wrote it)

import { createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';

const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const FIELD_MASK = [
  'routes.duration',
  'routes.distanceMeters',
  'routes.polyline.encodedPolyline',
  'routes.legs.steps.navigationInstruction',
  'routes.legs.steps.startLocation',
  'routes.legs.steps.endLocation',
].join(',');

const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 500;
/** ~20 m of latitude. Longitude cells are widened by 1/cos(lat) so they stay ~20 m wide. */
const GRID_DEG = 0.00018;
/** Longer than any campus walk; past this the app shows its estimate instead of paying for a route. */
const MAX_DISTANCE_M = 25_000;
const UPSTREAM_PER_USER = 20;
const UPSTREAM_WINDOW_MS = 10 * 60_000;

type LatLng = { lat: number; lng: number };
type Step = { instruction: string; maneuver: string | null; start: LatLng; end: LatLng };
type RouteBody = { duration_s: number; distance_m: number; polyline: string; steps: Step[] };

const cache = new Map<string, { at: number; body: RouteBody }>();
const upstreamByUser = new Map<string, number[]>();

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

function isLatLng(x: unknown): x is LatLng {
  const p = x as LatLng | null;
  return (
    !!p &&
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
  );
}

function snap(p: LatLng): LatLng {
  const lngDeg = GRID_DEG / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180));
  return {
    lat: Math.round(p.lat / GRID_DEG) * GRID_DEG,
    lng: Math.round(p.lng / lngDeg) * lngDeg,
  };
}

function haversineM(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function cacheGet(key: string): RouteBody | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.body;
}

function cachePut(key: string, body: RouteBody) {
  cache.set(key, { at: Date.now(), body });
  // Map iterates in insertion order: the first keys are the oldest.
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/** true = this user may make another upstream call now (and it is counted). */
function takeUpstreamSlot(userId: string): boolean {
  const now = Date.now();
  const recent = (upstreamByUser.get(userId) ?? []).filter((t) => now - t < UPSTREAM_WINDOW_MS);
  if (recent.length >= UPSTREAM_PER_USER) {
    upstreamByUser.set(userId, recent);
    return false;
  }
  recent.push(now);
  upstreamByUser.set(userId, recent);
  return true;
}

function toLatLng(loc: unknown): LatLng | null {
  const ll = (loc as { latLng?: { latitude?: number; longitude?: number } } | null)?.latLng;
  if (!ll || typeof ll.latitude !== 'number' || typeof ll.longitude !== 'number') return null;
  return { lat: ll.latitude, lng: ll.longitude };
}

/** "123s" → 123. */
function parseDuration(d: unknown): number | null {
  if (typeof d !== 'string') return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(d);
  return m ? Math.round(Number(m[1])) : null;
}

function parseRoute(data: unknown): RouteBody | null {
  const route = (data as { routes?: unknown[] } | null)?.routes?.[0] as
    | {
        duration?: string;
        distanceMeters?: number;
        polyline?: { encodedPolyline?: string };
        legs?: { steps?: { navigationInstruction?: { instructions?: string; maneuver?: string }; startLocation?: unknown; endLocation?: unknown }[] }[];
      }
    | undefined;
  if (!route) return null;
  const duration = parseDuration(route.duration);
  const polyline = route.polyline?.encodedPolyline;
  if (duration == null || !polyline) return null;
  const steps: Step[] = [];
  for (const leg of route.legs ?? []) {
    for (const s of leg.steps ?? []) {
      const start = toLatLng(s.startLocation);
      const end = toLatLng(s.endLocation);
      if (!start || !end) continue;
      steps.push({
        instruction: (s.navigationInstruction?.instructions ?? '').trim(),
        maneuver: s.navigationInstruction?.maneuver ?? null,
        start,
        end,
      });
    }
  }
  return { duration_s: duration, distance_m: Math.round(route.distanceMeters ?? 0), polyline, steps };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Missing Authorization header.' }, 401);
  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) return json({ error: 'Not authenticated.' }, 401);

  const body = (await req.json().catch(() => null)) as { origin?: unknown; destination?: unknown } | null;
  if (!isLatLng(body?.origin) || !isLatLng(body?.destination)) return json({ error: 'origin and destination {lat,lng} required.' }, 400);
  const origin = snap(body.origin);
  const destination = snap(body.destination);
  if (haversineM(origin, destination) > MAX_DISTANCE_M) return json({ error: 'too_far' }, 422);

  const key = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}>${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;
  const hit = cacheGet(key);
  if (hit) return json({ ...hit, cached: true });

  const apiKey = Deno.env.get('GOOGLE_MAPS_SERVER_KEY');
  if (!apiKey) return json({ error: 'not_configured' }, 503);
  if (!takeUpstreamSlot(user.id)) return json({ error: 'rate_limited' }, 429);

  const t0 = Date.now();
  let status = 0;
  try {
    const res = await fetch(ROUTES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': FIELD_MASK },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
        destination: { location: { latLng: { latitude: destination.lat, longitude: destination.lng } } },
        travelMode: 'WALK',
        languageCode: 'en',
        units: 'METRIC',
      }),
      signal: AbortSignal.timeout(8_000),
    });
    status = res.status;
    const data = await res.json().catch(() => null);
    const route = res.ok ? parseRoute(data) : null;
    console.log(
      JSON.stringify({ evt: 'routes_upstream_call', sku: 'compute_routes_essentials', status, ok: !!route, ms: Date.now() - t0 }),
    );
    if (!route) {
      // Google's own status word (e.g. PERMISSION_DENIED when the Routes API isn't enabled on the key)
      // so a misconfigured key is diagnosable from the client; never the key or Google's message body.
      const reason = (data as { error?: { status?: unknown } } | null)?.error?.status;
      return json({ error: res.ok ? 'no_route' : 'upstream_error', upstream_status: status, reason: typeof reason === 'string' ? reason : null }, 502);
    }
    cachePut(key, route);
    return json({ ...route, cached: false });
  } catch (e) {
    console.log(
      JSON.stringify({ evt: 'routes_upstream_call', sku: 'compute_routes_essentials', status, ok: false, ms: Date.now() - t0, error: String(e).slice(0, 120) }),
    );
    return json({ error: 'upstream_error' }, 502);
  }
});
