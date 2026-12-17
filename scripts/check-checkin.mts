#!/usr/bin/env node
/**
 * Auto check-in guard (spec 21 §B): the dwell/exit state machine with a fake clock, the venue
 * boundary maths, and the map's filter/cluster rules.
 * Run: npm run check:checkin (part of `npm run typecheck`).
 */
import {
  adopt,
  CHECKIN_DWELL_MS,
  CHECKOUT_AFTER_MS,
  CHECKOUT_PAST_EDGE_M,
  INITIAL_CHECKIN_STATE,
  nextDue,
  pause,
  step,
  type CheckInAction,
  type CheckInState,
  type Sample,
} from '../src/lib/location/checkin-machine.ts';
import {
  fenceAt,
  metresBetween,
  metresPastEdge,
  metresPastZone,
  OUTLINE_SLACK_M,
  parsePolygon,
  pointInPolygon,
  type PlaceFence,
} from '../src/lib/location/geofence.ts';
import { clusterPlaces, showsGroup, toggleFilter, type MapFilter } from '../src/components/v2/map/cluster.ts';

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures++;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const S = 1000;
const MIN = 60 * S;

/** Feed samples; returns the final state and every action in order. */
function run(samples: Sample[], from: CheckInState = INITIAL_CHECKIN_STATE) {
  let state = from;
  const actions: NonNullable<CheckInAction>[] = [];
  for (const s of samples) {
    const r = step(state, s);
    state = r.state;
    if (r.action) actions.push(r.action);
  }
  return { state, actions };
}

const inside = (t: number, id = 'lib', accuracy: number | null = 20, past: number | null = null): Sample => ({
  t,
  accuracy,
  insideId: id,
  pastCheckedInEdgeM: past,
});
const outside = (t: number, past: number | null, accuracy: number | null = 20): Sample => ({
  t,
  accuracy,
  insideId: null,
  pastCheckedInEdgeM: past,
});
const at = (id: string): CheckInState => ({ checkedIn: id, candidate: null, outsideSince: null });

console.log('dwell (check in)');
{
  // spec 24 §3b (Noah, 2026-12-17: "remove 15s check in and 90s check out")
  check('dwell is 2 min', CHECKIN_DWELL_MS === 2 * MIN, `${CHECKIN_DWELL_MS}`);
  check('exit is 5 min out or 150 m past the edge', CHECKOUT_AFTER_MS === 5 * MIN && CHECKOUT_PAST_EDGE_M === 150, `${CHECKOUT_AFTER_MS} ${CHECKOUT_PAST_EDGE_M}`);
  const r = run([inside(0), inside(CHECKIN_DWELL_MS / 2), inside(CHECKIN_DWELL_MS - 1)]);
  check('no check-in before the dwell', r.actions.length === 0, JSON.stringify(r.actions));
  const one = run([inside(0)]);
  check('one fix alone never checks in', one.actions.length === 0);
  const r2 = run([inside(0), inside(CHECKIN_DWELL_MS / 2), inside(CHECKIN_DWELL_MS)]);
  check('check-in at exactly the dwell', r2.actions.length === 1 && r2.actions[0].type === 'check_in' && r2.actions[0].placeId === 'lib');
  check('state records the venue', r2.state.checkedIn === 'lib' && r2.state.candidate === null);

  const r3 = run([inside(0, 'lib', 80), inside(MIN, 'lib', 80), inside(3 * MIN, 'lib', 80)]);
  check('accuracy > 50 m never checks in', r3.actions.length === 0);
  const r4 = run([inside(0, 'lib', 50), inside(CHECKIN_DWELL_MS, 'lib', 50)]);
  check('accuracy == 50 m counts', r4.actions.length === 1);
  const r5 = run([inside(0, 'lib', null), inside(3 * MIN, 'lib', null)]);
  check('unknown accuracy never checks in', r5.actions.length === 0);

  const r6 = run([inside(0), outside(MIN, null), inside(90 * S), inside(90 * S + CHECKIN_DWELL_MS - 1)]);
  check('a precise sample outside resets the dwell', r6.actions.length === 0);
  const r7 = run([inside(0), inside(CHECKIN_DWELL_MS / 2, 'lib', 200), inside(CHECKIN_DWELL_MS)]);
  check('an imprecise blip neither breaks nor completes a dwell', r7.actions.length === 1 && r7.actions[0].type === 'check_in');
  const r8 = run([inside(0, 'lib'), inside(MIN, 'gym'), inside(MIN + CHECKIN_DWELL_MS - 1, 'gym')]);
  check('switching venue restarts the dwell', r8.actions.length === 0 && r8.state.candidate?.id === 'gym');

  const r9 = run([inside(0, 'lib', 20, -10), inside(5 * MIN, 'lib', 20, -10)], at('lib'));
  check('already checked in here: no duplicate check-in', r9.actions.length === 0);

  // A walk-through: precise fixes inside every 10 s for 1:50, then out. The old 15 s rule counted it.
  const through: Sample[] = [];
  for (let t = 0; t <= 110 * S; t += 10 * S) through.push(inside(t));
  const r10 = run([...through, outside(120 * S, null)]);
  check('walking through in under 2 min never checks in', r10.actions.length === 0, JSON.stringify(r10.actions));
  check('control: the same walk held to 2 min does', run([...through, inside(2 * MIN)]).actions.length === 1);

  // Background cadence: one fix every 20 s (Android service) completes on the first fix past 2 min.
  const bg: Sample[] = [];
  for (let t = 0; t <= 140 * S; t += 20 * S) bg.push(inside(t));
  const r11 = run(bg);
  check('20 s background fixes check in at the first fix past the dwell', r11.actions.length === 1 && r11.state.checkedIn === 'lib');
}

console.log('clock wake (nextDue)');
{
  check('nothing pending: null', nextDue(INITIAL_CHECKIN_STATE) === null && nextDue(at('lib')) === null);
  const dwelling = run([inside(1000)]).state;
  check('dwell due at since + dwell', nextDue(dwelling) === 1000 + CHECKIN_DWELL_MS);
  // A still phone sends one fix and then nothing (iOS reports by distance): re-judging that same fix
  // at nextDue is what the engine's clock wake does. Before it, nothing; at it, check in.
  const early = step(dwelling, inside(1000 + CHECKIN_DWELL_MS - 1));
  check('re-judged before due: no check-in', early.action === null);
  const woke = step(dwelling, inside(nextDue(dwelling) ?? 0));
  check('re-judged at due: check in', woke.action?.type === 'check_in' && woke.state.checkedIn === 'lib');
  check('after the check-in nothing is pending', nextDue(woke.state) === null);
  const leaving = run([outside(5000, 40)], at('lib')).state;
  check('exit due at outsideSince + exit', nextDue(leaving) === 5000 + CHECKOUT_AFTER_MS);
  const out = step(leaving, outside(nextDue(leaving) ?? 0, 40));
  check('re-judged at exit due: check out', out.action?.type === 'check_out' && out.state.checkedIn === null);
}

console.log('exit (check out)');
{
  const r = run([outside(0, 40), outside(CHECKOUT_AFTER_MS - 1, 40)], at('lib'));
  check('no check-out before CHECKOUT_AFTER_MS outside', r.actions.length === 0);
  const r2 = run([outside(0, 40), outside(CHECKOUT_AFTER_MS, 40)], at('lib'));
  check('check-out after CHECKOUT_AFTER_MS outside', r2.actions.length === 1 && r2.actions[0].type === 'check_out' && r2.state.checkedIn === null);
  const r3 = run([outside(0, 151)], at('lib'));
  check('> 150 m past the edge checks out at once', r3.actions.length === 1 && r3.actions[0].type === 'check_out');
  const r4 = run([outside(0, 150)], at('lib'));
  check('exactly 150 m checks out (>= 150 m)', r4.actions.length === 1 && r4.actions[0].type === 'check_out');
  const r4b = run([outside(0, 149)], at('lib'));
  check('149 m does not (the 5-minute timer decides)', r4b.actions.length === 0);
  const r5 = run([outside(0, 40), inside(2 * MIN, 'lib', 20, -5), outside(3 * MIN, 40), outside(3 * MIN + CHECKOUT_AFTER_MS - 1, 40)], at('lib'));
  check('stepping back inside resets the exit clock', r5.actions.length === 0);
  const r6 = run([outside(0, 400, 300), outside(10 * MIN, 400, 300)], at('lib'));
  check('a 300 m fix never checks anyone out', r6.actions.length === 0);

  const r7 = run([inside(0, 'gym', 20, 300)], at('lib'));
  check('far into another venue: check out of the old one', r7.actions[0]?.type === 'check_out' && r7.actions[0]?.placeId === 'lib');
  const r8 = run([outside(0, 60), inside(MIN, 'gym', 20, 90), inside(MIN + CHECKIN_DWELL_MS, 'gym', 20, 90)], at('lib'));
  check(
    'walking lib → gym nearby: checks in at gym after its dwell',
    r8.actions.length === 1 && r8.actions[0].type === 'check_in' && r8.actions[0].placeId === 'gym' && r8.state.checkedIn === 'gym',
    JSON.stringify(r8.actions)
  );
  // Dwell in the new venue completes on the same sample the old one times out: go straight there.
  const T = CHECKOUT_AFTER_MS;
  const r9 = run([outside(0, 60), inside(T - CHECKIN_DWELL_MS, 'gym', 20, 90), inside(T, 'gym', 20, 90)], at('lib'));
  check(
    'exit + finished dwell on one sample: a single check-in, no gap',
    r9.actions.length === 1 && r9.actions[0].type === 'check_in' && r9.actions[0].placeId === 'gym',
    JSON.stringify(r9.actions)
  );
  const r10 = run([outside(0, 60), inside(T - 1000, 'gym', 20, 90), inside(T, 'gym', 20, 90)], at('lib'));
  check(
    'exit with an unfinished dwell: check out, keep dwelling',
    r10.actions.length === 1 && r10.actions[0].type === 'check_out' && r10.state.candidate?.id === 'gym'
  );
}

console.log('pause / adopt');
{
  const dwelling = run([inside(0)]).state;
  check('pause drops the dwell', pause(dwelling).candidate === null);
  const leaving = run([outside(0, 40)], at('lib')).state;
  check('pause drops the exit clock but keeps the venue', pause(leaving).outsideSince === null && pause(leaving).checkedIn === 'lib');
  // background gap: after resume a single sample 10 min later must not complete the old dwell
  const resumed = run([inside(10 * MIN)], pause(dwelling));
  check('no dwell spans a background gap', resumed.actions.length === 0);
  check('adopt takes the server view', adopt(INITIAL_CHECKIN_STATE, 'lib').checkedIn === 'lib');
  check('adopt same venue is a no-op', adopt(leaving, 'lib') === leaving);
}

console.log('geofence');
{
  // a ~100 m square around (43.4735, -80.5275)
  const sq = parsePolygon({
    type: 'Polygon',
    coordinates: [
      [
        [-80.5281, 43.4731],
        [-80.5269, 43.4731],
        [-80.5269, 43.4739],
        [-80.5281, 43.4739],
        [-80.5281, 43.4731],
      ],
    ],
  });
  check('parses a GeoJSON polygon', sq != null && sq[0].length === 5);
  check('rejects junk', parsePolygon({ type: 'Point', coordinates: [1, 2] }) === null && parsePolygon('nope') === null);
  check('parses a JSON string', parsePolygon(JSON.stringify({ type: 'Polygon', coordinates: sq })) != null);
  if (sq) {
    check('centre is inside', pointInPolygon(43.4735, -80.5275, sq));
    check('outside is outside', !pointInPolygon(43.4745, -80.5275, sq));
    const poly: PlaceFence = { id: 'lib', name: 'Library', category: 'study', lat: 43.4735, lng: -80.5275, radiusM: 10, polygon: sq };
    const inD = metresPastEdge(poly, 43.4735, -80.5275);
    check('inside reads negative distance', inD < 0 && inD > -60, `${inD}`);
    const outD = metresPastEdge(poly, 43.4739 + 200 / 111320, -80.5275);
    check('200 m north of the edge reads ~200 m', Math.abs(outD - 200) < 3, `${outD}`);
  }
  const circle: PlaceFence = { id: 'gym', name: 'Gym', category: 'gym', lat: 43.47, lng: -80.53, radiusM: 60, polygon: null };
  check('circle fallback: inside', metresPastEdge(circle, 43.47, -80.53) === -60);
  check('circle fallback: 100 m out reads 40 m past', Math.abs(metresPastEdge(circle, 43.47 + 100 / 111320, -80.53) - 40) < 0.5);
  const near: PlaceFence = { ...circle, id: 'near', lat: 43.47 + 30 / 111320, radiusM: 100 };
  check('overlap picks the nearest centre', fenceAt(43.47, -80.53, [near, circle])?.id === 'gym');
  check('no venue → null', fenceAt(44, -80, [circle]) === null);

  // Outline grace (Peters, 2026-12-15): a ~50 m building, fix 15 m outside its wall.
  const small = parsePolygon({
    type: 'Polygon',
    coordinates: [
      [
        [-80.5310, 43.4735],
        [-80.5304, 43.4735],
        [-80.5304, 43.4739],
        [-80.5310, 43.4739],
        [-80.5310, 43.4735],
      ],
    ],
  });
  if (small) {
    const peters: PlaceFence = { id: 'peters', name: 'Peters', category: 'study', lat: 43.4737, lng: -80.5307, radiusM: 51, polygon: small };
    const just = 43.4739 + 15 / 111320;
    check('positive control: strict edge test rejects a fix 15 m out', metresPastEdge(peters, just, -80.5307) > 0);
    check('grace: a fix 15 m outside the wall is at the venue', fenceAt(just, -80.5307, [peters])?.id === 'peters');
    check('grace is OUTLINE_SLACK_M wide', Math.abs(metresPastEdge(peters, just, -80.5307) - metresPastZone(peters, just, -80.5307) - OUTLINE_SLACK_M) < 1e-9);
    const far = 43.4739 + (OUTLINE_SLACK_M + 10) / 111320;
    check('past the grace band: not at the venue', fenceAt(far, -80.5307, [peters]) === null);
    // strictly inside one outline beats sitting in a neighbour's grace band, even if its centre is nearer
    // its centre point sits nearer the fix than Peters' does, so nearest-centre alone would pick it
    const neighbour: PlaceFence = { ...peters, id: 'next', lat: 43.4739 + 3 / 111320, polygon: [[
      [-80.5310, 43.4739 + 20 / 111320],
      [-80.5304, 43.4739 + 20 / 111320],
      [-80.5304, 43.4739 + 40 / 111320],
      [-80.5310, 43.4739 + 40 / 111320],
      [-80.5310, 43.4739 + 20 / 111320],
    ]] };
    const nearTop = 43.4739 - 2 / 111320;
    check('control: nearest centre alone would pick the neighbour', metresBetween(nearTop, -80.5307, neighbour.lat, neighbour.lng) < metresBetween(nearTop, -80.5307, peters.lat, peters.lng));
    check('strictly inside beats a neighbour\'s grace', fenceAt(nearTop, -80.5307, [neighbour, peters])?.id === 'peters');
    check('circles get no extra grace', metresPastZone(circle, 43.47, -80.53) === metresPastEdge(circle, 43.47, -80.53));
  } else {
    check('small outline parses', false);
  }
}

console.log('filters + clustering');
{
  const none = new Set<MapFilter>();
  check('All shows everything', showsGroup(none, 'food') && showsGroup(none, 'friends'));
  const food = toggleFilter(none, 'food');
  check('picking Food narrows to Food', showsGroup(food, 'food') && !showsGroup(food, 'gym') && !showsGroup(food, 'friends'));
  const both = toggleFilter(food, 'friends');
  check('multi-select', showsGroup(both, 'food') && showsGroup(both, 'friends') && !showsGroup(both, 'campus'));
  check('unpicking the last chip is All again', toggleFilter(food, 'food').size === 0);
  let all = new Set<MapFilter>();
  for (const f of ['campus', 'food', 'gym', 'nightlife', 'friends'] as const) all = toggleFilter(all, f);
  check('every chip picked collapses to All', all.size === 0);

  const pts = [
    { id: 'a', lat: 43.4735, lng: -80.5275, count: 12 },
    { id: 'b', lat: 43.47351, lng: -80.52751, count: null },
    { id: 'c', lat: 43.49, lng: -80.5, count: 9 },
  ];
  const zoomedIn = clusterPlaces(pts, { latitude: 43.4735, longitude: -80.5275, latitudeDelta: 0.005, longitudeDelta: 0.005 }, 390);
  check('zoomed in: no clusters', zoomedIn.every((c) => c.kind === 'single') && zoomedIn.length === 3);
  const out = clusterPlaces(pts, { latitude: 43.48, longitude: -80.51, latitudeDelta: 0.08, longitudeDelta: 0.08 }, 390);
  const cl = out.find((c) => c.kind === 'cluster');
  check('zoomed out: neighbours merge', out.length === 2 && cl?.kind === 'cluster' && cl.items.length === 2);
  check('cluster count sums only real counts', cl?.kind === 'cluster' && cl.count === 12);
}

if (failures > 0) {
  console.error(`\ncheck-checkin: ${failures} failure(s)`);
  process.exit(1);
}
console.log('\ncheck-checkin: all ok');
