import type { FriendLiveLocation } from '@/lib/api/live-location';
import type { FriendOnMap } from '@/lib/api/presence';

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
export function toScreen(lat: number, lng: number, region: Region, widthPt: number): { x: number; y: number } {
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
  return declutterBoxes(
    items,
    region,
    widthPt,
    obstacles.map((o) => centredBox(toScreen(o.lat, o.lng, region, widthPt), o.w, o.h))
  );
}

function declutterBoxes(items: readonly LabelCandidate[], region: Region, widthPt: number, obstacles: readonly Box[]): Set<string> {
  const placed: Box[] = [...obstacles];
  const order = [...items].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const out = new Set<string>();
  for (const it of order) {
    const box = labelBox(toScreen(it.lat, it.lng, region, widthPt), it.name, it.count);
    if (placed.some((b) => boxesOverlap(box, b))) continue;
    placed.push(box);
    out.add(it.id);
  }
  return out;
}

// ── THE PEOPLE LAYER IN THE DECLUTTER (spec 24 §3a, device pass R10) ──────────────────────────────
//
// Friends used to be drawn on top of the venue layer untouched: at campus zooms faces piled on each
// other and on the pins, labels collided ("Leo" over "Maya +3"), cluster bubbles hid behind faces, and
// a stack sat so close over the Library pill that tapping the pill opened Maya's card. Now one pass
// lays out venues and faces together, in screen points:
//   1. Friends become stacks. A checked-in friend hangs under their venue's pin (or under the cluster
//      bubble that holds that venue at this zoom); a live friend sits on their own point. Stacks are
//      placed busiest first, and one whose box would touch a placed stack joins it ("+N"). A live
//      friend whose face would land on a venue pin or a cluster bubble joins that spot's stack.
//   2. Venue labels are decluttered with every stack as an obstacle: a label a stack would cover
//      becomes a compact dot, and a dot a stack would cover is not drawn at this zoom (zoom in and it
//      comes back). Mine and the selected venue are always drawn.
// Boxes are a fixed size per kind, so a merge never grows a placed box: no two stacks overlap and no
// stack covers a label, by construction. scripts/check-campus-geo.mts asserts it on the fixtures.

/** A screen rectangle, points from the region's centre (y down). */
export type Box = { l: number; r: number; t: number; b: number };

export function boxesOverlap(a: Box, b: Box, pad = 2): boolean {
  return a.l < b.r + pad && a.r + pad > b.l && a.t < b.b + pad && a.b + pad > b.t;
}

function centredBox(p: { x: number; y: number }, w: number, h: number): Box {
  return { l: p.x - w / 2, r: p.x + w / 2, t: p.y - h / 2, b: p.y + h / 2 };
}

/** A cluster bubble's footprint: 46 pt plus its ring, rounded up. */
export const CLUSTER_PT = 50;
/** A compact venue dot's footprint: the 12-pt dot in its 6-pt touch padding. */
export const DOT_PT = 24;
/** One face: a 28-pt avatar in a 3-pt ring (white, or lime while they share Spotify). */
export const FACE_PT = 28;
export const FACE_RING = 3;
export const FACE_OUTER = FACE_PT + 2 * FACE_RING;
/** Each further face in a stack tucks this far under the one before it. */
export const FACE_TUCK = 10;
/** A stack marker: up to three faces over a one-line "Ana +2". Fixed height, so its anchor is exact. */
export const STACK_LABEL_H = 14;
export const STACK_H = FACE_OUTER + 2 + STACK_LABEL_H;
/** A stack's collision width: three faces (82) plus badge overhang, or the label at its max width. */
export const STACK_W = 96;
/** A stack under a venue starts this far below the coordinate: past the pin's tail tip and a dot's radius. */
export const HANG_PIN = DOT_PT / 2 + 4;
/** ...and under a cluster bubble, past the bubble. */
export const HANG_CLUSTER = CLUSTER_PT / 2 + 4;

/** A venue pin with its label, anchored bottom-centre on the coordinate. */
export function labelBox(p: { x: number; y: number }, name: string, count: string | null): Box {
  const { w, h } = pinSize(name, count);
  return { l: p.x - w / 2, r: p.x + w / 2, t: p.y - h, b: p.y };
}
export function dotBox(p: { x: number; y: number }): Box {
  return centredBox(p, DOT_PT, DOT_PT);
}
export function clusterBox(p: { x: number; y: number }): Box {
  return centredBox(p, CLUSTER_PT, CLUSTER_PT);
}
/** A stack hanging `hang` pt under its coordinate, or (hang null) with its first face centred on it. */
export function stackBox(p: { x: number; y: number }, hang: number | null): Box {
  const t = hang != null ? p.y + hang : p.y - FACE_OUTER / 2;
  return { l: p.x - STACK_W / 2, r: p.x + STACK_W / 2, t, b: t + STACK_H };
}
/** The Marker anchor that draws a STACK_H-tall stack where stackBox says it is. */
export function stackAnchor(hang: number | null): { x: number; y: number } {
  return { x: 0.5, y: hang != null ? -hang / STACK_H : FACE_OUTER / 2 / STACK_H };
}

export type MapVenue = Clusterable & { name: string; countLabel: string | null; priority: number };
/**
 * A friend on the map. `placeId` is the venue they're checked in at when NOT sharing live location
 * (lat/lng is then that venue's); a live friend has placeId null and their own point. `recency`
 * (ISO) picks a stack's representative: the most recent one leads.
 */
export type MapFriendPoint = { id: string; lat: number; lng: number; placeId: string | null; live: boolean; recency: string };

export type FriendStack<F> = {
  key: string;
  /** Most recent first: members[0] is the representative (its name leads the label). */
  members: F[];
  lat: number;
  lng: number;
  /** Points below the coordinate the stack's top sits (under a venue or cluster); null = on a live point. */
  hang: number | null;
};

export type MapLayout<V extends MapVenue, F> = {
  clusters: Cluster<V>[];
  /** Venues that keep their full name label; the other singles are compact dots. */
  labelled: Set<string>;
  /** Compact dots a friend stack would cover: not drawn at this zoom. */
  hidden: Set<string>;
  stacks: FriendStack<F>[];
};

const recencyMs = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};
function byRecency(a: MapFriendPoint, b: MapFriendPoint): number {
  return recencyMs(b.recency) - recencyMs(a.recency) || a.id.localeCompare(b.id);
}

/**
 * Venues and friends laid out together for this region (see the block comment above). `keep`: venue
 * ids that are never hidden (mine, the selected one).
 */
export function layoutMap<V extends MapVenue, F extends MapFriendPoint>(
  venues: readonly V[],
  friends: readonly F[],
  region: Region | null,
  widthPt: number,
  keep: ReadonlySet<string> = new Set()
): MapLayout<V, F> {
  const clusters = clusterPlaces(venues, region, widthPt);
  const singles = clusters.flatMap((c) => (c.kind === 'single' ? [c.item] : []));

  if (!region || widthPt <= 0) {
    // First frame, nothing measured yet: one stack per venue, each live friend alone.
    const by = new Map<string, F[]>();
    const stacks: FriendStack<F>[] = [];
    for (const f of friends) {
      if (f.placeId == null) stacks.push({ key: `l:${f.id}`, members: [f], lat: f.lat, lng: f.lng, hang: null });
      else by.set(f.placeId, [...(by.get(f.placeId) ?? []), f]);
    }
    for (const [id, list] of by) stacks.push({ key: `v:${id}`, members: list.sort(byRecency), lat: list[0].lat, lng: list[0].lng, hang: HANG_PIN });
    return { clusters, labelled: new Set(singles.map((v) => v.id)), hidden: new Set(), stacks };
  }

  const pt = (lat: number, lng: number) => toScreen(lat, lng, region, widthPt);

  // Spots a stack can hang under: each single venue (footprint = its label + its dot), each cluster.
  type Spot = { key: string; kind: 'venue' | 'cluster' | 'bare'; lat: number; lng: number; hang: number; weight: number; foot: Box[] };
  const spots = new Map<string, Spot>();
  for (const v of singles) {
    const p = pt(v.lat, v.lng);
    spots.set(`v:${v.id}`, {
      key: `v:${v.id}`,
      kind: 'venue',
      lat: v.lat,
      lng: v.lng,
      hang: HANG_PIN,
      weight: v.priority,
      foot: [labelBox(p, v.name, v.countLabel), dotBox(p)],
    });
  }
  const clusterOf = new Map<string, string>();
  for (const c of clusters) {
    if (c.kind !== 'cluster') continue;
    const key = `c:${c.key}`;
    for (const it of c.items) clusterOf.set(it.id, key);
    spots.set(key, {
      key,
      kind: 'cluster',
      lat: c.lat,
      lng: c.lng,
      hang: HANG_CLUSTER,
      weight: c.items.reduce((s, it) => s + it.priority, 0),
      foot: [clusterBox(pt(c.lat, c.lng))],
    });
  }
  const spotOf = (f: F): Spot => {
    const id = f.placeId!;
    const s = spots.get(clusterOf.get(id) ?? `v:${id}`);
    if (s) return s;
    // their venue isn't drawn (filtered out): hang where its pin would be
    const bare: Spot = { key: `p:${id}`, kind: 'bare', lat: f.lat, lng: f.lng, hang: HANG_PIN, weight: 0, foot: [] };
    spots.set(bare.key, bare);
    return bare;
  };

  type Placed = FriendStack<F> & { box: Box };
  const placed: Placed[] = [];
  const put = (key: string, lat: number, lng: number, hang: number | null, members: F[]): Placed => {
    const box = stackBox(pt(lat, lng), hang);
    const hit = placed.find((s) => boxesOverlap(s.box, box));
    if (hit) {
      hit.members.push(...members);
      return hit;
    }
    const s: Placed = { key, members: [...members], lat, lng, hang, box };
    placed.push(s);
    return s;
  };
  // A strict order over spots: a cluster bubble outranks a venue, a venue outranks a bare spot, then
  // the busier (or mine / the selected one), then the key. Strict, so folding can never loop.
  const tier = { cluster: 2, venue: 1, bare: 0 } as const;
  const outranks = (b: Spot, a: Spot) =>
    tier[b.kind] - tier[a.kind] || b.weight - a.weight || (b.key < a.key ? 1 : b.key > a.key ? -1 : 0);
  const owner = new Map<string, Placed>();
  const joinSpot = (s: Spot, members: F[]): Placed => {
    const own = owner.get(s.key);
    if (own) {
      own.members.push(...members);
      return own;
    }
    // A stack that would cover a higher-ranked spot (a cluster bubble, a busier venue's pin or label)
    // joins that spot's stack instead: the Library never disappears under the Concourse's friends.
    const box = stackBox(pt(s.lat, s.lng), s.hang);
    let over: Spot | null = null;
    for (const o of spots.values()) {
      if (o === s || outranks(o, s) <= 0 || !o.foot.some((b) => boxesOverlap(b, box))) continue;
      if (!over || outranks(o, over) > 0) over = o;
    }
    const r = over ? joinSpot(over, members) : put(s.key, s.lat, s.lng, s.hang, members);
    owner.set(s.key, r);
    return r;
  };

  // 1a. Checked-in friends, per spot, busiest spot first.
  const atSpot = new Map<string, { spot: Spot; members: F[] }>();
  for (const f of friends) {
    if (f.placeId == null) continue;
    const spot = spotOf(f);
    const g = atSpot.get(spot.key);
    if (g) g.members.push(f);
    else atSpot.set(spot.key, { spot, members: [f] });
  }
  const seeds = [...atSpot.values()].sort(
    (a, b) => b.members.length - a.members.length || b.spot.weight - a.spot.weight || a.spot.key.localeCompare(b.spot.key)
  );
  for (const { spot, members } of seeds) joinSpot(spot, members);

  // 1b. Live friends, most recent first: on a pin or bubble → that spot's stack; else their point.
  for (const f of friends.filter((x) => x.placeId == null).sort(byRecency)) {
    const p = pt(f.lat, f.lng);
    const box = stackBox(p, null);
    let near: Spot | null = null;
    let nearD = Infinity;
    for (const s of spots.values()) {
      if (!s.foot.some((b) => boxesOverlap(b, box))) continue;
      const q = pt(s.lat, s.lng);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < nearD) {
        near = s;
        nearD = d;
      }
    }
    if (near) joinSpot(near, [f]);
    else put(`l:${f.id}`, f.lat, f.lng, null, [f]);
  }

  // 2. Venue labels around the stacks; dots under a stack are left out at this zoom.
  const stackBoxes = placed.map((s) => s.box);
  const bubbles = [...spots.values()].filter((s) => s.kind === 'cluster').flatMap((s) => s.foot);
  const labelled = declutterBoxes(
    singles.map((v) => ({ id: v.id, lat: v.lat, lng: v.lng, name: v.name, count: v.countLabel, priority: v.priority })),
    region,
    widthPt,
    [...bubbles, ...stackBoxes]
  );
  const hidden = new Set<string>();
  for (const v of singles) {
    if (labelled.has(v.id) || keep.has(v.id)) continue;
    const box = dotBox(pt(v.lat, v.lng));
    if (stackBoxes.some((b) => boxesOverlap(b, box))) hidden.add(v.id);
  }

  return {
    clusters,
    labelled,
    hidden,
    stacks: placed.map(({ key, members, lat, lng, hang }) => ({ key, members: members.sort(byRecency), lat, lng, hang })),
  };
}

/** A friend as the map draws them: a face, a name, and where the layout should put them. */
export type MapPerson = MapFriendPoint & { name: string; avatarUrl: string | null };

/**
 * The two server lists as map people. A live position wins over a venue check-in (the same friend
 * in both is drawn once, live). A checked-in friend's recency is when they arrived (0338's
 * place_since; updated_at is only the last presence refresh), a live friend's is their last fix.
 */
export function mapPeople(venueFriends: readonly FriendOnMap[], liveFriends: readonly FriendLiveLocation[]): MapPerson[] {
  const live = new Set(liveFriends.map((f) => f.user_id));
  const out: MapPerson[] = liveFriends.map((f) => ({
    id: f.user_id,
    lat: f.lat,
    lng: f.lng,
    placeId: null,
    live: true,
    recency: f.updated_at,
    name: f.display_name,
    avatarUrl: f.avatar_url,
  }));
  for (const f of venueFriends) {
    if (live.has(f.user_id)) continue;
    out.push({
      id: f.user_id,
      lat: f.lat,
      lng: f.lng,
      placeId: f.place_id,
      live: false,
      recency: f.place_since ?? f.updated_at,
      name: f.display_name,
      avatarUrl: f.avatar_url,
    });
  }
  return out;
}

/**
 * The faces a stack draws (at most `max`): the representative, then anyone sharing Spotify (so a
 * listener's lime ring is never folded away behind "+N"), then live friends, then by recency.
 */
export function stackFaces<F extends MapFriendPoint>(members: readonly F[], listening: ReadonlySet<string>, max = 3): F[] {
  if (members.length <= max) return [...members];
  const [rep, ...rest] = members;
  const rank = (f: F) => (listening.has(f.id) ? 0 : f.live ? 1 : 2);
  return [rep, ...rest.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).map((x) => x.f)].slice(0, max);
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
