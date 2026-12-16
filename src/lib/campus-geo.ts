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

export type DirectionsApp = 'google' | 'apple';

/**
 * Walking directions (spec 23 §2). The destination is ONE of: a venue's registry centroid (what
 * friends_on_map returns as lat/lng), or a friend's live point while they are live-sharing with you.
 * Never anyone else's GPS: callers pick the point, this only formats it.
 *
 *   android            → Google Maps' universal URL (opens the app if installed, else the browser).
 *                        Not geo: — that only drops a pin, it never starts directions.
 *   ios + 'google'     → comgooglemaps:// (only offered when canOpenURL says it's installed).
 *   ios + 'apple'      → maps.apple.com over https, walking (dirflg=w).
 */
export function directionsUrl(opts: { os: string; lat: number; lng: number; label: string; app?: DirectionsApp }): string {
  const { os, lat, lng, label } = opts;
  const at = `${lat},${lng}`;
  if (os === 'ios') {
    if (opts.app === 'google') return `comgooglemaps://?daddr=${at}&directionsmode=walking`;
    return `https://maps.apple.com/?daddr=${at}&dirflg=w&q=${encodeURIComponent(label)}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=walking`;
}

/** Path factor over the straight line, and walking pace (spec 23 §2). */
const WALK_PATH_FACTOR = 1.3;
const WALK_M_PER_MIN = 80;
/** A fix older or wider than this is too stale to estimate from. 10 min, not spec 23's 2: iOS sends
 *  no new fix while you stand still (distance filter), so at 2 min the estimate vanished on a phone
 *  that hadn't moved (spec 24, map pass). Walking keeps fixes fresh, so an old fix means "still here". */
export const WALK_MAX_FIX_AGE_MS = 10 * 60_000;
export const WALK_MAX_FIX_ACCURACY_M = 100;

/** Great-circle metres (haversine). */
export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * "About a 4 min walk · 320 m", or null when my fix is missing, older than 10 min, or worse than
 * 100 m. Walk = straight line × 1.3 at 80 m/min, whole minutes (at least 1); metres to the nearest
 * 10, km with one decimal past 1 km.
 */
export function walkEstimate(
  from: { lat: number; lng: number; accuracy: number | null; at: number } | null,
  to: { lat: number; lng: number },
  now: number = Date.now()
): string | null {
  if (!from) return null;
  if (now - from.at > WALK_MAX_FIX_AGE_MS) return null;
  if (from.accuracy == null || from.accuracy > WALK_MAX_FIX_ACCURACY_M) return null;
  const path = haversineM(from.lat, from.lng, to.lat, to.lng) * WALK_PATH_FACTOR;
  const minutes = Math.max(1, Math.round(path / WALK_M_PER_MIN));
  const dist = path >= 1000 ? `${(Math.round(path / 100) / 10).toFixed(1)} km` : `${Math.round(path / 10) * 10} m`;
  // "an 8", "an 11", "an 18", "an 80": the article follows how the number is SAID.
  const article = minutes === 8 || minutes === 11 || minutes === 18 || (minutes >= 80 && minutes < 90) ? 'an' : 'a';
  return `About ${article} ${minutes} min walk · ${dist}`;
}
