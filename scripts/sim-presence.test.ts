#!/usr/bin/env node
/// <reference types="node" />
/**
 * sim-presence (spec 24 §3b): does a venue's count rise and fall NATURALLY?
 *
 * Five simulated accounts walk around Laurier's Library, sending a GPS fix every 10 s (the
 * foreground watcher's cadence). Each fix goes through the app's own check-in code:
 *   geofence.sampleFor  → checkin-machine.step  → on an action, set_presence(p_place_id) (presence.ts checkInAt)
 * and the server side is the real SQL: presence + its presence_stamp_place_since trigger, set_presence,
 * set_presence_visibility, place_live_counts (the venue count the map paints) and friends_on_map.
 *
 * NEVER PROD. There is no Docker here, so the SQL runs in PGlite (Postgres compiled to WASM) against
 * minimal stub tables. The function bodies are the repo's latest migration definitions (or, with
 * --defs <file>, a pg_get_functiondef dump of prod) with one rewrite: now() → sim_now(), a clock the
 * test moves. auth.uid() reads request.jwt.claim.sub, as on Supabase.
 *
 * The rule (checkin-machine.ts, spec 24 §3b): in after ~2 min continuously inside at ≤ 50 m accuracy;
 * out after ≥ 5 min outside, or at the first fix ≥ 150 m past the venue's edge.
 *
 *   A  walks in from 300 m, pockets the phone, stays 10 min, then waits outside 80 m away
 *        → +1 only after ~2 min inside at ≤ 50 m (on the background service's 20 s fixes),
 *          −1 by the 5-minute timer (80 m is short of the 150 m rule)
 *   B  walks straight through without stopping (~1.5 min inside) → never counted
 *   C  enters, then GPS jitters ±40 m on the edge for 5 min     → +1 once, no flapping
 *   D  enters with ghost mode on                                → never counted (even if a stale write lands)
 *   E  enters, stays 5 min, bikes 200 m away                    → +1, then −1 at the first fix ≥ 150 m past
 *
 * Run:  node --no-warnings scripts/sim-presence.test.ts [--defs prod_defs.sql] [--csv out.csv] [--mutants]
 * Needs @electric-sql/pglite: from node_modules, or set PGLITE_DIR to a folder whose node_modules has it.
 * --mutants re-runs the simulation against deliberately broken copies of the client rules and the SQL
 * and requires every one of them to FAIL (proof the assertions discriminate).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type MachineModule = typeof import('../src/lib/location/checkin-machine.ts');
type GeofenceModule = typeof import('../src/lib/location/geofence.ts');
type CheckInState = import('../src/lib/location/checkin-machine.ts').CheckInState;
type PlaceFence = import('../src/lib/location/geofence.ts').PlaceFence;

type Db = {
  exec(sql: string): Promise<unknown>;
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const argVal = (k: string): string | null => {
  const i = args.indexOf(k);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};
const MUTANT = process.env.SIM_MUTANT ?? '';

// ───────────────────────────── the world ─────────────────────────────

const CAMPUS = 'wilfrid laurier university';
const T0 = Date.parse('2026-12-17T14:00:00Z');
const STEP_S = 10; // the foreground watcher: timeInterval 10 s
const BG_STEP_S = 20; // the background service: background-checkin.ts BG_INTERVAL_MS
const LOG_S = 30;
const END_S = 25 * 60;
const SPEC_ACCURACY_M = 50; // spec 21 §B: a fix counts toward a check-in only at ≤ 50 m
const BASELINE = 10; // ≥ 8, so the count is painted (place_live_counts hides < 8)

// Laurier's campus venues, from prod campus_places (read-only snapshot, 2026-12-17). Outer rings only.
type VenueRow = {
  id: string;
  key: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  radiusM: number;
  sort: number;
  ring: number[][] | null;
};
const VENUES: VenueRow[] = [
  { id: 'fd9affe4-ccbc-4c64-9e9b-9ef2fbae5479', key: 'library', name: 'Library', category: 'study', lat: 43.4728479, lng: -80.5299164, radiusM: 32, sort: 1, ring: [[-80.5300146, 43.4726369], [-80.5302551, 43.4729872], [-80.5299143, 43.4731104], [-80.5298058, 43.4729534], [-80.5296738, 43.4727602], [-80.5300146, 43.4726369]] },
  { id: '6ff1372b-c9d3-4df4-b93f-c424187b570d', key: 'peters', name: 'Peters Building', category: 'study', lat: 43.4736657, lng: -80.5306955, radiusM: 51, sort: 4, ring: null },
  { id: '89735e71-9073-4cf1-9447-5e06e4c1b5d3', key: 'fnc', name: 'Fred Nichols Centre', category: 'social', lat: 43.473466, lng: -80.5288471, radiusM: 38, sort: 7, ring: null },
  { id: '639069ef-fe70-4176-993c-18ca61a48ca2', key: 'concourse', name: 'The Concourse', category: 'social', lat: 43.4737182, lng: -80.5291889, radiusM: 25, sort: 8, ring: null },
  { id: '1a535aa3-b2b0-4433-8316-3ff2fb014913', key: 'terrace', name: 'The Terrace', category: 'food', lat: 43.4733394, lng: -80.5286282, radiusM: 29, sort: 10, ring: null },
  { id: '7c863eef-1e52-42c5-a105-ed0aff751ff7', key: 'turret', name: 'The Turret', category: 'night', lat: 43.473543, lng: -80.5288146, radiusM: 35, sort: 11, ring: null },
  { id: 'a97ac417-5436-4803-9d7e-560fd5f7316b', key: 'lazaridis', name: 'Lazaridis Hall', category: 'study', lat: 43.4751097, lng: -80.5295149, radiusM: 58, sort: 2, ring: null },
];
const LIB = VENUES[0];

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACTORS = ['A', 'B', 'C', 'D', 'E'] as const;
type ActorName = (typeof ACTORS)[number];
const ID: Record<ActorName, string> = { A: uid(1), B: uid(2), C: uid(3), D: uid(4), E: uid(5) };
const NON_FRIEND = uid(90);
const FRIEND = uid(91);
const BASE_IDS = Array.from({ length: BASELINE }, (_, i) => uid(100 + i));

// ───────────────────────────── harness ─────────────────────────────

let failures = 0;
const failed: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures++;
    failed.push(name);
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function loadPglite(): Promise<new () => Db> {
  const bases = [path.join(ROOT, 'package.json'), process.env.PGLITE_DIR ? path.join(process.env.PGLITE_DIR, 'package.json') : null];
  for (const b of bases) {
    if (!b) continue;
    try {
      const resolved = createRequire(b).resolve('@electric-sql/pglite');
      const mod = (await import(pathToFileURL(resolved).href)) as { PGlite: new () => Db };
      return mod.PGlite;
    } catch {
      // try the next base
    }
  }
  console.error('sim-presence: @electric-sql/pglite not found. `npm i @electric-sql/pglite` in a scratch folder and set PGLITE_DIR to it.');
  process.exit(2);
}

/** The client modules: the real ones, or (for --mutants) a broken copy in a temp folder. */
async function loadClient(): Promise<{ cm: MachineModule; gf: GeofenceModule }> {
  const src = path.join(ROOT, 'src', 'lib', 'location');
  let dir = src;
  const edit = CLIENT_MUTANTS[MUTANT];
  if (edit) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-presence-'));
    for (const f of ['checkin-machine.ts', 'geofence.ts']) {
      let text = fs.readFileSync(path.join(src, f), 'utf8');
      if (f === edit.file) {
        if (!text.includes(edit.from)) throw new Error(`mutant ${MUTANT}: pattern not found in ${f}`);
        text = text.replace(edit.from, edit.to);
      }
      fs.writeFileSync(path.join(dir, f), text);
    }
  }
  const cm = (await import(pathToFileURL(path.join(dir, 'checkin-machine.ts')).href)) as MachineModule;
  const gf = (await import(pathToFileURL(path.join(dir, 'geofence.ts')).href)) as GeofenceModule;
  return { cm, gf };
}

// The server functions the check-in path and the map read, plus the helpers they call.
const FUNCTIONS = [
  'my_verified_campus',
  'is_friend_of',
  'is_blocked_either_way',
  'can_view_live_location',
  'presence_stamp_place_since',
  'set_presence',
  'set_presence_visibility',
  'touch_place_presence',
  'place_live_counts',
  'friends_on_map',
];

/** Every `create [or replace] function public.<name>(` statement in `sql`, in order. */
function functionStatements(sql: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${name}\\s*\\(`, 'gi');
  for (let m = re.exec(sql); m; m = re.exec(sql)) {
    const rest = sql.slice(m.index);
    const tag = /\bas\s+(\$[A-Za-z_]*\$)/i.exec(rest);
    if (!tag) continue;
    const bodyStart = tag.index + tag[0].length;
    const close = rest.indexOf(tag[1], bodyStart);
    if (close < 0) continue;
    const semi = rest.indexOf(';', close + tag[1].length);
    out.push(rest.slice(0, semi < 0 ? undefined : semi + 1));
    re.lastIndex = m.index + (semi < 0 ? rest.length : semi + 1);
  }
  return out;
}

/** The latest definition of each function: from the repo's migrations, or from a prod dump. */
function loadDefinitions(): { defs: Map<string, string>; source: string } {
  const defsFile = argVal('--defs');
  const defs = new Map<string, string>();
  if (defsFile) {
    const sql = fs.readFileSync(defsFile, 'utf8');
    for (const fn of FUNCTIONS) {
      const all = functionStatements(sql, fn);
      if (all.length) defs.set(fn, all[all.length - 1]);
    }
    return { defs, source: defsFile };
  }
  // schema.sql is the pre-migration base (is_blocked_either_way lives only there); migrations override it.
  const dir = path.join(ROOT, 'supabase', 'migrations');
  const files = [
    path.join(ROOT, 'supabase', 'schema.sql'),
    ...fs.readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort().map((f) => path.join(dir, f)),
  ];
  for (const f of files) {
    const sql = fs.readFileSync(f, 'utf8');
    for (const fn of FUNCTIONS) {
      const all = functionStatements(sql, fn);
      if (all.length) defs.set(fn, all[all.length - 1]);
    }
  }
  return { defs, source: 'supabase/schema.sql + migrations (latest definition of each)' };
}

// Server mutants: text edits to one function, each a plausible regression.
const SQL_MUTANTS: Record<string, { fn: string; from: string | RegExp; to: string }> = {
  // (dropping place_live_counts' visibility <> 'off' alone is an equivalent mutant: its count only takes 'campus' rows)
  'write-unghosts': { fn: 'set_presence', from: /coalesce\(p_visibility::presence_visibility, v_vis, 'campus'\)/, to: "coalesce(p_visibility::presence_visibility, 'campus')" },
  'friends-leak': { fn: 'friends_on_map', from: /and is_friend_of\(pr\.user_id\)/, to: '' },
  'join-fanout': {
    fn: 'place_live_counts',
    from: /join profiles t on t\.id = pr\.user_id/,
    to: 'join profiles t on t.id = pr.user_id left join friend_requests fx on fx.status = \'accepted\' and (fx.requester_id = pr.user_id or fx.recipient_id = pr.user_id)',
  },
  'sticky-checkout': { fn: 'set_presence', from: /set place_id = excluded\.place_id,/, to: 'set place_id = coalesce(excluded.place_id, pr.place_id),' },
};
// Client mutants: one constant or rule in the real modules, broken.
const CLIENT_MUTANTS: Record<string, { file: string; from: string; to: string }> = {
  'no-dwell': { file: 'checkin-machine.ts', from: 'CHECKIN_DWELL_MS = 120_000', to: 'CHECKIN_DWELL_MS = 0' },
  // the rule spec 24 removed (90d14b5): 15 s in, 90 s out
  'old-15s-dwell': { file: 'checkin-machine.ts', from: 'CHECKIN_DWELL_MS = 120_000', to: 'CHECKIN_DWELL_MS = 15_000' },
  'no-accuracy-gate': { file: 'checkin-machine.ts', from: 'CHECKIN_MAX_ACCURACY_M = 50', to: 'CHECKIN_MAX_ACCURACY_M = 1000' },
  'fast-exit': { file: 'checkin-machine.ts', from: 'CHECKOUT_AFTER_MS = 300_000', to: 'CHECKOUT_AFTER_MS = 20_000' },
  'old-90s-exit': { file: 'checkin-machine.ts', from: 'CHECKOUT_AFTER_MS = 300_000', to: 'CHECKOUT_AFTER_MS = 90_000' },
  'slow-exit': { file: 'checkin-machine.ts', from: 'CHECKOUT_AFTER_MS = 300_000', to: 'CHECKOUT_AFTER_MS = 600_000' },
  'no-far-exit': { file: 'checkin-machine.ts', from: 'CHECKOUT_PAST_EDGE_M = 150', to: 'CHECKOUT_PAST_EDGE_M = 1e9' },
};

const STUBS = `
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function public.sim_now() returns timestamptz language sql stable as
  $$ select coalesce(nullif(current_setting('sim.now', true), '')::timestamptz, now()) $$;

create type public.presence_visibility as enum ('friends', 'campus', 'off');

create table public.profiles (
  id uuid primary key, university text, university_email_verified boolean not null default false,
  is_disabled boolean default false, display_name text not null, handle text, avatar_url text,
  program_id uuid, patron_key text
);
create table public.campus_places (
  id uuid primary key, campus text not null, key text not null, name text not null, category text not null,
  lat double precision not null, lng double precision not null, radius_m integer not null default 80,
  sort_order integer not null default 0, active boolean not null default true, geofence jsonb,
  short_label text
);
create table public.presence (
  user_id uuid primary key references public.profiles (id), place_id uuid references public.campus_places (id),
  lat double precision, lng double precision,
  visibility public.presence_visibility not null default 'campus',
  updated_at timestamptz not null default public.sim_now(), place_since timestamptz
);
create table public.friend_requests (requester_id uuid not null, recipient_id uuid not null, status text not null);
create table public.blocked_users (blocker_id uuid not null, blocked_id uuid not null);
create table public.live_locations (user_id uuid primary key, lat double precision, lng double precision, expires_at timestamptz);
create table public.location_shares (owner_id uuid, viewer_id uuid, expires_at timestamptz);
create table public.location_sharing_prefs (user_id uuid primary key, mode text, all_expires_at timestamptz);
create table public.user_courses (id uuid primary key, code text);
create table public.goals (id uuid primary key, label text);
create table public.lock_in_sessions (
  user_id uuid, status text, started_at timestamptz, paused boolean, paused_at timestamptz,
  accumulated_paused_seconds integer, course_id uuid, goal_id uuid, goal_detail text, category text, activity text
);
`;

async function buildDb(PGlite: new () => Db): Promise<{ db: Db; source: string }> {
  const db = new PGlite();
  await db.exec(STUBS);
  const { defs, source } = loadDefinitions();
  const sqlMutant = SQL_MUTANTS[MUTANT];
  for (const fn of FUNCTIONS) {
    let def = defs.get(fn);
    if (!def) throw new Error(`no definition found for ${fn} in ${source}`);
    if (sqlMutant && sqlMutant.fn === fn) {
      const next = def.replace(sqlMutant.from, sqlMutant.to);
      if (next === def) throw new Error(`mutant ${MUTANT}: pattern not found in ${fn}`);
      def = next;
    }
    // The one rewrite: the server's clock is the simulation's.
    def = def.replace(/\bnow\(\)/g, 'public.sim_now()');
    await db.exec(`drop function if exists public.${fn} cascade;`).catch(() => {});
    await db.exec(def);
  }
  await db.exec(`create trigger presence_stamp_place_since before insert or update on public.presence
                 for each row execute function public.presence_stamp_place_since();`);
  for (const v of VENUES) {
    await db.query(
      `insert into campus_places (id, campus, key, name, category, lat, lng, radius_m, sort_order, geofence)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [v.id, CAMPUS, v.key, v.name, v.category, v.lat, v.lng, v.radiusM, v.sort, v.ring ? JSON.stringify({ type: 'Polygon', coordinates: [v.ring] }) : null]
    );
  }
  const people: [string, string][] = [
    ...ACTORS.map((a): [string, string] => [ID[a], `Sim ${a}`]),
    [NON_FRIEND, 'Sim Stranger'],
    [FRIEND, 'Sim Friend'],
    ...BASE_IDS.map((id, i): [string, string] => [id, `Base ${i + 1}`]),
  ];
  for (const [id, name] of people) {
    await db.query(`insert into profiles (id, university, university_email_verified, display_name) values ($1, 'Wilfrid Laurier University', true, $2)`, [id, name]);
  }
  // FRIEND is friends with all five; NON_FRIEND with nobody.
  for (const a of ACTORS) await db.query(`insert into friend_requests values ($1, $2, 'accepted')`, [FRIEND, ID[a]]);
  // ...and two of the baseline crowd are friends with a third (so a fan-out join would show).
  await db.query(`insert into friend_requests values ($1, $2, 'accepted'), ($1, $3, 'accepted')`, [BASE_IDS[0], BASE_IDS[1], BASE_IDS[2]]);
  return { db, source };
}

// ───────────────────────────── geometry + paths ─────────────────────────────

const M_LAT = 111320;
const M_LNG = 111320 * Math.cos((LIB.lat * Math.PI) / 180);
type Pt = { x: number; y: number }; // metres east / north of the Library's registry centre
const toLatLng = (p: Pt) => ({ lat: LIB.lat + p.y / M_LAT, lng: LIB.lng + p.x / M_LNG });

type Leg = { until: number; to: Pt; acc: number | ((t: number) => number); jitterM?: number };
type Fix = { lat: number; lng: number; accuracy: number };

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A path: start point, then legs each ending at `until` (s) at `to`, linearly interpolated. */
function pathOf(start: Pt, legs: Leg[], seed: number): (t: number) => Fix {
  const rng = mulberry32(seed);
  return (t: number) => {
    let from = start;
    let t0 = 0;
    for (const leg of legs) {
      if (t < leg.until) {
        const k = leg.until === t0 ? 1 : (t - t0) / (leg.until - t0);
        let p = { x: from.x + (leg.to.x - from.x) * k, y: from.y + (leg.to.y - from.y) * k };
        if (leg.jitterM) p = { x: p.x + (rng() * 2 - 1) * (leg.jitterM / 4), y: p.y + (rng() * 2 - 1) * leg.jitterM };
        const acc = typeof leg.acc === 'number' ? leg.acc : leg.acc(rng());
        return { ...toLatLng(p), accuracy: acc };
      }
      from = leg.to;
      t0 = leg.until;
    }
    const last = legs[legs.length - 1];
    return { ...toLatLng(last.to), accuracy: typeof last.acc === 'number' ? last.acc : 12 };
  };
}

/** Walking time (s) between two points at `speed` m/s. */
const walk = (a: Pt, b: Pt, speed = 1.4) => Math.round(Math.hypot(a.x - b.x, a.y - b.y) / speed);

// ───────────────────────────── the run ─────────────────────────────

type Action = { t: number; who: ActorName; type: 'check_in' | 'check_out'; placeId: string };
type Row = { t: number; count: number | null; level: string; inside: Record<ActorName, boolean>; friendSees: string[] };

async function main() {
  const PGlite = await loadPglite();
  const { cm, gf } = await loadClient();
  const { db, source } = await buildDb(PGlite);

  const fences: PlaceFence[] = VENUES.map((v) => ({
    id: v.id,
    name: v.name,
    category: v.category,
    lat: v.lat,
    lng: v.lng,
    radiusM: v.radiusM,
    // the same parse place-fences.ts applies to get_place_geofences' column
    polygon: gf.parsePolygon(v.ring ? { type: 'Polygon', coordinates: [v.ring] } : null),
  }));
  const libFence = fences[0];
  const pastZone = (p: Pt) => {
    const ll = toLatLng(p);
    return gf.metresPastZone(libFence, ll.lat, ll.lng);
  };
  // The zone's southern edge on the Library's meridian (the app's own geometry: outline + slack).
  let lo = 0;
  let hi = 300;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (pastZone({ x: 0, y: -mid }) > 0) hi = mid;
    else lo = mid;
  }
  const EDGE = (lo + hi) / 2; // metres south of centre
  const inside = (y: number): Pt => ({ x: 0, y: -EDGE + y }); // y metres inside (north of) the edge

  const clock = async (t: number) => {
    await db.query(`select set_config('sim.now', $1, false)`, [new Date(T0 + t * 1000).toISOString()]);
  };
  const as = async (who: string) => {
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who]);
  };
  // presence.ts checkInAt / setPresenceVisibility, minus the HTTP hop
  const checkInAt = async (who: string, placeId: string | null) => {
    await as(who);
    await db.query(`select * from public.set_presence(p_place_id => $1::uuid)`, [placeId]);
  };
  const setVisibility = async (who: string, v: 'friends' | 'campus' | 'off') => {
    await as(who);
    await db.query(`select public.set_presence_visibility($1)`, [v]);
  };

  // ── paths (t in seconds) ──
  const far = (m: number): Pt => ({ x: 0, y: -EDGE - m });
  const indoor = (r: number) => 65 + r * 25; // settling indoor GPS: 65–90 m, too coarse to count
  // A: from 300 m south, walks in and pockets the phone (the background service's 20 s fixes from the
  // door on); the first 2+ minutes indoors are coarse, then 30 m; stays 10 min; then waits 80 m out.
  const aStart = far(300);
  const aEdgeT = 60 + walk(aStart, inside(0));
  const aCentreT = aEdgeT + walk(inside(0), { x: 0, y: 0 });
  const aPreciseT = aCentreT + 120;
  const aLeaveT = aEdgeT + 600;
  const aWait = far(80);
  const pathA = pathOf(aStart, [
    { until: 60, to: aStart, acc: 12 },
    { until: aEdgeT, to: inside(0), acc: 12 },
    { until: aCentreT, to: { x: 0, y: 0 }, acc: indoor },
    { until: aPreciseT, to: { x: 0, y: 0 }, acc: indoor },
    { until: aLeaveT, to: { x: 0, y: 0 }, acc: 30 },
    { until: aLeaveT + walk({ x: 0, y: 0 }, aWait), to: aWait, acc: 12 },
    { until: END_S + 1, to: aWait, acc: 12 },
  ], 11);
  /** A's phone is in a pocket from the door on: fixes come from the background service only. */
  const aBackground = (t: number) => t >= aEdgeT;
  // B: walks straight through the Library's zone, south → north at a stroll (1 m/s), never stopping:
  // ~1.5 min inside, every fix precise. The old 15 s dwell checked this in; 2 min must not.
  const bFrom: Pt = { x: 0, y: -EDGE - 150 };
  const bTo: Pt = { x: 0, y: 150 };
  const pathB = pathOf(bFrom, [
    { until: 90, to: bFrom, acc: 10 },
    { until: 90 + walk(bFrom, bTo, 1.0), to: bTo, acc: 10 },
    { until: END_S + 1, to: bTo, acc: 10 },
  ], 22);
  // C: walks in to 10 m inside and settles past the dwell; then stands ON the edge while the fixes
  // jitter ±40 m for 5 min.
  const cStart = far(100);
  const cInT = 120 + walk(cStart, inside(10));
  const cJitterFrom = cInT + 150;
  const cJitterTo = cJitterFrom + 300;
  const pathC = pathOf(cStart, [
    { until: 120, to: cStart, acc: 12 },
    { until: cInT, to: inside(10), acc: 15 },
    { until: cJitterFrom, to: inside(10), acc: 30 },
    { until: cJitterFrom + 1, to: inside(0), acc: 30 },
    { until: cJitterTo, to: inside(0), acc: (r) => 25 + r * 20, jitterM: 40 },
    { until: cJitterTo + walk(inside(0), far(300)), to: far(300), acc: 12 },
    { until: END_S + 1, to: far(300), acc: 12 },
  ], 33);
  // D: ghost mode on before leaving home; walks in, stays 6 min, leaves.
  const dStart = far(200);
  const dInT = 180 + walk(dStart, { x: 0, y: 0 });
  const pathD = pathOf(dStart, [
    { until: 180, to: dStart, acc: 12 },
    { until: dInT, to: { x: 0, y: 0 }, acc: 20 },
    { until: dInT + 360, to: { x: 0, y: 0 }, acc: 30 },
    { until: dInT + 360 + walk({ x: 0, y: 0 }, far(300)), to: far(300), acc: 12 },
    { until: END_S + 1, to: far(300), acc: 12 },
  ], 44);
  // E: walks in, stays 5 min, then bikes (5 m/s) to 200 m past the edge.
  const eStart = far(200);
  const eInT = 240 + walk(eStart, inside(15));
  const eLeaveT = eInT + 300;
  const eGoneT = eLeaveT + walk(inside(15), far(200), 5);
  const pathE = pathOf(eStart, [
    { until: 240, to: eStart, acc: 12 },
    { until: eInT, to: inside(15), acc: 15 },
    { until: eLeaveT, to: inside(15), acc: 30 },
    { until: eGoneT, to: far(200), acc: 12 },
    { until: END_S + 1, to: far(200), acc: 12 },
  ], 55);
  const PATH: Record<ActorName, (t: number) => Fix> = { A: pathA, B: pathB, C: pathC, D: pathD, E: pathE };

  // ── setup at t = 0 ──
  await clock(0);
  for (const id of BASE_IDS) await checkInAt(id, LIB.id); // ten people already in the Library
  await setVisibility(ID.D, 'off'); // D: ghost on (engine.setGhostMode → set_presence_visibility('off'))

  const machine: Record<ActorName, CheckInState> = { A: cm.INITIAL_CHECKIN_STATE, B: cm.INITIAL_CHECKIN_STATE, C: cm.INITIAL_CHECKIN_STATE, D: cm.INITIAL_CHECKIN_STATE, E: cm.INITIAL_CHECKIN_STATE };
  const ghost: Record<ActorName, boolean> = { A: false, B: false, C: false, D: true, E: false };
  const actions: Action[] = [];
  const rows: Row[] = [];
  const insideFixes: Record<ActorName, { t: number; precise: boolean }[]> = { A: [], B: [], C: [], D: [], E: [] };
  const dStaleWriteT = Math.ceil((dInT + 120) / STEP_S) * STEP_S;

  // engine.evaluate(), step for step: ghost → nothing; else sampleFor → step → on an action, set_presence.
  async function evaluate(who: ActorName, t: number) {
    const fix = PATH[who](t);
    const ll = { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy };
    // 'precise' per the spec (≤ 50 m), not the module's constant, so a mutated gate can't move the goalposts
    if (gf.fenceAt(ll.lat, ll.lng, fences)?.id === LIB.id) insideFixes[who].push({ t, precise: fix.accuracy <= SPEC_ACCURACY_M });
    if (ghost[who]) return;
    const { state, action } = cm.step(machine[who], gf.sampleFor(T0 + t * 1000, ll, fences, machine[who].checkedIn));
    if (action) {
      await checkInAt(ID[who], action.type === 'check_in' ? action.placeId : null);
      actions.push({ t, who, type: action.type, placeId: action.placeId });
    }
    machine[who] = state;
  }

  const readCount = async (who: string) => {
    await as(who);
    const r = await db.query<Record<string, unknown>>(`select * from public.place_live_counts()`);
    return r.rows;
  };
  const readFriends = async (who: string) => {
    await as(who);
    return (await db.query<{ user_id: string; display_name: string; place_id: string }>(`select * from public.friends_on_map()`)).rows;
  };
  const truthInside = async (): Promise<Record<ActorName, boolean>> => {
    const r = await db.query<{ user_id: string }>(
      `select user_id from presence where place_id = $1 and visibility <> 'off'`,
      [LIB.id]
    );
    const s = new Set(r.rows.map((x) => x.user_id));
    return { A: s.has(ID.A), B: s.has(ID.B), C: s.has(ID.C), D: s.has(ID.D), E: s.has(ID.E) };
  };

  let nonFriendSawIdentity = false;
  let nonFriendColumns: string[] = [];
  let nonFriendFriendsHere = 0;
  let friendSawA = false;
  let friendSawD = false;
  let friendDupes = false;
  let mismatch: string | null = null;
  let dStaleLanded = false;

  for (let t = 0; t <= END_S; t += STEP_S) {
    await clock(t);
    for (const who of ACTORS) {
      if (who === 'A' && aBackground(t) && t % BG_STEP_S !== 0) continue; // no fix this 10 s
      await evaluate(who, t);
    }
    if (t === dStaleWriteT) {
      // A stale background write racing ghost mode: the server must still not count D.
      await checkInAt(ID.D, LIB.id);
      const d = await db.query<{ place_id: string | null; visibility: string }>(`select place_id, visibility::text from presence where user_id = $1`, [ID.D]);
      dStaleLanded = d.rows[0]?.place_id === LIB.id && d.rows[0]?.visibility === 'off';
    }
    const counts = await readCount(NON_FRIEND);
    const lib = counts.find((r) => r.place_id === LIB.id);
    const count = (lib?.live_count as number | null) ?? null;
    const truth = await truthInside();
    const clientIn = ACTORS.filter((a) => machine[a].checkedIn === LIB.id).length;
    const delta = count == null ? null : count - BASELINE;
    if (!mismatch && delta !== clientIn) mismatch = `t=${t}s count=${count} (Δ${delta}) but the clients hold ${clientIn} check-ins`;
    nonFriendColumns = counts.length ? Object.keys(counts[0]) : nonFriendColumns;
    nonFriendFriendsHere = Math.max(nonFriendFriendsHere, ...counts.map((r) => Number(r.friends_here ?? 0)));
    const nf = await readFriends(NON_FRIEND);
    if (nf.length > 0) nonFriendSawIdentity = true;
    const fr = await readFriends(FRIEND);
    if (fr.some((r) => r.user_id === ID.A && r.place_id === LIB.id)) friendSawA = true;
    if (fr.some((r) => r.user_id === ID.D)) friendSawD = true;
    if (new Set(fr.map((r) => r.user_id)).size !== fr.length) friendDupes = true;
    rows.push({ t, count, level: String(lib?.level ?? ''), inside: truth, friendSees: fr.map((r) => r.display_name) });
  }

  // ── CSV, every simulated 30 s ──
  const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  const csv = ['t_s,clock,live_count,baseline,delta,level,A,B,C,D,E,friend_sees'];
  for (const r of rows.filter((x) => x.t % LOG_S === 0)) {
    const d = r.count == null ? '' : String(r.count - BASELINE);
    csv.push([r.t, mmss(r.t), r.count ?? '', BASELINE, d, r.level, ...ACTORS.map((a) => (r.inside[a] ? 1 : 0)), `"${r.friendSees.join(' ')}"`].join(','));
  }
  const csvPath = argVal('--csv') ?? process.env.SIM_PRESENCE_CSV ?? path.join(os.tmpdir(), 'sim-presence.csv');
  fs.writeFileSync(csvPath, csv.join('\n') + '\n');
  if (!MUTANT) {
    console.log(`sim-presence — SQL from ${source}`);
    console.log(`zone edge ${EDGE.toFixed(1)} m south of the Library's centre; dwell ${cm.CHECKIN_DWELL_MS / 1000}s at ≤${cm.CHECKIN_MAX_ACCURACY_M} m, exit ${cm.CHECKOUT_AFTER_MS / 1000}s out or ≥${cm.CHECKOUT_PAST_EDGE_M} m past\n`);
    console.log(csv.join('\n'));
    console.log(`\n(CSV: ${csvPath})`);
    console.log('\nactions:');
    for (const a of actions) console.log(`  ${mmss(a.t)}  ${a.who}  ${a.type}${a.placeId === LIB.id ? ' Library' : ` ${a.placeId}`}`);
    console.log('');
  }

  // ── assertions ──
  const deltas = rows.map((r) => (r.count == null ? null : r.count - BASELINE));
  const of = (who: ActorName, type: Action['type']) => actions.filter((a) => a.who === who && a.type === type);

  check('the count is painted all run (baseline ≥ 8)', deltas.every((d) => d != null));
  check('never below baseline, never negative', deltas.every((d) => d != null && d >= 0), `min Δ ${Math.min(...deltas.map((d) => d ?? -99))}`);
  check('count − baseline equals the check-ins the clients hold, every 10 s (no double count, no ghost)', mismatch == null, mismatch ?? '');
  const peak = Math.max(...deltas.map((d) => d ?? 0));
  const peakRow = rows.find((r) => r.count != null && r.count - BASELINE === peak);
  check('peak is 3 (A + C + E)', peak === 3 && !!peakRow && peakRow.inside.A && peakRow.inside.C && peakRow.inside.E, `peak Δ${peak}`);
  check('back to baseline after everyone leaves', deltas[deltas.length - 1] === 0);

  // The rule spec 24 §3b names, pinned here so a drifted constant fails even where a path would pass.
  check(
    'the rule: ~2 min in at ≤ 50 m; out after 5 min or 150 m past',
    cm.CHECKIN_DWELL_MS === 120_000 && cm.CHECKIN_MAX_ACCURACY_M === SPEC_ACCURACY_M && cm.CHECKOUT_AFTER_MS === 300_000 && cm.CHECKOUT_PAST_EDGE_M === 150,
    `${cm.CHECKIN_DWELL_MS} ${cm.CHECKIN_MAX_ACCURACY_M} ${cm.CHECKOUT_AFTER_MS} ${cm.CHECKOUT_PAST_EDGE_M}`
  );
  const DWELL_S = 120; // spec values, not the module's, so a mutated constant can't move the goalposts
  const EXIT_S = 300;

  // A: not before ~2 min of PRECISE fixes inside; the coarse indoor minutes didn't count
  const aIn = of('A', 'check_in');
  const aFirstPrecise = insideFixes.A.find((f) => f.precise)?.t ?? -1;
  const aCoarseSpan = insideFixes.A.filter((f) => !f.precise).map((f) => f.t);
  check('A: the coarse (65–90 m) indoor fixes span ≥ 2 min (precondition)', aCoarseSpan.length > 1 && aCoarseSpan[aCoarseSpan.length - 1] - aCoarseSpan[0] >= DWELL_S);
  check(
    'A: +1 once, ~2 min after the first ≤ 50 m fix inside (on 20 s background fixes)',
    aIn.length === 1 && aIn[0].t >= aFirstPrecise + DWELL_S && aIn[0].t <= aFirstPrecise + DWELL_S + BG_STEP_S,
    `check-ins at ${aIn.map((a) => a.t).join(',')}s, first precise fix inside at ${aFirstPrecise}s`
  );
  // A: −1 by the 5-minute timer — counted from its first fix outside, and it never gets 150 m out
  const aOut = of('A', 'check_out');
  let aFirstOutT = -1;
  for (let t = aLeaveT; t <= END_S; t++) {
    if (aBackground(t) && t % BG_STEP_S !== 0) continue;
    if (pastZone({ x: 0, y: (pathA(t).lat - LIB.lat) * M_LAT }) > 0) {
      aFirstOutT = t;
      break;
    }
  }
  check('A: waits short of the 150 m rule (precondition)', pastZone(aWait) > 0 && pastZone(aWait) < 150, `${pastZone(aWait).toFixed(1)} m`);
  check(
    'A: −1 once, 5 min after its first fix outside',
    aOut.length === 1 && aOut[0].t >= aFirstOutT + EXIT_S && aOut[0].t <= aFirstOutT + EXIT_S + BG_STEP_S,
    `check-out at ${aOut.map((a) => a.t).join(',')}s, first fix outside at ${aFirstOutT}s`
  );

  // B: precondition — the path really does cross the zone, every fix precise, for over a minute but under 2
  const bIn = insideFixes.B.filter((f) => f.precise).map((f) => f.t);
  const bSpan = bIn.length ? bIn[bIn.length - 1] - bIn[0] : 0;
  check('B: walks through for 1–2 min of precise fixes inside (precondition)', bSpan >= 60 && bSpan < DWELL_S, `${bIn.length} fixes inside over ${bSpan}s`);
  check('B: never counted', of('B', 'check_in').length === 0 && rows.every((r) => !r.inside.B));

  // C: one check-in, no check-out while it jitters on the edge
  const cOut = of('C', 'check_out');
  const cJitterOutside = insideFixes.C.length; // reported only
  check('C: +1 exactly once', of('C', 'check_in').length === 1, `${of('C', 'check_in').length} check-ins`);
  check('C: checked in before the jitter starts (precondition)', (of('C', 'check_in')[0]?.t ?? Infinity) < cJitterFrom, `check-in at ${of('C', 'check_in')[0]?.t}s, jitter from ${cJitterFrom}s`);
  check('C: no flapping on the edge (no −1 until it walks away)', cOut.length === 1 && cOut[0].t > cJitterTo, `check-outs at ${cOut.map((a) => a.t).join(',')}s; jitter ${cJitterFrom}–${cJitterTo}s`);
  const jitterFixes = rows.filter((r) => r.t >= cJitterFrom && r.t < cJitterTo).length;
  const jitterOut = (() => {
    let n = 0;
    for (let t = cJitterFrom; t < cJitterTo; t += STEP_S) if (gf.fenceAt(pathC(t).lat, pathC(t).lng, fences)?.id !== LIB.id) n++;
    return n;
  })();
  check('C: the jitter really crosses the edge (precondition: ≥ 30% of fixes land outside)', jitterOut / jitterFixes >= 0.3, `${jitterOut}/${jitterFixes} outside`);

  // D: ghost
  check('D: the stale write landed and kept visibility off (precondition)', dStaleLanded);
  check('D: never counted, not even after a stale write', rows.every((r) => !r.inside.D));
  check('D: the client sends nothing while ghosted', actions.every((a) => a.who !== 'D'));
  check('D: the friend never sees D', !friendSawD);

  // E: +1, then −1 by the far rule (≥ 150 m past the zone) — well before the 5-minute timer
  const eIn = of('E', 'check_in');
  const eOut = of('E', 'check_out');
  let eFarT = -1;
  for (let t = Math.ceil(eLeaveT / STEP_S) * STEP_S; t <= END_S; t += STEP_S) {
    if (pastZone({ x: 0, y: (pathE(t).lat - LIB.lat) * M_LAT }) >= 150) {
      eFarT = t;
      break;
    }
  }
  check('E: +1 once', eIn.length === 1);
  check(
    'E: −1 on the first fix past the exit distance, before the out-timer',
    eOut.length === 1 && eOut[0].t === eFarT && eOut[0].t - eLeaveT < EXIT_S,
    `check-out at ${eOut.map((a) => a.t).join(',')}s, left ${eLeaveT}s, ≥150 m at ${eFarT}s`
  );

  // privacy
  check('non-friend: friends_on_map returns nobody', !nonFriendSawIdentity);
  const allowed = ['place_id', 'key', 'name', 'category', 'lat', 'lng', 'live_count', 'level', 'friends_here'];
  check('non-friend: the count read carries no identities (venue columns only)', nonFriendColumns.length > 0 && nonFriendColumns.every((c) => allowed.includes(c)), nonFriendColumns.join(','));
  check('non-friend: friends_here stays 0', nonFriendFriendsHere === 0);
  check('positive control: a friend DOES see A at the Library', friendSawA);
  check('friend list never repeats a person', !friendDupes);

  if (!MUTANT) {
    console.log(`\n(C: ${jitterOut}/${jitterFixes} jitter fixes outside the zone; ${cJitterOutside} fixes inside overall)`);
  }
  await db.close();
  if (failures) {
    console.error(`\nsim-presence${MUTANT ? ` [mutant ${MUTANT}]` : ''}: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log(`\nsim-presence${MUTANT ? ` [mutant ${MUTANT}]` : ''}: all ok`);
}

/** --mutants: every broken copy must fail at least one assertion. */
function runMutants(): void {
  const self = fileURLToPath(import.meta.url);
  const names = [...Object.keys(CLIENT_MUTANTS), ...Object.keys(SQL_MUTANTS)];
  let survived = 0;
  for (const name of names) {
    const passthrough = args.filter((a) => a !== '--mutants');
    const r = spawnSync(process.execPath, ['--no-warnings', self, ...passthrough, '--csv', path.join(os.tmpdir(), `sim-presence-${name}.csv`)], {
      env: { ...process.env, SIM_MUTANT: name },
      encoding: 'utf8',
    });
    // The constant pin ('the rule: …') fails for every client mutant by construction: a mutant only
    // counts as caught when a behavioural assertion fails too.
    const caught = (r.stderr ?? '')
      .split('\n')
      .filter((l) => l.includes('FAIL'))
      .map((l) => l.replace(/^\s*FAIL\s*/, '').replace(/ — .*$/, ''))
      .filter((l) => !l.startsWith('the rule:'));
    if (r.status === 1 && caught.length > 0) console.log(`  caught   ${name.padEnd(17)} → ${caught.join(' | ')}`);
    else {
      survived++;
      console.error(`  SURVIVED ${name} (exit ${r.status}) ${(r.stderr ?? '').slice(0, 400)}`);
    }
  }
  if (survived) {
    console.error(`\nsim-presence --mutants: ${survived} mutant(s) survived`);
    process.exit(1);
  }
  console.log('\nsim-presence --mutants: every mutant caught');
}

if (args.includes('--mutants') && !MUTANT) runMutants();
else await main();
