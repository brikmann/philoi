#!/usr/bin/env node
/**
 * Directions + walk estimate guard (spec 23 §2). Run: npm run check:campus-geo (part of typecheck).
 */
import { directionsUrl, haversineM, walkEstimate } from '../src/lib/campus-geo.ts';
import {
  buildMapFriends,
  companionsLine,
  destination,
  lockinLine,
  nearestPlaceName,
  sortFriendsOut,
  stripLabel,
} from '../src/components/v2/map/map-friends.ts';
import type { FriendOnMap } from '../src/lib/api/presence.ts';
import type { FriendLiveLocation } from '../src/lib/api/live-location.ts';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

console.log('directionsUrl');
{
  const dest = { lat: 43.4751, lng: -80.5295, label: 'Lazaridis Hall' };
  const android = directionsUrl({ os: 'android', ...dest });
  check(
    'android: Google universal link, walking',
    android === 'https://www.google.com/maps/dir/?api=1&destination=43.4751,-80.5295&travelmode=walking',
    android
  );
  check('android: never geo:', !android.startsWith('geo:'));
  const apple = directionsUrl({ os: 'ios', ...dest });
  check('ios default: Apple Maps over https, walking', apple === 'https://maps.apple.com/?daddr=43.4751,-80.5295&dirflg=w&q=Lazaridis%20Hall', apple);
  check('ios apple explicit: same as default', directionsUrl({ os: 'ios', ...dest, app: 'apple' }) === apple);
  const google = directionsUrl({ os: 'ios', ...dest, app: 'google' });
  check('ios google: comgooglemaps walking', google === 'comgooglemaps://?daddr=43.4751,-80.5295&directionsmode=walking', google);
  check('android ignores app', directionsUrl({ os: 'android', ...dest, app: 'apple' }) === android);
  check('label is escaped', directionsUrl({ os: 'ios', ...dest, label: "Phil's & Co" }).endsWith("q=Phil's%20%26%20Co"));
}

console.log('walkEstimate');
{
  const now = 1_000_000_000;
  const fix = (lat: number, lng: number, accuracy: number | null = 10, ageMs = 0) => ({ lat, lng, accuracy, at: now - ageMs });
  // 246 m due north → path 320 m → 4 min
  const north = 43.47 + 246 / 111195;
  check('haversine ~246 m', Math.abs(haversineM(43.47, -80.53, north, -80.53) - 246) < 1, `${haversineM(43.47, -80.53, north, -80.53)}`);
  check('4 min · 320 m', walkEstimate(fix(43.47, -80.53), { lat: north, lng: -80.53 }, now) === 'About a 4 min walk · 320 m', String(walkEstimate(fix(43.47, -80.53), { lat: north, lng: -80.53 }, now)));
  const far = 43.47 + 1000 / 111195; // 1000 m → path 1300 m → 16 min, 1.3 km
  check('past 1 km in km', walkEstimate(fix(43.47, -80.53), { lat: far, lng: -80.53 }, now) === 'About a 16 min walk · 1.3 km', String(walkEstimate(fix(43.47, -80.53), { lat: far, lng: -80.53 }, now)));
  const eight = 43.47 + (8 * 80) / 1.3 / 111195; // 8 min
  check('"an 8 min walk"', walkEstimate(fix(43.47, -80.53), { lat: eight, lng: -80.53 }, now)?.startsWith('About an 8 min walk') === true);
  check('next door is still 1 min', walkEstimate(fix(43.47, -80.53), { lat: 43.47, lng: -80.53 }, now) === 'About a 1 min walk · 0 m');
  check('no fix → hidden', walkEstimate(null, { lat: north, lng: -80.53 }, now) === null);
  check('fix older than 10 min → hidden', walkEstimate(fix(43.47, -80.53, 10, 10 * 60_000 + 1), { lat: north, lng: -80.53 }, now) === null);
  check('fix exactly 10 min old → shown (control)', walkEstimate(fix(43.47, -80.53, 10, 10 * 60_000), { lat: north, lng: -80.53 }, now) !== null);
  check('accuracy worse than 100 m → hidden', walkEstimate(fix(43.47, -80.53, 101), { lat: north, lng: -80.53 }, now) === null);
  check('accuracy exactly 100 m → shown (control)', walkEstimate(fix(43.47, -80.53, 100), { lat: north, lng: -80.53 }, now) !== null);
  check('unknown accuracy → hidden', walkEstimate(fix(43.47, -80.53, null), { lat: north, lng: -80.53 }, now) === null);
}


console.log('map friends');
{
  const base = { handle: null, avatar_url: null, program_id: null, patron_key: null, category: 'study' as const };
  const v = (id: string, place: string, at: string, extra: Partial<FriendOnMap> = {}): FriendOnMap =>
    ({ ...base, user_id: id, display_name: `Name ${id}`, place_id: place, place_name: place === 'ac' ? 'Athletic Complex' : 'The Concourse', lat: 1, lng: 2, updated_at: at, ...extra }) as FriendOnMap;
  const live: FriendLiveLocation[] = [
    { user_id: 'l', display_name: 'Lee Park', avatar_url: null, lat: 43.1, lng: -80.1, accuracy_m: 10, updated_at: '2026-12-15T20:00:00Z', expires_at: null },
  ];
  const venue = [
    v('a', 'ac', '2026-12-15T19:00:00Z', { place_short: 'AC' }),
    v('b', 'ac', '2026-12-15T19:30:00Z', { is_live: true, live_lat: 43.2, live_lng: -80.2, active_lockin: { minutes: 72, label: 'KP322', category: 'study', activity: null } }),
    v('c', 'con', '2026-12-15T19:45:00Z', { is_live: false, live_lat: 99, live_lng: 99 }),
  ];
  const list = buildMapFriends(venue, live);
  const by = (id: string) => list.find((f) => f.userId === id)!;
  check('merges venue + live-only, no duplicates', list.length === 4);
  check('live-only friend has no place', by('l').place === null && by('l').live?.lat === 43.1);
  // privacy: c is NOT live — even with stray coordinates in live_lat, Directions go to the venue
  check('non-live friend → venue centroid', destination(by('c'))?.kind === 'venue' && destination(by('c'))?.lat === 1);
  check('control: live friend → live point', destination(by('b'))?.kind === 'live' && destination(by('b'))?.lat === 43.2);
  check('live label is the first name', destination(by('b'))?.label === 'Name');
  check('venue label is the place', destination(by('a'))?.label === 'Athletic Complex');
  const sorted = sortFriendsOut(list).map((f) => f.userId);
  check('live first, then most recent', sorted.join(',') === 'l,b,c,a', sorted.join(','));
  check('strip label: live', stripLabel(by('b')) === 'Live');
  check('strip label: short label', stripLabel(by('a')) === 'AC');
  check('strip label: drops "The", first word', stripLabel(by('c')) === 'Concourse');
  check('companions at the same spot', by('a').companions.join(',') === 'Name b');
  check('lock-in line', lockinLine({ minutes: 72, label: 'KP322', category: null, activity: null }) === 'Locked in · 1h 12m · KP322');
  check('lock-in line, short, no label', lockinLine({ minutes: 9, label: null, category: null, activity: null }) === 'Locked in · 9m');
  check('companions: 1', companionsLine(['Sam']) === 'With Sam');
  check('companions: 3', companionsLine(['Sam', 'Ari', 'Jo']) === 'With Sam and 2 others');
  check('companions: none', companionsLine([]) === null);
  check('nearest place within 600 m', nearestPlaceName(43.4751, -80.5295, [{ place_id: 'x', name: 'Lazaridis Hall', lat: 43.4751, lng: -80.5296 }]) === 'Lazaridis Hall');
  check('nothing near → null', nearestPlaceName(44, -80, [{ place_id: 'x', name: 'Far', lat: 43, lng: -80 }]) === null);
}

if (failures > 0) {
  console.error(`\ncheck-campus-geo: ${failures} failure(s)`);
  process.exit(1);
}
console.log('\ncheck-campus-geo: all ok');
