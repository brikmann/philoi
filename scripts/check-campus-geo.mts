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
import {
  boxesOverlap,
  clusterBox,
  clusterPlaces,
  declutter,
  dotBox,
  formatCount,
  groupByScreen,
  labelBox,
  layoutMap,
  mapPeople,
  stackAnchor,
  stackBox,
  stackFaces,
  STACK_H,
  toScreen,
  type Box,
  type Region,
} from '../src/components/v2/map/cluster.ts';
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

console.log('map declutter: friends + venues (spec 24 §3a, R10)');
{
  // The dev fixtures, laid out on a 360 × 800 pt phone centred on the Library, through the same
  // layoutMap / mapPeople the Map tab calls. map-fixtures reads __DEV__ at load: define it first.
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
  const fx = await import('../src/components/v2/map/map-fixtures.ts');
  const places = fx.fixturePlaces([]);
  const venues = places.map((p) => ({
    id: p.place_id,
    lat: p.lat,
    lng: p.lng,
    count: p.live_count,
    name: p.name,
    countLabel: formatCount(p.live_count),
    priority: p.live_count ?? 0,
  }));
  const venueFriends = fx.fixtureFriendsOnMap();
  const liveFriends = fx.fixtureLiveFriends();
  const people = mapPeople(venueFriends, liveFriends);
  const listening = new Set(fx.fixtureNowPlaying().keys());
  const lib = places.find((p) => p.key === 'library')!;
  const W = 360;
  const regionAt = (z: number): Region => {
    const lngDelta = (360 * W) / (256 * 2 ** z);
    return { latitude: lib.lat, longitude: lib.lng, latitudeDelta: lngDelta * (800 / W) * Math.cos((lib.lat * Math.PI) / 180), longitudeDelta: lngDelta };
  };
  const strict = (a: Box, b: Box) => boxesOverlap(a, b, 0);
  /** Overlapping pairs among friend stacks, and between a stack and a drawn venue label. */
  function overlaps(stackBoxes: Box[], labelBoxes: Box[]) {
    let ff = 0;
    let fl = 0;
    for (let i = 0; i < stackBoxes.length; i++) {
      for (let j = i + 1; j < stackBoxes.length; j++) if (strict(stackBoxes[i], stackBoxes[j])) ff++;
      for (const l of labelBoxes) if (strict(stackBoxes[i], l)) fl++;
    }
    return { ff, fl };
  }
  const nameOf = new Map(people.map((p) => [p.id, p.name.split(' ')[0]]));
  const leo = people.find((p) => p.name.startsWith('Leo'))!;

  function newLayout(z: number) {
    const region = regionAt(z);
    const L = layoutMap(venues, people, region, W);
    const pt = (lat: number, lng: number) => toScreen(lat, lng, region, W);
    const stackBoxes = L.stacks.map((s) => stackBox(pt(s.lat, s.lng), s.hang));
    const labelBoxes = venues.filter((v) => L.labelled.has(v.id)).map((v) => labelBox(pt(v.lat, v.lng), v.name, v.countLabel));
    const bubbleBoxes = L.clusters.flatMap((c) => (c.kind === 'cluster' ? [clusterBox(pt(c.lat, c.lng))] : []));
    return { L, stackBoxes, labelBoxes, bubbleBoxes };
  }

  // The R10 build: venue labels decluttered among themselves only, venue friends hanging 7 pt under
  // their own venue (anchor -0.15), live friends grouped among themselves only (groupByScreen).
  function oldLayout(z: number) {
    const region = regionAt(z);
    const pt = (lat: number, lng: number) => toScreen(lat, lng, region, W);
    const clusters = clusterPlaces(venues, region, W);
    const singles = clusters.flatMap((c) => (c.kind === 'single' ? [c.item] : []));
    const obstacles = clusters.flatMap((c) => (c.kind === 'cluster' ? [{ lat: c.lat, lng: c.lng, w: 50, h: 50 }] : []));
    const labelled = declutter(
      singles.map((v) => ({ id: v.id, lat: v.lat, lng: v.lng, name: v.name, count: v.countLabel, priority: v.priority })),
      region,
      W,
      obstacles
    );
    const at = new Map<string, { lat: number; lng: number }>();
    for (const p of people) if (p.placeId) at.set(p.placeId, p);
    const stackBoxes = [
      ...[...at.values()].map((p) => stackBox(pt(p.lat, p.lng), 7)),
      ...groupByScreen(liveFriends, region, W).map((g) => stackBox(pt(g[0].lat, g[0].lng), null)),
    ];
    const labelBoxes = singles.filter((v) => labelled.has(v.id)).map((v) => labelBox(pt(v.lat, v.lng), v.name, v.countLabel));
    return { stackBoxes, labelBoxes };
  }

  for (const z of [13, 15, 17, 19]) {
    const { L, stackBoxes, labelBoxes, bubbleBoxes } = newLayout(z);
    const o = overlaps(stackBoxes, labelBoxes);
    const shown = L.stacks.map((s) => `${nameOf.get(s.members[0].id)}${s.members.length > 1 ? ` +${s.members.length - 1}` : ''}`).join(', ');
    console.log(
      `  z${z}: ${L.stacks.length} stacks [${shown}] · ${L.labelled.size} labels · ${L.clusters.filter((c) => c.kind === 'cluster').length} clusters · ${L.hidden.size} dots under a stack`
    );
    check(`z${z}: no two friend stacks overlap`, o.ff === 0, `${o.ff} pair(s)`);
    check(`z${z}: no friend stack covers a venue label`, o.fl === 0, `${o.fl} pair(s)`);
    const covered = bubbleBoxes.reduce((n, b) => n + stackBoxes.filter((s) => strict(s, b)).length, 0);
    check(`z${z}: no friend stack covers a cluster bubble`, covered === 0, `${covered}`);
    const drawnDots = venues.filter((v) => !L.labelled.has(v.id) && !L.hidden.has(v.id) && L.clusters.some((c) => c.kind === 'single' && c.item.id === v.id));
    const dotsUnder = drawnDots.filter((v) => stackBoxes.some((s) => strict(s, dotBox(toScreen(v.lat, v.lng, regionAt(z), W))))).length;
    check(`z${z}: no drawn venue dot sits under a stack`, dotsUnder === 0, `${dotsUnder}`);
    const ids = L.stacks.flatMap((s) => s.members.map((m) => m.id));
    check(`z${z}: every friend drawn exactly once`, ids.length === people.length && new Set(ids).size === people.length, `${ids.length}/${people.length}`);
    const repOk = L.stacks.every((s) => s.members.every((m) => Date.parse(m.recency) <= Date.parse(s.members[0].recency)));
    check(`z${z}: each stack is led by its most recent member`, repOk);
    const leoStack = L.stacks.find((s) => s.members.some((m) => m.id === leo.id))!;
    check(`z${z}: Leo's Spotify ring is among his stack's faces`, stackFaces(leoStack.members, listening).some((m) => m.id === leo.id));
    const anchorOk = L.stacks.every((s) => {
      const a = stackAnchor(s.hang);
      return s.hang != null ? Math.abs(a.y * STACK_H + s.hang) < 1e-9 : Math.abs(a.y * STACK_H - 17) < 1e-9;
    });
    check(`z${z}: marker anchors put each stack where its box is`, anchorOk);
  }
  // positive control: the R10 layout DOES collide at the zooms in the screenshots
  for (const z of [13, 15, 17]) {
    const o = overlaps(oldLayout(z).stackBoxes, oldLayout(z).labelBoxes);
    check(`control z${z}: R10 layout overlaps (friend/friend ${o.ff}, friend/label ${o.fl})`, o.ff + o.fl > 0);
  }
  // and a sweep across every quarter zoom, 12 → 20
  let sweepBad = 0;
  let libHidden = 0;
  for (let z = 12; z <= 20; z += 0.25) {
    const { stackBoxes, labelBoxes, L } = newLayout(z);
    const o = overlaps(stackBoxes, labelBoxes);
    const n = L.stacks.reduce((s, x) => s + x.members.length, 0);
    if (o.ff + o.fl > 0 || n !== people.length) sweepBad++;
    // a stack folds into a busier venue rather than covering it: the Library (310) is never hidden
    if (L.hidden.has(lib.place_id)) libHidden++;
  }
  check('sweep z12–20 by 0.25: no overlaps, nobody lost', sweepBad === 0, `${sweepBad} zoom(s)`);
  check('sweep: the busiest venue is never hidden under a stack', libHidden === 0, `${libHidden} zoom(s)`);
  // A representative is the most recent, deterministically; faces pull a listener forward.
  const mk = (id: string, recency: string, live = false) => ({ id, lat: 0, lng: 0, placeId: live ? null : 'x', live, recency });
  const four = [mk('a', '2026-12-17T10:04:00Z'), mk('b', '2026-12-17T10:03:00Z'), mk('c', '2026-12-17T10:02:00Z'), mk('d', '2026-12-17T10:01:00Z')];
  check('faces: rep + next two by recency', stackFaces(four, new Set()).map((f) => f.id).join('') === 'abc');
  check('faces: a listener behind "+N" is pulled forward', stackFaces(four, new Set(['d'])).map((f) => f.id).join('') === 'adb');
  check('faces: the representative stays first even when not listening', stackFaces(four, new Set(['d']))[0].id === 'a');
}

if (failures > 0) {
  console.error(`\ncheck-campus-geo: ${failures} failure(s)`);
  process.exit(1);
}
console.log('\ncheck-campus-geo: all ok');
