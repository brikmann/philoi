// Venue boundaries for auto check-in (spec 21 §B). PURE: no React, no native, no '@/' imports, so
// scripts/check-checkin.mts can run it under plain Node.
//
// A venue is a GeoJSON Polygon (0325 campus_places.geofence) when one is seeded, otherwise its
// registry centre + radius_m (the same circle set_presence snaps to, 0308 §3). Distances use the
// equirectangular approximation set_presence uses: exact enough at campus scale (< 2 km).

import type { Sample } from './checkin-machine';

const M_PER_DEG = 111320;

/** GeoJSON Polygon: rings of [lng, lat]; ring 0 is the outer boundary, the rest are holes. */
export type GeoJsonPolygon = { type: 'Polygon'; coordinates: number[][][] };

export type PlaceFence = {
  id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  radiusM: number;
  /** Outer ring + holes as [lng, lat] pairs, or null → the centre + radius circle. */
  polygon: number[][][] | null;
};

export function metresBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dy = (aLat - bLat) * M_PER_DEG;
  const dx = (aLng - bLng) * M_PER_DEG * Math.cos((bLat * Math.PI) / 180);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Parse the RPC's geofence column (jsonb or a JSON string). Anything malformed → null (circle). */
export function parsePolygon(raw: unknown): number[][][] | null {
  let g: unknown = raw;
  if (typeof g === 'string') {
    try {
      g = JSON.parse(g);
    } catch {
      return null;
    }
  }
  if (!g || typeof g !== 'object') return null;
  const poly = g as Partial<GeoJsonPolygon>;
  if (poly.type !== 'Polygon' || !Array.isArray(poly.coordinates) || poly.coordinates.length === 0) return null;
  const rings = poly.coordinates.filter(
    (ring) =>
      Array.isArray(ring) &&
      ring.length >= 4 &&
      ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))
  );
  return rings.length > 0 && rings[0] === poly.coordinates[0] ? rings : null;
}

/** Ray-casting on one ring ([lng, lat] pairs). */
function inRing(lat: number, lng: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(lat: number, lng: number, rings: number[][][]): boolean {
  if (!inRing(lat, lng, rings[0])) return false;
  for (let h = 1; h < rings.length; h++) if (inRing(lat, lng, rings[h])) return false;
  return true;
}

/** Metres from the point to the nearest edge of any ring (local flat projection around the point). */
function metresToEdge(lat: number, lng: number, rings: number[][][]): number {
  const k = Math.cos((lat * Math.PI) / 180) * M_PER_DEG;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const ax = (ring[i][0] - lng) * k;
      const ay = (ring[i][1] - lat) * M_PER_DEG;
      const bx = (ring[i + 1][0] - lng) * k;
      const by = (ring[i + 1][1] - lat) * M_PER_DEG;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/**
 * Signed distance past the venue's edge: <= 0 inside (how far in), > 0 outside (how far out).
 */
export function metresPastEdge(fence: PlaceFence, lat: number, lng: number): number {
  if (fence.polygon) {
    const d = metresToEdge(lat, lng, fence.polygon);
    return pointInPolygon(lat, lng, fence.polygon) ? -d : d;
  }
  return metresBetween(lat, lng, fence.lat, fence.lng) - fence.radiusM;
}

/**
 * Grace around a building OUTLINE for check-in. Indoor GPS sits 10–40 m off, and the outlines are
 * tight: Peters is ~2,350 m² (a ~27 m radius), the cafés 150–600 m². With no grace, a 30 m-accurate
 * fix in the middle of Peters still landed outside its walls most of the time and never checked in
 * (Noah, 2026-12-15). Circle venues need none: their radius_m was already drawn loose.
 */
export const OUTLINE_SLACK_M = 25;

/** Metres past the venue's edge as check-in judges it: an outline's walls sit OUTLINE_SLACK_M further out. */
export function metresPastZone(fence: PlaceFence, lat: number, lng: number): number {
  return metresPastEdge(fence, lat, lng) - (fence.polygon ? OUTLINE_SLACK_M : 0);
}

/**
 * The venue the point is in. Strictly inside an outline (or circle) beats only being in some
 * outline's grace band, so standing inside Peters is never claimed by a neighbour's slack. Within a
 * tier, overlapping venues → the one whose centre is nearest (a café inside a hall wins the hall).
 */
export function fenceAt(lat: number, lng: number, fences: readonly PlaceFence[]): PlaceFence | null {
  let strict: { f: PlaceFence; d: number } | null = null;
  let grace: { f: PlaceFence; d: number } | null = null;
  for (const f of fences) {
    const past = metresPastEdge(f, lat, lng);
    if (past - (f.polygon ? OUTLINE_SLACK_M : 0) > 0) continue;
    const d = metresBetween(lat, lng, f.lat, f.lng);
    if (past <= 0) {
      if (!strict || d < strict.d) strict = { f, d };
    } else if (!grace || d < grace.d) {
      grace = { f, d };
    }
  }
  return (strict ?? grace)?.f ?? null;
}

/**
 * One device fix as the check-in machine sees it: which venue contains it, and how far past the
 * checked-in venue's zone it is. The engine's evaluate() and scripts/sim-presence.test.ts both build
 * the machine's input here, so the simulation runs the app's exact geometry.
 */
export function sampleFor(
  t: number,
  fix: { lat: number; lng: number; accuracy: number | null },
  fences: readonly PlaceFence[],
  checkedIn: string | null
): Sample {
  const inside = fenceAt(fix.lat, fix.lng, fences);
  const checkedFence = checkedIn ? fences.find((f) => f.id === checkedIn) : undefined;
  return {
    t,
    accuracy: fix.accuracy,
    insideId: inside?.id ?? null,
    pastCheckedInEdgeM: checkedFence ? metresPastZone(checkedFence, fix.lat, fix.lng) : null,
  };
}
