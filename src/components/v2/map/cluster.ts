import type { PlaceCategory } from '../tokens';

// Pins, filters and clustering for the real map (spec 21 §A.4, §A.5, §A.7). Pure, no native.

/** The four map filters a venue can belong to (Friends is the people layer, not a venue group). */
export type MapGroup = 'campus' | 'food' | 'gym' | 'nightlife';
export type MapFilter = MapGroup | 'friends';
export const MAP_FILTERS: readonly MapFilter[] = ['campus', 'food', 'gym', 'nightlife', 'friends'];
export const MAP_FILTER_LABEL: Record<MapFilter, string> = {
  campus: 'Campus',
  food: 'Food',
  gym: 'Gym',
  nightlife: 'Nightlife',
  friends: 'Friends',
};

/** UI mapping from the registry's categories (CONTRACT): Campus = study + social. */
export function groupOf(category: PlaceCategory | string): MapGroup {
  if (category === 'food') return 'food';
  if (category === 'gym') return 'gym';
  if (category === 'night') return 'nightlife';
  return 'campus';
}

/** Category pin colours, from the V4 mock (.uni / .food / .gym / .night). */
export const MAP_GROUP_COLOR: Record<MapGroup, string> = {
  campus: '#6a4cff',
  food: '#ff8a3d',
  gym: '#1aa3a3',
  nightlife: '#e0368f',
};

/**
 * Which layers show. An empty set is "All" (the default): every venue group plus friends.
 * Picking chips narrows to exactly those; tapping All resets.
 */
export function showsGroup(selected: ReadonlySet<MapFilter>, g: MapFilter): boolean {
  return selected.size === 0 || selected.has(g);
}

export function toggleFilter(selected: ReadonlySet<MapFilter>, f: MapFilter): Set<MapFilter> {
  const next = new Set(selected);
  if (next.has(f)) next.delete(f);
  else next.add(f);
  // every chip picked reads the same as All
  return next.size === MAP_FILTERS.length ? new Set() : next;
}

export type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

export type Clusterable = { id: string; lat: number; lng: number; count: number | null };

export type Cluster<T extends Clusterable> =
  | { kind: 'single'; item: T }
  | { kind: 'cluster'; key: string; lat: number; lng: number; items: T[]; count: number | null };

/** Grid cell, in screen points. Pins closer than this on screen merge when zoomed out. */
const CELL_PT = 72;
/** At or under this span (≈ 600 m across), never cluster: the campus core is readable pin by pin. */
const NO_CLUSTER_LNG_DELTA = 0.008;

/**
 * Simple grid clustering: bucket venues by a cell sized CELL_PT on screen at the current zoom.
 * A bucket of one is a pin; more is a cluster at the bucket's mean with the summed count (null if
 * every member's count is null — under the privacy threshold a number is never painted).
 */
export function clusterPlaces<T extends Clusterable>(items: readonly T[], region: Region | null, widthPt: number): Cluster<T>[] {
  if (!region || widthPt <= 0 || region.longitudeDelta <= NO_CLUSTER_LNG_DELTA) {
    return items.map((item) => ({ kind: 'single', item }));
  }
  const cellLng = (region.longitudeDelta / widthPt) * CELL_PT;
  const cellLat = cellLng * Math.cos((region.latitude * Math.PI) / 180);
  const buckets = new Map<string, T[]>();
  for (const it of items) {
    const key = `${Math.floor(it.lng / cellLng)}:${Math.floor(it.lat / cellLat)}`;
    const b = buckets.get(key);
    if (b) b.push(it);
    else buckets.set(key, [it]);
  }
  const out: Cluster<T>[] = [];
  for (const [key, b] of buckets) {
    if (b.length === 1) {
      out.push({ kind: 'single', item: b[0] });
      continue;
    }
    const counted = b.filter((x) => x.count != null);
    out.push({
      kind: 'cluster',
      key,
      lat: b.reduce((s, x) => s + x.lat, 0) / b.length,
      lng: b.reduce((s, x) => s + x.lng, 0) / b.length,
      items: b,
      count: counted.length ? counted.reduce((s, x) => s + (x.count ?? 0), 0) : null,
    });
  }
  return out;
}

/**
 * A count as painted on a pin: a whole number with thousands separators ("312", "1,240"), never
 * "312.0". Defensive about the wire: a numeric that arrives as a string or a float still paints whole.
 */
export function formatCount(n: number | string | null | undefined): string | null {
  if (n == null) return null;
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return null;
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Screen offset (points) of a coordinate from the region's centre. Mercator: a degree of latitude
 * spans 1/cos(lat) the points of a degree of longitude. */
function toScreen(lat: number, lng: number, region: Region, widthPt: number): { x: number; y: number } {
  const ptPerDeg = widthPt / region.longitudeDelta;
  return {
    x: (lng - region.longitude) * ptPerDeg,
    y: ((region.latitude - lat) * ptPerDeg) / Math.cos((region.latitude * Math.PI) / 180),
  };
}

export type LabelCandidate = { id: string; lat: number; lng: number; name: string; count: string | null; priority: number };

/** A venue pin's footprint in points: [name][count] pill (max 170 wide) + its 6 pt tail, anchored bottom-centre. */
export function pinSize(name: string, count: string | null): { w: number; h: number } {
  const text = Math.min(name.length * 6.4, 150);
  const badge = count ? 4 + Math.max(18, count.length * 6.6 + 10) : 0;
  return { w: Math.min(170, 8 + text + badge + (count ? 4 : 8)), h: 28 };
}

/**
 * DECLUTTER (spec 24 §3a): which venue pins keep their full name label at this zoom. Grid clusters
 * stop at ~600 m across, but below that a 170-pt label is ~150 m wide at zoom 17, and Laurier's core
 * (Concourse / Turret / Fred Nichols / Terrace / Quad sit within 60 m) painted one illegible heap.
 * Greedy by priority: a pin whose label box would hit an already-placed one becomes a compact dot
 * (tap still opens its sheet). Obstacles (cluster bubbles) are placed first.
 */
export function declutter(
  items: readonly LabelCandidate[],
  region: Region | null,
  widthPt: number,
  obstacles: readonly { lat: number; lng: number; w: number; h: number }[] = []
): Set<string> {
  if (!region || widthPt <= 0) return new Set(items.map((i) => i.id));
  type Box = { l: number; r: number; t: number; b: number };
  const placed: Box[] = obstacles.map((o) => {
    const p = toScreen(o.lat, o.lng, region, widthPt);
    return { l: p.x - o.w / 2, r: p.x + o.w / 2, t: p.y - o.h / 2, b: p.y + o.h / 2 };
  });
  const PAD = 2;
  const hits = (a: Box) => placed.some((b) => a.l < b.r + PAD && a.r + PAD > b.l && a.t < b.b + PAD && a.b + PAD > b.t);
  const order = [...items].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const out = new Set<string>();
  for (const it of order) {
    const p = toScreen(it.lat, it.lng, region, widthPt);
    const { w, h } = pinSize(it.name, it.count);
    const box = { l: p.x - w / 2, r: p.x + w / 2, t: p.y - h, b: p.y };
    if (hits(box)) continue;
    placed.push(box);
    out.add(it.id);
  }
  return out;
}

/**
 * Points that would sit on top of each other on screen (within `radiusPt`), grouped: live friends
 * sharing from the same corner become one stacked avatar with "+N" instead of a pile of faces.
 * Without a region (first frame) every point is its own group.
 */
export function groupByScreen<T extends { lat: number; lng: number }>(
  items: readonly T[],
  region: Region | null,
  widthPt: number,
  radiusPt = 34
): T[][] {
  if (!region || widthPt <= 0) return items.map((i) => [i]);
  const groups: { x: number; y: number; items: T[] }[] = [];
  for (const it of items) {
    const p = toScreen(it.lat, it.lng, region, widthPt);
    const g = groups.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < radiusPt);
    if (g) g.items.push(it);
    else groups.push({ x: p.x, y: p.y, items: [it] });
  }
  return groups.map((g) => g.items);
}

/** The region that frames these points, padded so pins don't sit on the edge. */
export function regionFor(points: readonly { lat: number; lng: number }[], minDelta = 0.004): Region | null {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(minDelta, (maxLat - minLat) * 1.5),
    longitudeDelta: Math.max(minDelta, (maxLng - minLng) * 1.5),
  };
}

/** "now" / "12m" / "3h": how long ago a friend's venue check-in was written. */
export function agoShort(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (!Number.isFinite(min) || min < 1) return 'now';
  if (min < 60) return `${min}m`;
  return `${Math.round(min / 60)}h`;
}
