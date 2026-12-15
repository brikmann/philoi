import type { SupabaseClient } from '@supabase/supabase-js';

import { fetchPlaceLiveCounts, fetchPlaceRadii } from '@/lib/api/presence';
import { supabase } from '@/lib/supabase';

import { parsePolygon, type PlaceFence } from './geofence';

// The venue boundaries auto check-in tests against. get_place_geofences (0325) returns my campus's
// venues with a GeoJSON polygon where one is seeded. Until 0325 is in prod the RPC is missing, and
// the fallback is the 0308 registry: place_live_counts (already scoped to my campus, which is what
// set_presence accepts) + each venue's radius_m, i.e. the exact circle set_presence snaps to.

const db = supabase as unknown as SupabaseClient;

type GeofenceRow = {
  id: string;
  campus: string | null;
  key: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  radius_m: number | null;
  geofence: unknown;
};

const DEFAULT_RADIUS_M = 80;

function isMissingServer(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42883';
}

export async function fetchPlaceFences(): Promise<PlaceFence[]> {
  const { data, error } = await db.rpc('get_place_geofences', { p_campus: null });
  if (!error && Array.isArray(data)) {
    return (data as GeofenceRow[])
      .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng))
      .map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        lat: r.lat,
        lng: r.lng,
        radiusM: r.radius_m ?? DEFAULT_RADIUS_M,
        polygon: parsePolygon(r.geofence),
      }));
  }
  if (error && !isMissingServer(error)) throw error;
  const [places, radii] = await Promise.all([fetchPlaceLiveCounts(), fetchPlaceRadii()]);
  return places.map((p) => ({
    id: p.place_id,
    name: p.name,
    category: p.category,
    lat: p.lat,
    lng: p.lng,
    radiusM: radii.get(p.place_id) ?? DEFAULT_RADIUS_M,
    polygon: null,
  }));
}
