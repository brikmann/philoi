import type { FriendLiveLocation } from '@/lib/api/live-location';
import type { FriendOnMap } from '@/lib/api/presence';

// One friend on the map (spec 23 §1–§3), merged from the two server lists:
//   friends_on_map            friends checked in at a venue (venue centroid + 0332's live fields)
//   get_friend_live_locations friends live-sharing with me (their point), checked in or not
//
// PRIVACY: `live` is set only from a live share to me (is_live / a live-locations row). Everything
// else uses the venue centroid. Directions and the walk estimate read `destination`, never anything
// else. Pure (types only), so scripts/check-campus-geo.mts runs it under plain node.

export type MapFriendPlace = { id: string; name: string; short: string | null; category: string; lat: number; lng: number };
export type ActiveLockin = { minutes: number; label: string | null; category: string | null; activity: string | null };

export type MapFriend = {
  userId: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  programId: string | null;
  patronKey: string | null;
  /** Checked in here, or null (live-sharing only). */
  place: MapFriendPlace | null;
  checkedInAt: string | null;
  /** Their live point, only while they share it with me. */
  live: { lat: number; lng: number; updatedAt: string } | null;
  lockin: ActiveLockin | null;
  /** Other friends of mine at the same spot (names, most recent first). */
  companions: string[];
  /** For sorting: the newest of check-in and live update. */
  lastSeen: string;
  /** The original venue row, for the existing card plumbing (Nearby). */
  venue: FriendOnMap | null;
};

type PlaceLite = { place_id: string; name: string; lat: number; lng: number };

function metres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dy = (aLat - bLat) * 111320;
  const dx = (aLng - bLng) * 111320 * Math.cos((bLat * Math.PI) / 180);
  return Math.sqrt(dx * dx + dy * dy);
}

/** The venue nearest a point, for "Live · near Library". null when nothing is within 600 m. */
export function nearestPlaceName(lat: number, lng: number, places: readonly PlaceLite[]): string | null {
  let best: { name: string; d: number } | null = null;
  for (const p of places) {
    const d = metres(lat, lng, p.lat, p.lng);
    if (!best || d < best.d) best = { name: p.name, d };
  }
  return best && best.d <= 600 ? best.name : null;
}

export function buildMapFriends(venue: readonly FriendOnMap[], live: readonly FriendLiveLocation[]): MapFriend[] {
  const liveBy = new Map(live.map((l) => [l.user_id, l]));
  const out: MapFriend[] = [];
  const seen = new Set<string>();
  for (const v of venue) {
    if (seen.has(v.user_id)) continue;
    seen.add(v.user_id);
    const l = liveBy.get(v.user_id);
    const livePoint =
      l != null
        ? { lat: l.lat, lng: l.lng, updatedAt: l.updated_at }
        : v.is_live && v.live_lat != null && v.live_lng != null
          ? { lat: v.live_lat, lng: v.live_lng, updatedAt: v.updated_at }
          : null;
    const companions = venue
      .filter((o) => o.place_id === v.place_id && o.user_id !== v.user_id)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((o) => o.display_name);
    out.push({
      userId: v.user_id,
      name: v.display_name,
      handle: v.handle,
      avatarUrl: v.avatar_url,
      programId: v.program_id,
      patronKey: v.patron_key,
      place: { id: v.place_id, name: v.place_name, short: v.place_short ?? null, category: v.category, lat: v.lat, lng: v.lng },
      // 0338 · arrival, not the last refresh (which made a 35-min stay read "checked in 2m ago").
      checkedInAt: v.place_since ?? v.updated_at,
      live: livePoint,
      lockin: v.active_lockin ?? null,
      companions,
      lastSeen: livePoint && livePoint.updatedAt > v.updated_at ? livePoint.updatedAt : v.updated_at,
      venue: v,
    });
  }
  for (const l of live) {
    if (seen.has(l.user_id)) continue;
    seen.add(l.user_id);
    out.push({
      userId: l.user_id,
      name: l.display_name,
      handle: null,
      avatarUrl: l.avatar_url,
      programId: null,
      patronKey: null,
      place: null,
      checkedInAt: null,
      live: { lat: l.lat, lng: l.lng, updatedAt: l.updated_at },
      lockin: null,
      companions: [],
      lastSeen: l.updated_at,
      venue: null,
    });
  }
  return out;
}

/** "Friends out now": live first, then the most recent. */
export function sortFriendsOut(list: readonly MapFriend[]): MapFriend[] {
  return [...list].sort((a, b) => {
    if (!!a.live !== !!b.live) return a.live ? -1 : 1;
    return b.lastSeen.localeCompare(a.lastSeen);
  });
}

/** One word under an avatar: "Live", the venue's short label, else its name minus "The" / its first word. */
export function stripLabel(f: MapFriend): string {
  if (f.live) return 'Live';
  if (!f.place) return '';
  if (f.place.short) return f.place.short;
  const words = f.place.name.replace(/^The\s+/i, '').split(/\s+/);
  return words[0] ?? f.place.name;
}

/** "Locked in · 1h 12m · KP322". */
export function lockinLine(l: ActiveLockin): string {
  const h = Math.floor(l.minutes / 60);
  const m = l.minutes % 60;
  const dur = h > 0 ? `${h}h ${m}m` : `${m}m`;
  return ['Locked in', dur, l.label].filter(Boolean).join(' · ');
}

/** "With Sam", "With Sam and Ari", "With Sam and 2 others". */
export function companionsLine(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `With ${names[0]}`;
  if (names.length === 2) return `With ${names[0]} and ${names[1]}`;
  return `With ${names[0]} and ${names.length - 1} others`;
}

/** The first name, for "Directions to Jordan". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** Where Directions go: their live point while they share it with me, else the venue centroid. */
export function destination(f: MapFriend): { lat: number; lng: number; label: string; kind: 'live' | 'venue' } | null {
  if (f.live) return { lat: f.live.lat, lng: f.live.lng, label: firstName(f.name), kind: 'live' };
  if (f.place) return { lat: f.place.lat, lng: f.place.lng, label: f.place.name, kind: 'venue' };
  return null;
}
