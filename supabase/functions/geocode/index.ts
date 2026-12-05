// Supabase Edge Function: geocode
// Maps backend for Philoi. Two jobs, both server-side so the Google key is never in the client:
//   1) reverse  — GPS lat/lng -> nearest campus place (for auto-location posts/presence, venue-out privacy)
//   2) forward  — an address/venue string -> {lat,lng, formatted} (for off-campus club events)
//
// Why server-side: the client never holds the Maps key; we return only the snapped venue (never raw
// lat/long to other users) which satisfies the consent/venue-out rule in the direction doc.
//
// Secret required (set via `supabase secrets set`):  GOOGLE_MAPS_SERVER_KEY
// (a *server* key, restricted by API + optionally by IP — NOT the iOS/Android client keys)
//
// Deploy:  supabase functions deploy geocode
// Call:    POST { mode: 'reverse', lat, lng }  |  { mode: 'forward', query }

import { createClient } from 'jsr:@supabase/supabase-js@2';

const GOOGLE_KEY = Deno.env.get('GOOGLE_MAPS_SERVER_KEY')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON = Deno.env.get('SUPABASE_ANON_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// How close (metres) a GPS fix must be to a campus place to "snap" to it.
const SNAP_RADIUS_M = 120;

function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const body = await req.json();
    const mode = body.mode as 'reverse' | 'forward';

    // Auth: require the caller's JWT so only signed-in users geocode (rate-abuse guard).
    const authz = req.headers.get('Authorization') ?? '';
    const supa = createClient(SUPABASE_URL, SUPABASE_ANON, { global: { headers: { Authorization: authz } } });
    const { data: userRes } = await supa.auth.getUser();
    if (!userRes?.user) return json({ error: 'unauthorized' }, 401);

    if (mode === 'reverse') {
      const { lat, lng } = body as { lat: number; lng: number };
      if (typeof lat !== 'number' || typeof lng !== 'number') return json({ error: 'lat/lng required' }, 400);

      // 1) Snap to a campus place first (our own registry, campus-scoped via RLS + my_verified_campus()).
      const { data: places } = await supa
        .from('campus_places')
        .select('id, name, lat, lng, category')
        .not('lat', 'is', null);

      let best: { id: string; name: string; category: string | null; dist: number } | null = null;
      for (const p of places ?? []) {
        const d = haversine(lat, lng, p.lat as number, p.lng as number);
        if (!best || d < best.dist) best = { id: p.id, name: p.name, category: p.category, dist: d };
      }
      if (best && best.dist <= SNAP_RADIUS_M) {
        return json({ snapped: true, place_id: best.id, name: best.name, category: best.category, distance_m: Math.round(best.dist) });
      }

      // 2) Not on campus -> coarse label from Google (neighbourhood/premise), never stored as raw GPS.
      const g = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&result_type=point_of_interest|premise|neighborhood&key=${GOOGLE_KEY}`,
      ).then((r) => r.json());
      const label = g.results?.[0]?.formatted_address ?? null;
      return json({ snapped: false, place_id: null, name: label });
    }

    if (mode === 'forward') {
      const { query } = body as { query: string };
      if (!query?.trim()) return json({ error: 'query required' }, 400);
      // Off-campus event location -> coordinates + a clean formatted address + a place_id we can reuse.
      const g = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&key=${GOOGLE_KEY}`,
      ).then((r) => r.json());
      const top = g.results?.[0];
      if (!top) return json({ error: 'not_found' }, 404);
      return json({
        lat: top.geometry.location.lat,
        lng: top.geometry.location.lng,
        formatted: top.formatted_address,
        google_place_id: top.place_id,
      });
    }

    return json({ error: 'mode must be reverse|forward' }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}
