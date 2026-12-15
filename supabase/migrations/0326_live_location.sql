-- 0326 — Live location sharing with friends (V4 map/nav · spec 21 §C).
--
-- ─────────────────────────────── WHY ───────────────────────────────
--
-- Presence (0308) is venue-level: a place, never GPS. Live location is the one deliberate exception:
-- a friend you CHOSE (or all your friends, if you chose that) sees your actual position, updated
-- about every 30 s while your app is open, until a time limit you picked runs out.
--
--   live_locations          your last position. One row per user, overwritten in place, no history.
--   location_shares         owner → viewer grants from "Share live location" in a DM.
--                           expires_at null = until the owner turns it off.
--   location_sharing_prefs  the Settings choice: off (default) | chosen | all, the time limit
--                           (15 / 60 / 480 min, null = until off), and when "all friends" ends.
--
-- ── Who can read a position ──
--
-- A viewer sees an owner's row only while ALL of these hold (can_view_live_location, used by both
-- the RLS policy and get_friend_live_locations, so there is one gate):
--   · they are friends (friend_requests 'accepted') and neither has blocked the other;
--   · the owner is not in ghost mode (presence.visibility = 'off') and not disabled;
--   · a live share owner → viewer exists, OR the owner's mode is 'all' and has not run out;
--   · the row itself has not expired.
-- Never readable by non-friends. Nothing else in the database may read these tables: the
-- postconditions fail this migration if any function or view outside this file references them,
-- so a venue-insights rollup or a data export cannot pick them up silently.
--
-- ── Ghost ──
--
-- Ghost (presence.visibility = 'off') suppresses storage AND visibility: update_my_live_location
-- stores nothing and returns false, can_view_live_location hides you, and turning ghost on deletes
-- your live_locations row immediately (trigger on presence). Shares are NOT deleted by ghost; while
-- ghosted they show nothing, and they keep counting down.
--
-- ── Expiry ──
--
-- A live_locations row lives at most 30 minutes past its last update (an app closed in a pocket stops
-- showing), and never past the end of the sharing that allowed it. Every reader filters on
-- expires_at; the 'philoi-live-location-purge' cron (every 5 min) deletes expired rows, expired or
-- no-longer-friend shares, ends a timed-out "all friends", and drops positions nobody may see.
--
-- ── Old builds ──
--
-- Purely additive: three tables, one trigger on presence, new functions, one cron job.

-- ─────────────────────────── 0 · preconditions ───────────────────────────
do $guard$
begin
  if to_regclass('public.presence') is null or to_regclass('public.profiles') is null
     or to_regclass('public.friend_requests') is null or to_regclass('public.blocked_users') is null then
    raise exception '0326 needs presence (0308), profiles, friend_requests, blocked_users';
  end if;
  if to_regprocedure('public.is_friend_of(uuid)') is null
     or to_regprocedure('public.is_blocked_either_way(uuid)') is null then
    raise exception '0326 needs is_friend_of(uuid) + is_blocked_either_way(uuid)';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · tables ───────────────────────────
create table if not exists live_locations (
  user_id uuid primary key references profiles (id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m double precision check (accuracy_m is null or accuracy_m between 0 and 100000),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists location_shares (
  owner_id uuid not null references profiles (id) on delete cascade,
  viewer_id uuid not null references profiles (id) on delete cascade,
  expires_at timestamptz,            -- null = until the owner turns it off
  created_at timestamptz not null default now(),
  primary key (owner_id, viewer_id),
  check (owner_id <> viewer_id)
);

create index if not exists location_shares_viewer_idx on location_shares (viewer_id);

create table if not exists location_sharing_prefs (
  user_id uuid primary key references profiles (id) on delete cascade,
  mode text not null default 'off' check (mode in ('off', 'chosen', 'all')),
  minutes integer check (minutes is null or minutes in (15, 60, 480)),   -- null = until I turn it off
  all_expires_at timestamptz,        -- when 'all' ends; null = until off (or mode <> 'all')
  updated_at timestamptz not null default now()
);

comment on table live_locations is
  '0326 — a user''s live GPS position, shared only with chosen friends. NEVER export, aggregate, or read outside 0326''s functions.';
comment on table location_shares is
  '0326 — owner → viewer live-location grants. NEVER export or aggregate.';
comment on table location_sharing_prefs is
  '0326 — Settings → Location sharing (off | chosen | all + time limit).';

alter table live_locations enable row level security;
alter table location_shares enable row level security;
alter table location_sharing_prefs enable row level security;

-- Reads only; every write is an RPC below. TRUNCATE is not covered by RLS, hence revoke all first.
revoke all on live_locations from public, anon, authenticated;
revoke all on location_shares from public, anon, authenticated;
revoke all on location_sharing_prefs from public, anon, authenticated;
grant select on live_locations to authenticated;
grant select on location_shares to authenticated;
grant select on location_sharing_prefs to authenticated;

-- ─────────────────────────── 2 · the one gate ───────────────────────────
-- Can the CALLER see p_owner's live location right now? Used by RLS (so it needs an authenticated
-- grant) and by get_friend_live_locations.
create or replace function can_view_live_location(p_owner uuid)
returns boolean
language sql
security definer
set search_path = public, extensions
stable
as $$
  select p_owner is not null
     and auth.uid() is not null
     and p_owner <> auth.uid()
     and is_friend_of(p_owner)
     and not is_blocked_either_way(p_owner)
     and not exists (select 1 from presence pr where pr.user_id = p_owner and pr.visibility = 'off')
     and not exists (select 1 from profiles t where t.id = p_owner and coalesce(t.is_disabled, false))
     and (
       exists (select 1 from location_shares s
                where s.owner_id = p_owner and s.viewer_id = auth.uid()
                  and (s.expires_at is null or s.expires_at > now()))
       or exists (select 1 from location_sharing_prefs lp
                   where lp.user_id = p_owner and lp.mode = 'all'
                     and (lp.all_expires_at is null or lp.all_expires_at > now()))
     );
$$;

revoke execute on function can_view_live_location(uuid) from public, anon;
grant execute on function can_view_live_location(uuid) to authenticated;

drop policy if exists live_locations_read on live_locations;
create policy live_locations_read on live_locations
  for select to authenticated
  using (user_id = auth.uid() or (expires_at > now() and can_view_live_location(user_id)));

-- The owner sees their own grants; a viewer learns of a share only through the position itself.
drop policy if exists location_shares_read on location_shares;
create policy location_shares_read on location_shares
  for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists location_sharing_prefs_read on location_sharing_prefs;
create policy location_sharing_prefs_read on location_sharing_prefs
  for select to authenticated
  using (user_id = auth.uid());

-- ─────────────────────────── 3 · state (internal) ───────────────────────────
-- p_user's effective sharing state, in the shape get/set_my_location_sharing return.
--   mode         effective: a timed-out 'all' reads as 'chosen' (live shares left) or 'off'.
--   sharing_now  someone can see me right now (false while ghosted).
--   expires_at   when the last of my sharing ends; null when sharing "until off" OR not sharing.
--   viewer_ids   live chosen shares (not the implicit all-friends audience).
create or replace function live_location_state(p_user uuid)
returns table (mode text, minutes integer, sharing_now boolean, expires_at timestamptz, viewer_ids uuid[])
language plpgsql
security definer
set search_path = public, extensions
stable
as $$
declare
  v_mode text;
  v_minutes integer;
  v_all_exp timestamptz;
  v_all_active boolean;
  v_viewers uuid[];
  v_n integer;
  v_share_forever boolean;
  v_share_max timestamptz;
  v_ghost boolean;
  v_sharing boolean;
begin
  select lp.mode, lp.minutes, lp.all_expires_at
    into v_mode, v_minutes, v_all_exp
    from location_sharing_prefs lp
   where lp.user_id = p_user;
  v_mode := coalesce(v_mode, 'off');
  v_all_active := v_mode = 'all' and (v_all_exp is null or v_all_exp > now());

  select coalesce(array_agg(s.viewer_id order by s.created_at), '{}'::uuid[]),
         count(*)::int,
         coalesce(bool_or(s.expires_at is null), false),
         max(s.expires_at)
    into v_viewers, v_n, v_share_forever, v_share_max
    from location_shares s
   where s.owner_id = p_user
     and (s.expires_at is null or s.expires_at > now());

  if v_mode = 'all' and not v_all_active then
    v_mode := case when v_n > 0 then 'chosen' else 'off' end;
  elsif v_mode = 'off' and v_n > 0 then
    v_mode := 'chosen';
  end if;

  v_ghost := exists (select 1 from presence pr where pr.user_id = p_user and pr.visibility = 'off');
  v_sharing := not v_ghost and (v_all_active or v_n > 0);

  mode := v_mode;
  minutes := v_minutes;
  sharing_now := v_sharing;
  viewer_ids := v_viewers;
  expires_at := case
    when not v_sharing then null
    when (v_all_active and v_all_exp is null) or v_share_forever then null
    else greatest(case when v_all_active then v_all_exp end, v_share_max)
  end;
  return next;
end;
$$;

revoke execute on function live_location_state(uuid) from public, anon, authenticated;

-- ─────────────────────────── 4 · settings ───────────────────────────
create or replace function get_my_location_sharing()
returns table (mode text, minutes integer, sharing_now boolean, expires_at timestamptz, viewer_ids uuid[])
language plpgsql
security definer
set search_path = public, extensions
stable
as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  return query select st.mode, st.minutes, st.sharing_now, st.expires_at, st.viewer_ids
                 from live_location_state(auth.uid()) st;
end;
$$;

revoke execute on function get_my_location_sharing() from public, anon;
grant execute on function get_my_location_sharing() to authenticated;

-- p_mode 'off' ends every share and deletes my position. 'all' starts the all-friends clock
-- (p_minutes null = until off). 'chosen' keeps existing shares; p_minutes is the default duration
-- the client offers for new ones.
create or replace function set_my_location_sharing(p_mode text, p_minutes integer default null)
returns table (mode text, minutes integer, sharing_now boolean, expires_at timestamptz, viewer_ids uuid[])
language plpgsql
security definer
set search_path = public, extensions
volatile
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('off', 'chosen', 'all') then
    raise exception 'bad mode %', p_mode using errcode = '22023';
  end if;
  if p_minutes is not null and p_minutes not in (15, 60, 480) then
    raise exception 'bad minutes %', p_minutes using errcode = '22023';
  end if;

  insert into location_sharing_prefs as lp (user_id, mode, minutes, all_expires_at, updated_at)
  values (v_me, p_mode, p_minutes,
          case when p_mode = 'all' and p_minutes is not null then now() + make_interval(mins => p_minutes) end,
          now())
  on conflict on constraint location_sharing_prefs_pkey do update
     set mode = excluded.mode,
         minutes = excluded.minutes,
         all_expires_at = excluded.all_expires_at,
         updated_at = now();

  if p_mode = 'off' then
    delete from location_shares s where s.owner_id = v_me;
  end if;

  -- Not visible to anyone any more → do not keep the position.
  if not (select st.sharing_now from live_location_state(v_me) st) then
    delete from live_locations ll where ll.user_id = v_me;
  end if;

  return query select st.mode, st.minutes, st.sharing_now, st.expires_at, st.viewer_ids
                 from live_location_state(v_me) st;
end;
$$;

revoke execute on function set_my_location_sharing(text, integer) from public, anon;
grant execute on function set_my_location_sharing(text, integer) to authenticated;

-- DM → "Live location". Friends only. Re-sharing with the same friend resets the clock.
-- Returns when it ends (null = until I turn it off). Moves Settings from 'off' to 'chosen'.
create or replace function share_live_location_with(p_viewer uuid, p_minutes integer default null)
returns timestamptz
language plpgsql
security definer
set search_path = public, extensions
volatile
as $$
declare
  v_me uuid := auth.uid();
  v_exp timestamptz;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_viewer is null or p_viewer = v_me then
    raise exception 'pick a friend to share with' using errcode = '22023';
  end if;
  if p_minutes is not null and p_minutes not in (15, 60, 480) then
    raise exception 'bad minutes %', p_minutes using errcode = '22023';
  end if;
  if not is_friend_of(p_viewer) or is_blocked_either_way(p_viewer) then
    raise exception 'you can only share your location with friends' using errcode = '42501';
  end if;

  v_exp := case when p_minutes is null then null else now() + make_interval(mins => p_minutes) end;

  insert into location_shares as s (owner_id, viewer_id, expires_at, created_at)
  values (v_me, p_viewer, v_exp, now())
  on conflict on constraint location_shares_pkey do update
     set expires_at = excluded.expires_at,
         created_at = now();

  -- 'off' (or a timed-out 'all') → 'chosen'; a live 'all' stays 'all'.
  insert into location_sharing_prefs as lp (user_id, mode, updated_at)
  values (v_me, 'chosen', now())
  on conflict on constraint location_sharing_prefs_pkey do update
     set mode = case when lp.mode = 'all' and (lp.all_expires_at is null or lp.all_expires_at > now())
                     then 'all' else 'chosen' end,
         all_expires_at = case when lp.mode = 'all' and (lp.all_expires_at is null or lp.all_expires_at > now())
                               then lp.all_expires_at end,
         updated_at = now();

  return v_exp;
end;
$$;

revoke execute on function share_live_location_with(uuid, integer) from public, anon;
grant execute on function share_live_location_with(uuid, integer) to authenticated;

-- The map's stop-sharing banner. Ends every share, 'all' → 'off', deletes my position.
create or replace function stop_live_location_sharing()
returns void
language plpgsql
security definer
set search_path = public, extensions
volatile
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from location_shares s where s.owner_id = v_me;
  update location_sharing_prefs lp
     set mode = 'off', all_expires_at = null, updated_at = now()
   where lp.user_id = v_me and lp.mode = 'all';
  delete from live_locations ll where ll.user_id = v_me;
end;
$$;

revoke execute on function stop_live_location_sharing() from public, anon;
grant execute on function stop_live_location_sharing() to authenticated;

-- ─────────────────────────── 5 · position ───────────────────────────
-- Foreground heartbeat (~30 s). false = not sharing with anyone, or ghosted: NOTHING is stored and
-- any old position is deleted. true = stored, readable by the allowed friends until expires_at.
create or replace function update_my_live_location(p_lat double precision, p_lng double precision, p_accuracy_m double precision default null)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
volatile
as $$
declare
  v_me uuid := auth.uid();
  v_sharing boolean;
  v_end timestamptz;
  v_exp timestamptz;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  -- NaN sorts above every number in Postgres, so BETWEEN rejects it too.
  if p_lat is null or p_lng is null
     or not (p_lat between -90 and 90) or not (p_lng between -180 and 180) then
    raise exception 'bad coordinates' using errcode = '22023';
  end if;
  if p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m = 'NaN'::double precision) then
    raise exception 'bad accuracy' using errcode = '22023';
  end if;

  select st.sharing_now, st.expires_at into v_sharing, v_end from live_location_state(v_me) st;

  if not v_sharing then
    delete from live_locations ll where ll.user_id = v_me;
    return false;
  end if;

  v_exp := case when v_end is null then now() + interval '30 minutes'
                else least(now() + interval '30 minutes', v_end) end;

  insert into live_locations as ll (user_id, lat, lng, accuracy_m, updated_at, expires_at)
  -- (LEAST ignores nulls, so an unknown accuracy must stay null explicitly)
  values (v_me, p_lat, p_lng, case when p_accuracy_m is not null then least(p_accuracy_m, 100000) end, now(), v_exp)
  on conflict on constraint live_locations_pkey do update
     set lat = excluded.lat,
         lng = excluded.lng,
         accuracy_m = excluded.accuracy_m,
         updated_at = excluded.updated_at,
         expires_at = excluded.expires_at;
  return true;
end;
$$;

revoke execute on function update_my_live_location(double precision, double precision, double precision) from public, anon;
grant execute on function update_my_live_location(double precision, double precision, double precision) to authenticated;

-- Friends whose live position I may see right now. expires_at = when their sharing WITH ME ends
-- (null = until they turn it off); updated_at says how fresh the point is.
create or replace function get_friend_live_locations()
returns table (
  user_id uuid, display_name text, avatar_url text,
  lat double precision, lng double precision, accuracy_m double precision,
  updated_at timestamptz, expires_at timestamptz
)
language sql
security definer
set search_path = public, extensions
stable
as $$
  select ll.user_id, t.display_name, t.avatar_url, ll.lat, ll.lng, ll.accuracy_m, ll.updated_at,
         case when (sh.ok and sh.exp is null) or (al.ok and al.exp is null) then null
              else greatest(sh.exp, al.exp) end
    from live_locations ll
    join profiles t on t.id = ll.user_id
    left join lateral (
      select true as ok, s.expires_at as exp
        from location_shares s
       where s.owner_id = ll.user_id and s.viewer_id = auth.uid()
         and (s.expires_at is null or s.expires_at > now())
    ) sh on true
    left join lateral (
      select true as ok, lp.all_expires_at as exp
        from location_sharing_prefs lp
       where lp.user_id = ll.user_id and lp.mode = 'all'
         and (lp.all_expires_at is null or lp.all_expires_at > now())
    ) al on true
   where auth.uid() is not null
     and ll.user_id <> auth.uid()
     and ll.expires_at > now()
     and can_view_live_location(ll.user_id)
   order by ll.updated_at desc
   limit 300;
$$;

revoke execute on function get_friend_live_locations() from public, anon;
grant execute on function get_friend_live_locations() to authenticated;

-- ─────────────────────────── 6 · ghost clears the position ───────────────────────────
create or replace function presence_ghost_clears_live_location()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from live_locations ll where ll.user_id = new.user_id;
  return null;
end;
$$;

revoke execute on function presence_ghost_clears_live_location() from public, anon, authenticated;

drop trigger if exists presence_ghost_clears_live_location on presence;
create trigger presence_ghost_clears_live_location
  after insert or update of visibility on presence
  for each row
  when (new.visibility = 'off')
  execute function presence_ghost_clears_live_location();

-- ─────────────────────────── 7 · purge (cron) ───────────────────────────
create or replace function purge_live_locations()
returns void
language plpgsql
security definer
set search_path = public, extensions
volatile
as $$
begin
  -- shares that ran out, or whose two people are no longer friends / are blocked
  delete from location_shares s
   where (s.expires_at is not null and s.expires_at <= now())
      or not exists (
           select 1 from friend_requests fr
            where fr.status = 'accepted'
              and ((fr.requester_id = s.owner_id and fr.recipient_id = s.viewer_id)
                or (fr.requester_id = s.viewer_id and fr.recipient_id = s.owner_id)))
      or exists (
           select 1 from blocked_users b
            where (b.blocker_id = s.owner_id and b.blocked_id = s.viewer_id)
               or (b.blocker_id = s.viewer_id and b.blocked_id = s.owner_id));

  -- a timed-out "all friends"
  update location_sharing_prefs lp
     set mode = case when exists (select 1 from location_shares s where s.owner_id = lp.user_id)
                     then 'chosen' else 'off' end,
         all_expires_at = null,
         updated_at = now()
   where lp.mode = 'all'
     and lp.all_expires_at is not null
     and lp.all_expires_at <= now();

  -- positions that expired, are ghosted, or that nobody may see any more
  delete from live_locations ll
   where ll.expires_at <= now()
      or exists (select 1 from presence pr where pr.user_id = ll.user_id and pr.visibility = 'off')
      or not (
           exists (select 1 from location_shares s
                    where s.owner_id = ll.user_id and (s.expires_at is null or s.expires_at > now()))
           or exists (select 1 from location_sharing_prefs lp
                       where lp.user_id = ll.user_id and lp.mode = 'all'
                         and (lp.all_expires_at is null or lp.all_expires_at > now())));
end;
$$;

revoke execute on function purge_live_locations() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'philoi-live-location-purge';
    perform cron.schedule('philoi-live-location-purge', '*/5 * * * *', 'select public.purge_live_locations()');
  else
    raise warning '0326: pg_cron missing — live locations rely on read-time expiry only';
  end if;
end;
$cron$;

-- ─────────────────────────── 8 · postconditions ───────────────────────────
do $post$
declare
  f text;
  v_bad text;
begin
  foreach f in array array[
    'public.can_view_live_location(uuid)',
    'public.get_my_location_sharing()',
    'public.set_my_location_sharing(text,integer)',
    'public.share_live_location_with(uuid,integer)',
    'public.stop_live_location_sharing()',
    'public.update_my_live_location(double precision,double precision,double precision)',
    'public.get_friend_live_locations()'
  ] loop
    if has_function_privilege('anon', f, 'execute') then
      raise exception '0326: anon can execute %', f;
    end if;
    if not has_function_privilege('authenticated', f, 'execute') then
      raise exception '0326: authenticated cannot execute %', f;
    end if;
  end loop;

  foreach f in array array[
    'public.live_location_state(uuid)',
    'public.purge_live_locations()',
    'public.presence_ghost_clears_live_location()'
  ] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0326: % must be internal', f;
    end if;
  end loop;

  -- one overload per name
  select string_agg(p.proname, ', ') into v_bad
    from (select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('can_view_live_location', 'live_location_state', 'get_my_location_sharing',
                               'set_my_location_sharing', 'share_live_location_with',
                               'stop_live_location_sharing', 'update_my_live_location',
                               'get_friend_live_locations', 'purge_live_locations',
                               'presence_ghost_clears_live_location')
           group by p.proname having count(*) > 1) p;
  if v_bad is not null then
    raise exception '0326: overloaded: %', v_bad;
  end if;

  -- anon reads nothing; authenticated cannot write directly
  if has_table_privilege('anon', 'public.live_locations', 'select')
     or has_table_privilege('anon', 'public.location_shares', 'select')
     or has_table_privilege('anon', 'public.location_sharing_prefs', 'select') then
    raise exception '0326: anon can read a live-location table';
  end if;
  if has_table_privilege('authenticated', 'public.live_locations', 'insert,update,delete,truncate')
     or has_table_privilege('authenticated', 'public.location_shares', 'insert,update,delete,truncate')
     or has_table_privilege('authenticated', 'public.location_sharing_prefs', 'insert,update,delete,truncate') then
    raise exception '0326: authenticated can write a live-location table directly';
  end if;

  -- Isolation: nothing outside this migration reads these tables (no exports, no insights rollups).
  select string_agg(n.nspname || '.' || p.proname, ', ') into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname not in ('pg_catalog', 'information_schema')
     and p.prosrc ~ '\m(live_locations|location_shares|location_sharing_prefs)\M'
     and not (n.nspname = 'public' and p.proname in (
       'can_view_live_location', 'live_location_state', 'get_my_location_sharing',
       'set_my_location_sharing', 'share_live_location_with', 'stop_live_location_sharing',
       'update_my_live_location', 'get_friend_live_locations', 'purge_live_locations',
       'presence_ghost_clears_live_location'));
  if v_bad is not null then
    raise exception '0326: unexpected reader of live-location tables: %', v_bad;
  end if;
  select string_agg(c.relname, ', ') into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('v', 'm') and n.nspname not in ('pg_catalog', 'information_schema')
     and pg_get_viewdef(c.oid) ~ '\m(live_locations|location_shares|location_sharing_prefs)\M';
  if v_bad is not null then
    raise exception '0326: a view reads live-location tables: %', v_bad;
  end if;
  if exists (select 1 from pg_publication_tables pt
              where pt.schemaname = 'public'
                and pt.tablename in ('live_locations', 'location_shares', 'location_sharing_prefs')) then
    raise exception '0326: live-location tables must not be in a realtime publication';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'presence_ghost_clears_live_location'
                  and tgrelid = 'public.presence'::regclass) then
    raise exception '0326: ghost trigger missing';
  end if;
end;
$post$;
