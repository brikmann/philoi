import { useSyncExternalStore } from 'react';

import type { FriendNowPlaying } from '@/lib/api/friend-activity';
import type { BusyLevel, CampusPulse, PlaceLiveliness } from '@/lib/api/live26';
import type { FriendLiveLocation } from '@/lib/api/live-location';
import type { FriendOnMap, LivePlace } from '@/lib/api/presence';

// DEV-ONLY MAP FIXTURES (spec 24 §3a): the map at scale, without a single fake row in the database.
//
// Available only when __DEV__ && EXPO_PUBLIC_MAP_FIXTURES=1, then switched on and off from Settings →
// Dev tools. While on, the Map tab swaps its presence data source IN MEMORY: venue counts, friends at
// venues, live-sharing friends and their Spotify now-playing all come from here, and flow through the
// same buildMapFriends / clusterPlaces / declutter / pin code as real data. Nothing here is ever
// written anywhere (dev builds hit prod: see the spec's house rules). The friend card refuses its
// write actions (ping, Join, Message, mute) for a fixture friend: see isFixtureUser.
//
// Venues are real campus_places rows (ids + coordinates read from prod, 2026-12-17). Wilf's and
// Starbucks have no registry row of their own, so their crowds sit on the venue that houses them:
// Wilf's → Fred Nichols Centre, Starbucks → The Terrace. Dana Porter is UWaterloo's; a Laurier
// account gets it appended so the "under 8" pin is on screen too.

// The second clause is for the QA-only `simulator-fixtures` EAS profile (release binary, so __DEV__ is
// false); no store profile sets EXPO_PUBLIC_QA_FIXTURES_BUILD.
export const MAP_FIXTURES_AVAILABLE =
  (__DEV__ || process.env.EXPO_PUBLIC_QA_FIXTURES_BUILD === '1') && process.env.EXPO_PUBLIC_MAP_FIXTURES === '1';

let enabled = MAP_FIXTURES_AVAILABLE;
const listeners = new Set<() => void>();

export function setMapFixturesEnabled(on: boolean): void {
  const next = MAP_FIXTURES_AVAILABLE && on;
  if (next === enabled) return;
  enabled = next;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
const read = () => enabled;

/** Whether the Map should paint fixtures instead of its server data. Always false in a release build. */
export function useMapFixtures(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

const FIXTURE_PREFIX = 'f1c7f1c7-';
const fid = (n: number) => `${FIXTURE_PREFIX}0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A fixture friend: the card must never send anything to them. */
export function isFixtureUser(userId: string | null | undefined): boolean {
  return !!userId && userId.startsWith(FIXTURE_PREFIX);
}

type FixtureVenue = Omit<LivePlace, 'live_count' | 'level' | 'friends_here'> & { count: number | null; short: string | null };

const VENUES: FixtureVenue[] = [
  { place_id: 'fd9affe4-ccbc-4c64-9e9b-9ef2fbae5479', key: 'library', name: 'Library', short: 'Library', category: 'study', lat: 43.4728479, lng: -80.5299164, count: 310 },
  { place_id: '639069ef-fe70-4176-993c-18ca61a48ca2', key: 'concourse', name: 'The Concourse', short: 'Concourse', category: 'social', lat: 43.4737182, lng: -80.5291889, count: 240 },
  { place_id: 'a29f7bea-c337-43a5-9e71-8f034486f1bb', key: 'ac', name: 'Athletic Complex', short: 'AC', category: 'gym', lat: 43.4752166, lng: -80.5256754, count: 180 },
  { place_id: '89735e71-9073-4cf1-9447-5e06e4c1b5d3', key: 'fnc', name: 'Fred Nichols Centre', short: 'FNCC', category: 'social', lat: 43.473466, lng: -80.5288471, count: 90 },
  { place_id: 'd1c56d4c-a851-43ef-b4d1-81b8eeb9529b', key: 'phils', name: "Phil's", short: null, category: 'night', lat: 43.4752301, lng: -80.5244114, count: 140 },
  { place_id: '1a535aa3-b2b0-4433-8316-3ff2fb014913', key: 'terrace', name: 'The Terrace', short: 'Terrace', category: 'food', lat: 43.4733394, lng: -80.5286282, count: 35 },
  { place_id: '7eea1722-2b9c-4dc0-970d-ad8616e2f652', key: 'dp', name: 'Dana Porter Library', short: 'DP', category: 'study', lat: 43.4697282, lng: -80.5422723, count: null },
];

const byKey = new Map(VENUES.map((v) => [v.key, v]));
const venue = (key: string) => byKey.get(key)!;

const levelOf = (n: number | null): LivePlace['level'] => (n == null || n < 8 ? 'quiet' : n < 20 ? 'live' : 'busy');

/** Minutes ago, as an ISO string, at the moment of the call. */
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

type FixtureFriend = {
  n: number;
  name: string;
  handle: string;
  img: number;
  /** Checked in here (venue key), or null. */
  at: string | null;
  sinceMin: number;
  /** Live point, metres east/north of the venue (or of `near` when not checked in). */
  live?: { near: string; e: number; n: number };
  lockin?: FriendOnMap['active_lockin'];
};

// 12 friends: 9 at venues (Library ×4 → "+3", Concourse ×2, AC, Wilf's, Phil's), 3 live-sharing.
const FRIENDS: FixtureFriend[] = [
  { n: 1, name: 'Maya Chen', handle: 'maya', img: 47, at: 'library', sinceMin: 52, lockin: { minutes: 72, label: 'KP322', category: 'study', activity: null } },
  { n: 2, name: 'Jordan Patel', handle: 'jordanp', img: 12, at: 'library', sinceMin: 31 },
  { n: 3, name: 'Priya Nair', handle: 'priya', img: 45, at: 'library', sinceMin: 18 },
  { n: 4, name: 'Noor Haddad', handle: 'noor', img: 32, at: 'library', sinceMin: 6 },
  { n: 5, name: 'Ben Okafor', handle: 'bokafor', img: 13, at: 'concourse', sinceMin: 24 },
  { n: 6, name: 'Chloe Martin', handle: 'chloem', img: 44, at: 'concourse', sinceMin: 9 },
  { n: 7, name: 'Sam Lee', handle: 'samlee', img: 33, at: 'ac', sinceMin: 20, lockin: { minutes: 38, label: null, category: 'fitness', activity: 'strength' } },
  { n: 8, name: 'Ella Brooks', handle: 'ellab', img: 41, at: 'fnc', sinceMin: 14 },
  { n: 9, name: 'Dev Shah', handle: 'devshah', img: 59, at: 'phils', sinceMin: 40 },
  // live-sharing
  { n: 10, name: 'Leo Rossi', handle: 'leor', img: 53, at: null, sinceMin: 0, live: { near: 'library', e: -40, n: -55 } },
  { n: 11, name: 'Tess Walker', handle: 'tessw', img: 25, at: 'concourse', sinceMin: 3, live: { near: 'concourse', e: 25, n: 30 } },
  { n: 12, name: 'Kai Morgan', handle: 'kaim', img: 60, at: null, sinceMin: 0, live: { near: 'ac', e: 60, n: -70 } },
];

// Two of them with the Spotify ring: Sam at the AC (venue) and Leo (live), as in mock C. No artwork
// (no made-up CDN links); "Play on Spotify" opens a search, which always resolves.
const LISTENING: Record<number, FriendNowPlaying> = {
  7: {
    title: 'Pink + White',
    artist: 'Frank Ocean',
    art_url: null,
    spotify_url: 'https://open.spotify.com/search/Pink%20%2B%20White%20Frank%20Ocean',
  },
  10: {
    title: 'Redbone',
    artist: 'Childish Gambino',
    art_url: null,
    spotify_url: 'https://open.spotify.com/search/Redbone%20Childish%20Gambino',
  },
};

const M_LAT = 111_320;
function offset(lat: number, lng: number, e: number, n: number) {
  return { lat: lat + n / M_LAT, lng: lng + e / (M_LAT * Math.cos((lat * Math.PI) / 180)) };
}

/** The real venue list with fixture crowds painted on (and any fixture venue it lacks appended). */
export function fixturePlaces(real: readonly LivePlace[]): LivePlace[] {
  const friendsAt = new Map<string, number>();
  for (const f of FRIENDS) if (f.at) friendsAt.set(venue(f.at).place_id, (friendsAt.get(venue(f.at).place_id) ?? 0) + 1);
  const fixtureById = new Map(VENUES.map((v) => [v.place_id, v]));
  const out: LivePlace[] = real.map((p) => {
    const v = fixtureById.get(p.place_id);
    const count = v ? v.count : null;
    return { ...p, live_count: count, level: levelOf(count), friends_here: friendsAt.get(p.place_id) ?? 0 };
  });
  const have = new Set(real.map((p) => p.place_id));
  for (const v of VENUES) {
    if (have.has(v.place_id)) continue;
    out.push({
      place_id: v.place_id,
      key: v.key,
      name: v.name,
      category: v.category,
      lat: v.lat,
      lng: v.lng,
      live_count: v.count,
      level: levelOf(v.count),
      friends_here: friendsAt.get(v.place_id) ?? 0,
    });
  }
  return out;
}

/** friends_on_map's rows, as 0332/0338 return them. */
export function fixtureFriendsOnMap(): FriendOnMap[] {
  const rows: FriendOnMap[] = [];
  for (const f of FRIENDS) {
    if (!f.at) continue;
    const v = venue(f.at);
    const live = f.live ? offset(v.lat, v.lng, f.live.e, f.live.n) : null;
    const since = ago(f.sinceMin);
    rows.push({
      user_id: fid(f.n),
      place_id: v.place_id,
      place_name: v.name,
      category: v.category,
      lat: v.lat,
      lng: v.lng,
      updated_at: ago(Math.min(f.sinceMin, 2)),
      display_name: f.name,
      handle: f.handle,
      avatar_url: null,
      program_id: null,
      patron_key: null,
      is_live: live != null,
      live_lat: live?.lat ?? null,
      live_lng: live?.lng ?? null,
      active_lockin: f.lockin ?? null,
      co_present_count: FRIENDS.filter((o) => o.at === f.at && o.n !== f.n).length,
      place_short: v.short,
      place_since: since,
    });
  }
  return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

/** get_friend_live_locations' rows. */
export function fixtureLiveFriends(): FriendLiveLocation[] {
  return FRIENDS.filter((f) => f.live).map((f) => {
    const v = venue(f.live!.near);
    const p = offset(v.lat, v.lng, f.live!.e, f.live!.n);
    return {
      user_id: fid(f.n),
      display_name: f.name,
      avatar_url: null,
      lat: p.lat,
      lng: p.lng,
      accuracy_m: 12,
      updated_at: ago(0.3),
      expires_at: null,
    };
  });
}

/** friend_activity(...).now_playing for the fixture friends who are listening. */
export function fixtureNowPlaying(): Map<string, FriendNowPlaying> {
  return new Map(Object.entries(LISTENING).map(([n, t]) => [fid(Number(n)), t]));
}

// ── spec 27 §2: the liveliness layer, in memory ─────────────────────────────────────────────────
//
// Same gate as everything above (useMapFixtures): the halo, the sheet's busy / today / usual lines and
// the header's pulse chip, painted from these instead of place_liveliness / get_campus_pulse. Levels
// follow the server's buckets from the fixture counts (0 · 1–7 · 8–24 · 25+), so every fixture venue
// with a count is Packed; Dana Porter (no count, under 8) is "A few", and every other real venue is
// Quiet with a coarse last-active, so all four sheet states are on screen.

const bucketOf = (n: number | null): BusyLevel => (n == null || n <= 0 ? 0 : n < 8 ? 1 : n < 25 ? 2 : 3);

const FIXTURE_LIVELINESS: Record<string, Omit<PlaceLiveliness, 'place_id' | 'busy_level' | 'friends_here'> & { busy?: BusyLevel }> = {
  library: { checkins_today: 412, last_active_bucket: '5m', usual_peak: '2–4 pm' },
  concourse: { checkins_today: 268, last_active_bucket: '5m', usual_peak: '12–2 pm' },
  ac: { checkins_today: 190, last_active_bucket: '5m', usual_peak: '4–7 pm' },
  fnc: { checkins_today: 77, last_active_bucket: '5m', usual_peak: '9–11 pm' },
  phils: { checkins_today: 23, last_active_bucket: '5m', usual_peak: '10 pm–1 am' },
  terrace: { checkins_today: 41, last_active_bucket: '5m', usual_peak: '11 am–1 pm' },
  // under 8 here: "A few", today's count under the 5 floor (null), no peak yet
  dp: { busy: 1, checkins_today: null, last_active_bucket: '5m', usual_peak: null },
};

/** place_liveliness rows for the fixture map (every venue in `places`, which fixturePlaces built). */
export function fixtureLiveliness(places: readonly LivePlace[]): PlaceLiveliness[] {
  const fixtureById = new Map(VENUES.map((v) => [v.place_id, v]));
  return places.map((p) => {
    const v = fixtureById.get(p.place_id);
    const extra = v ? FIXTURE_LIVELINESS[v.key] : undefined;
    if (!v || !extra) {
      return { place_id: p.place_id, busy_level: 0, checkins_today: null, last_active_bucket: '15m', usual_peak: null, friends_here: p.friends_here };
    }
    const { busy, ...rest } = extra;
    return { place_id: p.place_id, busy_level: busy ?? bucketOf(v.count), friends_here: p.friends_here, ...rest };
  });
}

/** get_campus_pulse for the fixture map's header chip. */
export function fixtureCampusPulse(): CampusPulse {
  return {
    active_people_24h: 214,
    locked_in_now: 61,
    topics: [
      { tag: 'finals', people: 41 },
      { tag: 'runclub', people: 18 },
      { tag: 'hoco', people: 12 },
    ],
  };
}
