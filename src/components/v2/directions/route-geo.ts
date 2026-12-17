import { haversineM } from '@/lib/campus-geo';
import type { LatLng, RouteStep } from '@/lib/directions';

// Pure geometry for the in-app route (spec 24 item 5): where am I along the route, how far off it,
// which step is next, and the straight-line estimate used when the Routes API is unavailable.

/** Recompute the route when I'm this far off it, or the friend has moved this far. */
export const OFF_ROUTE_M = 30;
export const TARGET_MOVED_M = 50;
/** …but never more often than this. */
export const REROUTE_MIN_MS = 30_000;
/** Within this of the destination: "You've arrived". */
export const ARRIVED_M = 15;

/** Fallback pace and path factor. 1.4 m/s walking; ×1.3 over the straight line, like the card's estimate. */
const WALK_M_PER_S = 1.4;
const PATH_FACTOR = 1.3;

export function metres(a: LatLng, b: LatLng): number {
  return haversineM(a.lat, a.lng, b.lat, b.lng);
}

/** Local flat projection around `o`, in metres (fine at walking scale). */
function toXY(p: LatLng, o: LatLng): { x: number; y: number } {
  return {
    x: (p.lng - o.lng) * 111_320 * Math.cos((o.lat * Math.PI) / 180),
    y: (p.lat - o.lat) * 111_320,
  };
}

/** How far `p` is from the route line, and how far along the route its nearest point is. */
export function projectOnRoute(p: LatLng, points: readonly LatLng[]): { offM: number; alongM: number } {
  if (points.length === 0) return { offM: Infinity, alongM: 0 };
  if (points.length === 1) return { offM: metres(p, points[0]), alongM: 0 };
  let best = { offM: Infinity, alongM: 0 };
  let walked = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = toXY(points[i], p);
    const b = toXY(points[i + 1], p);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2));
    const cx = a.x + t * dx;
    const cy = a.y + t * dy;
    const off = Math.sqrt(cx * cx + cy * cy);
    const segLen = Math.sqrt(len2);
    if (off < best.offM) best = { offM: off, alongM: walked + t * segLen };
    walked += segLen;
  }
  return best;
}

export function routeLength(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) total += metres(points[i], points[i + 1]);
  return total;
}

/** Each step's start, as a distance along the route. */
export function stepStarts(steps: readonly RouteStep[], points: readonly LatLng[]): number[] {
  return steps.map((s) => projectOnRoute(s.start, points).alongM);
}

/** The step I'm on: the last one that starts at or behind me (with a 5 m grace). */
export function currentStepIndex(alongM: number, starts: readonly number[]): number {
  let idx = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= alongM + 5) idx = i;
  return idx;
}

/** The straight-line estimate: haversine × 1.3 at 1.4 m/s. */
export function estimateWalk(from: LatLng, to: LatLng): { durationS: number; distanceM: number } {
  const distanceM = metres(from, to) * PATH_FACTOR;
  return { durationS: distanceM / WALK_M_PER_S, distanceM };
}

/** "4 min" (at least 1). */
export function formatMinutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/** "320 m" (nearest 10) or "1.2 km". */
export function formatDistance(m: number): string {
  if (m >= 1000) return `${(Math.round(m / 100) / 10).toFixed(1)} km`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}

/** "20s ago", "3 min ago". */
export function agoLabel(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`;
}
