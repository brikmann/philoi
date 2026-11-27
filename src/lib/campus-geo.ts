import type { LivePlace } from '@/lib/api/presence';

// Client-side venue detection for the v2 Map (FIX-E). The SAME equirectangular test set_presence
// runs (0308 §3), so "You're at X" here is the venue the server will snap the fix to. Pure: the
// fix is an argument, never stored.

const M_PER_DEG = 111320;

export function metresBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dy = (aLat - bLat) * M_PER_DEG;
  const dx = (aLng - bLng) * M_PER_DEG * Math.cos((bLat * Math.PI) / 180);
  return Math.sqrt(dx * dx + dy * dy);
}

/** The venue whose radius contains the fix, nearest first; null when the fix is on no venue. */
export function placeAt(
  lat: number,
  lng: number,
  places: LivePlace[],
  radii: Map<string, number>
): LivePlace | null {
  let best: { p: LivePlace; d: number } | null = null;
  for (const p of places) {
    const d = metresBetween(p.lat, p.lng, lat, lng);
    if (d <= (radii.get(p.place_id) ?? 80) && (!best || d < best.d)) best = { p, d };
  }
  return best?.p ?? null;
}

/** Within this distance of the registry's centroid, the map frames you alongside the venues. */
export const ON_CAMPUS_M = 1500;

export function centroid(places: LivePlace[]): { lat: number; lng: number } | null {
  if (places.length === 0) return null;
  return {
    lat: places.reduce((s, p) => s + p.lat, 0) / places.length,
    lng: places.reduce((s, p) => s + p.lng, 0) / places.length,
  };
}

/**
 * Directions to a VENUE (never a person's fix): Apple Maps on iOS, a geo: intent on Android.
 * The coordinates are the registry's venue centroid, which is what friends_on_map returns.
 */
export function venueDirectionsUrl(os: string, lat: number, lng: number, name: string): string {
  const q = encodeURIComponent(name);
  return os === 'ios'
    ? `http://maps.apple.com/?daddr=${lat},${lng}&q=${q}`
    : `geo:${lat},${lng}?q=${lat},${lng}(${q})`;
}
