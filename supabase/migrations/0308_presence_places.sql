-- 0308 — First-party presence: the campus place registry, venue-level presence, thresholded live
-- counts, the friends layer, and a post's place + Afterglow tag (v2 P1 · agents 04–07).
--
-- ─────────────────────────────── WHY ───────────────────────────────
--
-- The v2 Map ("Map — places" / "Map — friends", direction §6–7) needs exactly one liveness signal.
-- This is it. Every map glow, the Board's live strip and chat's live-on-campus dots read from
-- `presence`, never from a second table.
--
-- ── Venue-level precision, never GPS ──
--
-- A presence row stores a PLACE, plus that place's own registry lat/lng ("snapped"). set_presence may
-- be handed raw device coordinates by a future location-enabled build, but they are used only to pick
-- the nearest registered venue inside its radius and are then discarded — no column ever holds them.
-- Off every venue = no place, which reads as "not on the map", never as a dot on a dorm room.
--
-- ── Visibility: friends | campus | off ──
--
--   off      ghost. Nobody sees you, you are not counted. Always free, always first in the map sheet.
--   friends  accepted friends (mutual — friend_requests 'accepted' is two-sided) see your venue.
--            NOT counted in the campus aggregate.
--   campus   friends see your venue AND you are counted in the anonymous, thresholded campus count.
--
-- There is deliberately no "campus sees me individually" tier: the friend bubble is the only
-- individual-level surface (direction §7: no one-way tracking).
--
-- ── Thresholding ──
--
-- place_live_counts() returns NULL live_count (level 'quiet') under 8 people at a venue. A tiny venue
-- must never reveal that exactly one person is there. friends_here is not thresholded: it counts only
-- people the caller can already see individually.
--
-- ── Auto-expire ──
--
-- A row is live for 30 minutes after its last write. Every reader filters on that window, and a cron
-- sweep clears place_id from stale rows every 5 minutes, so presence is never a permanent dot.
-- touch_place_presence() (foreground heartbeat) extends a LIVE row only; it can never revive one.
--
-- ── "Campus" means a VERIFIED campus ──
--
-- Same rule as 0245's get_presence: profiles.university is free text, so only a verified account
-- can check in, be counted, or read counts. Unverified accounts still see the registry (places are
-- public facts), with no counts.
--
-- ── Agora meta (no restate) ──
--
-- get_agora_feed / create_agora_post were last restated in prod by 0303–0307 (feat/gym-spark), which
-- are not in every tree. Restating them here would silently revert those. So the post's place and
-- Afterglow flag are new columns written by set_agora_post_meta() right after create, and read by
-- get_agora_post_meta() which the client merges into feed items. The Afterglow time-gate (Fri–Sun
-- 20:00–04:00 in profiles.timezone) is enforced here, server-side.
--
-- ── Old builds ──
--
-- Purely additive: two tables, one enum, three nullable/defaulted columns, new functions, one cron
-- job. Installed builds never call any of it.

-- ─────────────────────────── 0 · preconditions ───────────────────────────
do $guard$
begin
  if to_regprocedure('public.is_friend_of(uuid)') is null then
    raise exception '0308 needs is_friend_of(uuid) — see 0233';
  end if;
  if to_regprocedure('public.is_blocked_either_way(uuid)') is null then
    raise exception '0308 needs is_blocked_either_way(uuid) — see schema.sql';
  end if;
  if to_regprocedure('public.can_see_agora_post(uuid, text, uuid, uuid, uuid)') is null then
    raise exception '0308 needs can_see_agora_post(uuid,text,uuid,uuid,uuid) — see 0280';
  end if;
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'presence') then
    raise exception '0308: public.presence already exists — reconcile before applying';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · the place registry ───────────────────────────
-- `campus` is the same key get_presence uses: lower(btrim(profiles.university)).
create table if not exists campus_places (
  id uuid primary key default gen_random_uuid(),
  campus text not null check (campus = lower(btrim(campus)) and campus <> ''),
  key text not null check (key ~ '^[a-z0-9_]{1,40}$'),
  name text not null check (char_length(name) between 1 and 60),
  category text not null check (category in ('study', 'gym', 'social', 'food', 'night')),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius_m integer not null default 80 check (radius_m between 15 and 500),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (campus, key)
);

alter table campus_places enable row level security;

drop policy if exists campus_places_read on campus_places;
create policy campus_places_read on campus_places
  for select to authenticated
  using (active);

revoke all on campus_places from anon;
grant select on campus_places to authenticated;

-- Pilot campus: Wilfrid Laurier University, Waterloo. Coordinates are venue centroids (approximate,
-- building-level), which is all the registry ever needs to be.
insert into campus_places (campus, key, name, category, lat, lng, radius_m, sort_order) values
  ('wilfrid laurier university', 'library',    'Library',              'study',  43.47355, -80.52790, 60, 10),
  ('wilfrid laurier university', 'lazaridis',  'Lazaridis Hall',       'study',  43.47510, -80.52920, 70, 20),
  ('wilfrid laurier university', 'bricker',    'Bricker Academic',     'study',  43.47270, -80.52760, 50, 30),
  ('wilfrid laurier university', 'science',    'Science Building',     'study',  43.47300, -80.52580, 60, 40),
  ('wilfrid laurier university', 'ac',         'Athletic Complex',     'gym',    43.47530, -80.52640, 70, 50),
  ('wilfrid laurier university', 'fnc',        'Fred Nichols Centre',  'social', 43.47415, -80.52705, 50, 60),
  ('wilfrid laurier university', 'quad',       'The Quad',             'social', 43.47320, -80.52715, 60, 70),
  ('wilfrid laurier university', 'terrace',    'The Terrace',          'food',   43.47430, -80.52745, 40, 80),
  ('wilfrid laurier university', 'turret',     'The Turret',           'night',  43.47440, -80.52680, 35, 90),
  -- University of Waterloo (the other campus with verified accounts in prod).
  ('university of waterloo',     'dc',         'Davis Centre',         'study',  43.47290, -80.54220, 70, 10),
  ('university of waterloo',     'dp',         'Dana Porter Library',  'study',  43.46975, -80.54220, 50, 20),
  ('university of waterloo',     'e7',         'E7',                   'study',  43.47300, -80.53950, 60, 30),
  ('university of waterloo',     'pac',        'PAC',                  'gym',    43.47220, -80.54630, 60, 40),
  ('university of waterloo',     'cif',        'CIF',                  'gym',    43.47520, -80.54670, 60, 50),
  ('university of waterloo',     'slc',        'Student Life Centre',  'social', 43.47180, -80.54500, 50, 60),
  ('university of waterloo',     'rev',        'REV Dining',           'food',   43.47050, -80.55300, 50, 70),
  ('university of waterloo',     'bomber',     'Bombshelter',          'night',  43.47165, -80.54525, 25, 80)
on conflict (campus, key) do nothing;

-- ─────────────────────────── 2 · presence ───────────────────────────
do $enum$
begin
  if not exists (select 1 from pg_type where typname = 'presence_visibility') then
    create type presence_visibility as enum ('friends', 'campus', 'off');
  end if;
end;
$enum$;

create table presence (
  user_id uuid primary key references profiles (id) on delete cascade,
  -- null = on no venue (left, expired, or never checked in). Ghost is visibility, not this.
  place_id uuid references campus_places (id) on delete set null,
  -- The PLACE's registry coordinates, copied at write time. Never device GPS.
  lat double precision,
  lng double precision,
  visibility presence_visibility not null default 'campus',
  updated_at timestamptz not null default now(),
  check ((place_id is null) = (lat is null) and (lat is null) = (lng is null))
);

create index if not exists presence_place_live_idx on presence (place_id, updated_at) where place_id is not null;

alter table presence enable row level security;

-- Own row always; a friend's row only while it is live, on a venue, not ghosted, and unblocked.
drop policy if exists presence_read on presence;
create policy presence_read on presence
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      place_id is not null
      and visibility <> 'off'
      and updated_at > now() - interval '30 minutes'
      and is_friend_of(user_id)
      and not is_blocked_either_way(user_id)
    )
  );
-- No insert/update/delete policies: every write goes through the RPCs below.

revoke all on presence from anon;
grant select on presence to authenticated;

-- ─────────────────────────── 3 · helpers ───────────────────────────
-- The caller's verified campus key, or null.
create or replace function my_verified_campus()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select case when p.university_email_verified and not coalesce(p.is_disabled, false)
              then lower(nullif(btrim(p.university), '')) end
    from profiles p
   where p.id = auth.uid();
$$;

revoke execute on function my_verified_campus() from public, anon;
grant execute on function my_verified_campus() to authenticated;

-- Fri–Sun 20:00 → 04:00 local. Accepts any IANA name; a bad one falls back to America/Toronto.
create or replace function is_afterglow_open(p_tz text, p_at timestamptz default now())
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_local timestamp;
  v_dow int;
  v_hour int;
begin
  begin
    v_local := p_at at time zone coalesce(nullif(btrim(p_tz), ''), 'America/Toronto');
  exception when others then
    v_local := p_at at time zone 'America/Toronto';
  end;
  v_dow := extract(isodow from v_local)::int;   -- 1 = Mon … 7 = Sun
  v_hour := extract(hour from v_local)::int;
  return (v_dow in (5, 6, 7) and v_hour >= 20)
      or (v_dow in (6, 7, 1) and v_hour < 4);
end;
$$;

revoke execute on function is_afterglow_open(text, timestamptz) from public, anon;
grant execute on function is_afterglow_open(text, timestamptz) to authenticated;

-- ─────────────────────────── 4 · writes ───────────────────────────
-- Check in at a venue (p_place_id), or snap device coords to the nearest venue (p_lat/p_lng; the
-- coords are discarded). Neither → leave the venue but keep the row (and its visibility).
-- p_visibility null keeps whatever the row already had ('campus' for a first write).
create or replace function set_presence(
  p_place_id uuid default null,
  p_visibility text default null,
  p_lat double precision default null,
  p_lng double precision default null
)
returns table (place_id uuid, visibility text, updated_at timestamptz)
language plpgsql
security definer
set search_path = public
volatile
as $$
#variable_conflict use_column
declare
  v_me uuid := auth.uid();
  v_campus text := my_verified_campus();
  v_place campus_places%rowtype;
  v_vis presence_visibility;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_visibility is not null and p_visibility not in ('friends', 'campus', 'off') then
    raise exception 'bad visibility %', p_visibility using errcode = '22023';
  end if;

  if p_place_id is not null or p_lat is not null then
    if v_campus is null then
      raise exception 'verify your campus email to check in' using errcode = '42501';
    end if;
  end if;

  if p_place_id is not null then
    select * into v_place from campus_places cp
     where cp.id = p_place_id and cp.active and cp.campus = v_campus;
    if not found then
      raise exception 'that place is not on your campus' using errcode = '22023';
    end if;
  elsif p_lat is not null and p_lng is not null then
    -- Equirectangular distance is exact enough at campus scale (< 1 km).
    select * into v_place from campus_places cp
     where cp.active and cp.campus = v_campus
       and sqrt(power((cp.lat - p_lat) * 111320.0, 2)
              + power((cp.lng - p_lng) * 111320.0 * cos(radians(p_lat)), 2)) <= cp.radius_m
     order by power(cp.lat - p_lat, 2) + power((cp.lng - p_lng) * cos(radians(p_lat)), 2)
     limit 1;
    -- not found → v_place.id stays null → off every venue.
  end if;

  select pr.visibility into v_vis from presence pr where pr.user_id = v_me;
  v_vis := coalesce(p_visibility::presence_visibility, v_vis, 'campus');

  insert into presence as pr (user_id, place_id, lat, lng, visibility, updated_at)
  values (v_me, v_place.id, v_place.lat, v_place.lng, v_vis, now())
  on conflict (user_id) do update
     set place_id = excluded.place_id,
         lat = excluded.lat,
         lng = excluded.lng,
         visibility = excluded.visibility,
         updated_at = now();

  return query select pr.place_id, pr.visibility::text, pr.updated_at from presence pr where pr.user_id = v_me;
end;
$$;

revoke execute on function set_presence(uuid, text, double precision, double precision) from public, anon;
grant execute on function set_presence(uuid, text, double precision, double precision) to authenticated;

-- The ghost toggle. Never touches place_id or the live window.
create or replace function set_presence_visibility(p_visibility text)
returns void
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_visibility not in ('friends', 'campus', 'off') then
    raise exception 'bad visibility %', p_visibility using errcode = '22023';
  end if;
  insert into presence as pr (user_id, visibility, updated_at)
  values (auth.uid(), p_visibility::presence_visibility, now())
  on conflict (user_id) do update set visibility = excluded.visibility;
end;
$$;

revoke execute on function set_presence_visibility(text) from public, anon;
grant execute on function set_presence_visibility(text) to authenticated;

-- Foreground heartbeat. Extends a row that is still live (< 30 min); never revives a stale one, so
-- an app left open in a pocket for an hour after leaving still expires on the next sweep… unless
-- it keeps foregrounding. Throttled to one write a minute.
create or replace function touch_place_presence()
returns void
language sql
security definer
set search_path = public
volatile
as $$
  update presence
     set updated_at = now()
   where user_id = auth.uid()
     and place_id is not null
     and updated_at > now() - interval '30 minutes'
     and updated_at < now() - interval '60 seconds';
$$;

revoke execute on function touch_place_presence() from public, anon;
grant execute on function touch_place_presence() to authenticated;

-- ─────────────────────────── 5 · reads ───────────────────────────
-- Every active place on the caller's campus (registry is public to them), with:
--   live_count    people counted ('campus' visibility, live, unblocked) — NULL under 8
--   level         'quiet' (<8) | 'live' (8–19) | 'busy' (20+)
--   friends_here  friends the caller can see individually at that place
-- Unverified callers get the registry with null counts and zero friends.
create or replace function place_live_counts()
returns table (
  place_id uuid, key text, name text, category text,
  lat double precision, lng double precision,
  live_count integer, level text, friends_here integer
)
language sql
security definer
set search_path = public
stable
as $$
  with me as (
    select lower(nullif(btrim(p.university), '')) as campus_any,
           my_verified_campus() as campus
      from profiles p where p.id = auth.uid()
  ),
  live as (
    select pr.user_id, pr.place_id, pr.visibility
      from presence pr
      join profiles t on t.id = pr.user_id
     where pr.place_id is not null
       and pr.visibility <> 'off'
       and pr.updated_at > now() - interval '30 minutes'
       and not coalesce(t.is_disabled, false)
       and t.university_email_verified
  ),
  agg as (
    select l.place_id,
           count(*) filter (where l.visibility = 'campus'
                              and (l.user_id = auth.uid() or not is_blocked_either_way(l.user_id)))::int as n,
           count(*) filter (where l.user_id <> auth.uid()
                              and is_friend_of(l.user_id)
                              and not is_blocked_either_way(l.user_id))::int as f
      from live l
     group by l.place_id
  )
  select cp.id, cp.key, cp.name, cp.category, cp.lat, cp.lng,
         case when me.campus is not null and coalesce(a.n, 0) >= 8 then a.n end,
         case when me.campus is null or coalesce(a.n, 0) < 8 then 'quiet'
              when a.n < 20 then 'live'
              else 'busy' end,
         case when me.campus is not null then coalesce(a.f, 0) else 0 end
    from me
    join campus_places cp on cp.active and cp.campus = coalesce(me.campus, me.campus_any)
    left join agg a on a.place_id = cp.id
   order by coalesce(a.n, 0) desc, cp.sort_order;
$$;

revoke execute on function place_live_counts() from public, anon;
grant execute on function place_live_counts() to authenticated;

-- The friends layer: friends who are live on a venue right now and not ghosted. Same gate as the
-- presence_read policy, plus the profile fields the bubble + quick card paint.
create or replace function friends_on_map()
returns table (
  user_id uuid, place_id uuid, place_name text, category text,
  lat double precision, lng double precision, updated_at timestamptz,
  display_name text, handle text, avatar_url text, program_id text, patron_key text
)
language sql
security definer
set search_path = public
stable
as $$
  select pr.user_id, pr.place_id, cp.name, cp.category, pr.lat, pr.lng, pr.updated_at,
         t.display_name, t.handle, t.avatar_url, t.program_id::text, t.patron_key::text
    from presence pr
    join campus_places cp on cp.id = pr.place_id
    join profiles t on t.id = pr.user_id
   where pr.user_id <> auth.uid()
     and pr.place_id is not null
     and pr.visibility <> 'off'
     and pr.updated_at > now() - interval '30 minutes'
     and not coalesce(t.is_disabled, false)
     and is_friend_of(pr.user_id)
     and not is_blocked_either_way(pr.user_id)
   order by pr.updated_at desc
   limit 300;
$$;

revoke execute on function friends_on_map() from public, anon;
grant execute on function friends_on_map() to authenticated;

-- ─────────────────────────── 6 · expiry sweep ───────────────────────────
create or replace function sweep_stale_presence()
returns void
language sql
security definer
set search_path = public
volatile
as $$
  update presence
     set place_id = null, lat = null, lng = null
   where place_id is not null
     and updated_at < now() - interval '30 minutes';
$$;

revoke execute on function sweep_stale_presence() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'philoi-presence-sweep';
    perform cron.schedule('philoi-presence-sweep', '*/5 * * * *', 'select public.sweep_stale_presence()');
  else
    raise warning '0308: pg_cron missing — presence relies on read-time expiry only';
  end if;
end;
$cron$;

-- ─────────────────────────── 7 · a post's place + Afterglow ───────────────────────────
alter table agora_posts add column if not exists place_id uuid references campus_places (id) on delete set null;
-- The place's name AS OF POSTING — a frozen receipt, same argument as attach_title (0128).
alter table agora_posts add column if not exists place_label text check (place_label is null or char_length(place_label) <= 60);
alter table agora_posts add column if not exists afterglow boolean not null default false;

-- Called by the composer right after create_agora_post. Own post, within 15 min of creation.
-- p_place_id null clears the tag. p_afterglow true outside the window raises (the client also
-- disables the toggle, but a patched client does not get past this).
create or replace function set_agora_post_meta(p_post_id uuid, p_place_id uuid default null, p_afterglow boolean default false)
returns void
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_me uuid := auth.uid();
  v_owner uuid;
  v_created timestamptz;
  v_tz text;
  v_label text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select ap.user_id, ap.created_at into v_owner, v_created from agora_posts ap where ap.id = p_post_id;
  if v_owner is null or v_owner <> v_me then
    raise exception 'not your post' using errcode = '42501';
  end if;
  if v_created < now() - interval '15 minutes' then
    raise exception 'too late to tag this post' using errcode = '22023';
  end if;

  if p_place_id is not null then
    select cp.name into v_label from campus_places cp
     where cp.id = p_place_id and cp.active and cp.campus = my_verified_campus();
    if v_label is null then
      raise exception 'that place is not on your campus' using errcode = '22023';
    end if;
  end if;

  if coalesce(p_afterglow, false) then
    select p.timezone into v_tz from profiles p where p.id = v_me;
    if not is_afterglow_open(v_tz) then
      raise exception 'Afterglow opens Fri–Sun, 8pm–4am' using errcode = '22023';
    end if;
  end if;

  update agora_posts
     set place_id = p_place_id,
         place_label = v_label,
         afterglow = coalesce(p_afterglow, false)
   where id = p_post_id;
end;
$$;

revoke execute on function set_agora_post_meta(uuid, uuid, boolean) from public, anon;
grant execute on function set_agora_post_meta(uuid, uuid, boolean) to authenticated;

-- Batch read for feed items. Only posts the caller can see (the 0280 per-post gate), capped at 200.
create or replace function get_agora_post_meta(p_post_ids uuid[])
returns table (post_id uuid, place_id uuid, place_label text, afterglow boolean)
language sql
security definer
set search_path = public
stable
as $$
  select ap.id, ap.place_id, ap.place_label, ap.afterglow
    from agora_posts ap
   where ap.id = any (p_post_ids[1:200])
     and (ap.place_id is not null or ap.afterglow)
     and can_see_agora_post(ap.user_id, ap.visibility, ap.forest_id, ap.campfire_id, auth.uid());
$$;

revoke execute on function get_agora_post_meta(uuid[]) from public, anon;
grant execute on function get_agora_post_meta(uuid[]) to authenticated;

comment on table presence is
  '0308 — venue-level presence (place + registry coords, never GPS). 30-min live window, swept every 5 min. Reads: RLS (own + live unghosted friends), place_live_counts (thresholded <8), friends_on_map.';

-- ─────────────────────────── 8 · postconditions ───────────────────────────
do $post$
declare
  f text;
begin
  foreach f in array array[
    'public.set_presence(uuid,text,double precision,double precision)',
    'public.set_presence_visibility(text)',
    'public.touch_place_presence()',
    'public.place_live_counts()',
    'public.friends_on_map()',
    'public.set_agora_post_meta(uuid,uuid,boolean)',
    'public.get_agora_post_meta(uuid[])',
    'public.my_verified_campus()'
  ] loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0308: anon can execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0308: authenticated cannot execute %', f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'public.sweep_stale_presence()', 'execute') then
    raise exception '0308: authenticated can execute sweep_stale_presence';
  end if;
  -- The RLS policy evaluates these as the querying role (memory: rls policy fns need a grant).
  if not has_function_privilege('authenticated', 'public.is_friend_of(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.is_blocked_either_way(uuid)', 'execute') then
    raise exception '0308: presence_read needs authenticated EXECUTE on is_friend_of + is_blocked_either_way';
  end if;
  if has_table_privilege('anon', 'public.presence', 'select') then
    raise exception '0308: anon can read presence';
  end if;
  if (select count(*) from campus_places where campus = 'wilfrid laurier university') < 9 then
    raise exception '0308: Laurier places not seeded';
  end if;
  -- Threshold sanity: the gate function is pure, so prove both sides of the window.
  if not is_afterglow_open('America/Toronto', '2026-11-27 21:00-05'::timestamptz) then   -- Fri 9pm
    raise exception '0308: afterglow should be open Fri 9pm';
  end if;
  if is_afterglow_open('America/Toronto', '2026-11-25 21:00-05'::timestamptz) then       -- Wed 9pm
    raise exception '0308: afterglow should be closed Wed 9pm';
  end if;
  if not is_afterglow_open('America/Toronto', '2026-11-30 03:00-05'::timestamptz) then   -- Mon 3am
    raise exception '0308: afterglow should be open Mon 3am (Sun night)';
  end if;
  if is_afterglow_open('America/Toronto', '2026-11-28 05:00-05'::timestamptz) then       -- Sat 5am
    raise exception '0308: afterglow should be closed Sat 5am';
  end if;
end;
$post$;
