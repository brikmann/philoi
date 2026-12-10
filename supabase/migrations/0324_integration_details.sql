-- 0324 — Integration detail screens + how each one shows up (CORE-1 §E, CORE_MOCKS 27–33)
--
-- Every integration is FREE. Nothing here reads or writes Philoi+ state, and nothing may.
--
-- NOT HERE (owned by §F / 0323): profiles.show_now_playing, profiles.show_online and the server path
-- that reads a FRIEND's Spotify now-playing. The app writes show_now_playing with a plain profile
-- update once 0323 lands; this file never creates or reads it.
--
-- ─────────────────────────────── WHAT THIS ADDS ───────────────────────────────
-- 1. profiles.show_steps (default false) + health_week_steps (one row per user, own-rows RLS, no
--    client writes). Steps live on the phone (HealthKit / Health Connect); a weekly total reaches the
--    server ONLY while show_steps is on, and turning it off deletes it (set_my_show_steps).
-- 2. strava_sync_events — what happened to each Strava activity (lock_in / too_short / duplicate /
--    not_counted / error). Written by the service role from _shared/strava-activity.ts; own-rows read.
--    Strava API Agreement: owner-only. Pruned to the newest 50 per user; deleted on disconnect.
-- 3. lock_in_music — the song playing when a lock-in STARTED (the music chip, mock 28). A side table,
--    not lock_in_sessions columns, ON PURPOSE: lock_in_sessions is readable by circle-mates and
--    friends ("lock_in_sessions: read if circle-mate or friend"), and what someone listens to is shown
--    only to them unless they turn on §F's switch. Own-rows read; the client writes through
--    set_lock_in_music. Spotify Developer Terms IV.3.1 (no indefinite storage of Spotify Content) and
--    Developer Policy I.1.2 (delete within 5 days of disconnect): rows older than 30 days are purged
--    on the next write, and every row goes when the Spotify connection is deleted.
-- 4. import_health_workouts — Apple Health / Health Connect workouts become lock-ins ("Turn workouts
--    into lock-ins", mock 32), with the ±10-minute Strava dedup the Strava sync log's "Duplicate"
--    relies on (the other half lives in _shared/strava-activity.ts).
-- 5. notify_group_of_check_in — a Health import never pushes "X locked in" (it is a past workout,
--    not a live session). Spliced from the LIVE body (md5 guard below).
-- 6. get_profile_week(p_user_id) — the profile's "This week" + "Going" blocks (mock 33). Self, or an
--    accepted, unblocked friend; anyone else gets ZERO rows. Friends never see Strava-sourced time or
--    workouts (§B / 0319 pattern (a)); steps only with show_steps on.
--
-- Every new function: SECURITY DEFINER, set search_path = public, revoke from public, anon; grant to
-- authenticated. Assertions at the end.

-- ─────────────────────────────── 0. Splice guard ───────────────────────────────
do $guard$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5 from pg_proc p where p.oid = to_regprocedure('public.notify_group_of_check_in()');
  if v_md5 is distinct from 'eb343dc8147175e06a6fd2fe048d4d3b' then
    raise exception '0324: notify_group_of_check_in() changed since 2026-12-10 (md5 %); re-splice from live', v_md5;
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'profiles' and column_name = 'show_steps') then
    raise exception '0324: profiles.show_steps already exists — check what claimed it';
  end if;
end;
$guard$;

-- ─────────────────────────────── 1. Steps on profile ───────────────────────────────
alter table profiles add column show_steps boolean not null default false;

create table health_week_steps (
  user_id uuid primary key references profiles (id) on delete cascade,
  -- The owner's local Monday. The read side only shows it while it is still this week.
  week_start date not null,
  steps integer not null check (steps between 0 and 1000000),
  updated_at timestamptz not null default now()
);

alter table health_week_steps enable row level security;
revoke all on health_week_steps from public, anon, authenticated;
grant select on health_week_steps to authenticated;
create policy health_week_steps_own on health_week_steps for select to authenticated using (user_id = auth.uid());

/** "Show weekly steps on my profile" (mock 32). Off deletes the stored total, so nothing lingers. */
create function set_my_show_steps(p_on boolean)
returns boolean
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  update profiles set show_steps = coalesce(p_on, false) where id = auth.uid();
  if not coalesce(p_on, false) then
    delete from health_week_steps where user_id = auth.uid();
  end if;
  return coalesce(p_on, false);
end;
$$;

revoke execute on function set_my_show_steps(boolean) from public, anon;
grant execute on function set_my_show_steps(boolean) to authenticated;

/** The phone's weekly step total. A no-op (false) while show_steps is off: nothing is stored then. */
create function set_my_week_steps(p_week_start date, p_steps integer)
returns boolean
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not coalesce((select p.show_steps from profiles p where p.id = auth.uid()), false) then
    return false;
  end if;
  if p_week_start is null or p_steps is null or p_steps < 0 or p_steps > 1000000
     or p_week_start < current_date - 8 or p_week_start > current_date + 1 then
    raise exception 'bad steps' using errcode = '22023';
  end if;
  insert into health_week_steps (user_id, week_start, steps, updated_at)
  values (auth.uid(), p_week_start, p_steps, now())
  on conflict (user_id) do update set week_start = excluded.week_start, steps = excluded.steps, updated_at = now();
  return true;
end;
$$;

revoke execute on function set_my_week_steps(date, integer) from public, anon;
grant execute on function set_my_week_steps(date, integer) to authenticated;

-- ─────────────────────────────── 2. Strava sync log ───────────────────────────────
create table strava_sync_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  external_id text not null check (char_length(external_id) between 1 and 40),
  outcome text not null check (outcome in ('lock_in', 'too_short', 'duplicate', 'not_counted', 'error')),
  name text check (name is null or char_length(name) <= 200),
  sport_type text check (sport_type is null or char_length(sport_type) <= 40),
  started_at timestamptz,
  moving_seconds integer,
  distance_m numeric,
  check_in_id uuid references check_ins (id) on delete set null,
  -- For 'duplicate': which source already had it ('healthkit' / 'health_connect').
  duplicate_of text check (duplicate_of is null or duplicate_of in ('healthkit', 'health_connect')),
  at timestamptz not null default now(),
  unique (user_id, external_id)
);

create index strava_sync_events_user_idx on strava_sync_events (user_id, started_at desc nulls last);

alter table strava_sync_events enable row level security;
revoke all on strava_sync_events from public, anon, authenticated;
grant select on strava_sync_events to authenticated;
grant all on strava_sync_events to service_role;
create policy strava_sync_events_own on strava_sync_events for select to authenticated using (user_id = auth.uid());

create function strava_sync_events_prune()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from strava_sync_events s
   where s.user_id = new.user_id
     and s.id not in (
       select k.id from strava_sync_events k
        where k.user_id = new.user_id
        order by coalesce(k.started_at, k.at) desc
        limit 50);
  return null;
end;
$$;

revoke execute on function strava_sync_events_prune() from public, anon, authenticated;

create trigger strava_sync_events_prune_trg
  after insert on strava_sync_events
  for each row execute function strava_sync_events_prune();

create function strava_connection_gone_clear_log()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from strava_sync_events where user_id = old.user_id;
  return old;
end;
$$;

revoke execute on function strava_connection_gone_clear_log() from public, anon, authenticated;

create trigger strava_connection_gone_clear_log_trg
  after delete on strava_connections
  for each row execute function strava_connection_gone_clear_log();

-- ─────────────────────────────── 3. Lock-in music chip ───────────────────────────────
create table lock_in_music (
  session_id uuid primary key references lock_in_sessions (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  artist text check (artist is null or char_length(artist) <= 200),
  url text not null check (url ~ '^https://open\.spotify\.com/track/[A-Za-z0-9]{1,64}$'),
  captured_at timestamptz not null default now()
);

create index lock_in_music_user_idx on lock_in_music (user_id, captured_at);

alter table lock_in_music enable row level security;
revoke all on lock_in_music from public, anon, authenticated;
grant select on lock_in_music to authenticated;
create policy lock_in_music_own on lock_in_music for select to authenticated using (user_id = auth.uid());

/** Records the song playing when the caller's ACTIVE session started. First write wins (it is the
 * song you started to, not the latest one). Returns false when there is nothing to record against. */
create function set_lock_in_music(p_session_id uuid, p_title text, p_artist text, p_url text)
returns boolean
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not exists (select 1 from lock_in_sessions s
                  where s.id = p_session_id and s.user_id = auth.uid() and s.status = 'active') then
    return false;
  end if;
  if p_title is null or btrim(p_title) = '' or p_url is null
     or p_url !~ '^https://open\.spotify\.com/track/[A-Za-z0-9]{1,64}$' then
    raise exception 'bad track' using errcode = '22023';
  end if;
  -- Retention (Spotify Developer Terms IV.3.1): the chip is for the session and its Done card.
  delete from lock_in_music where user_id = auth.uid() and captured_at < now() - interval '30 days';
  insert into lock_in_music (session_id, user_id, title, artist, url)
  values (p_session_id, auth.uid(), left(btrim(p_title), 200), left(nullif(btrim(coalesce(p_artist, '')), ''), 200), p_url)
  on conflict (session_id) do nothing;
  return true;
end;
$$;

revoke execute on function set_lock_in_music(uuid, text, text, text) from public, anon;
grant execute on function set_lock_in_music(uuid, text, text, text) to authenticated;

/** The chip for a finished lock-in's Done card, looked up by its check-in. Owner only. */
create function get_lockin_music(p_check_in_id uuid)
returns table (title text, artist text, url text)
language sql
security definer
set search_path = public
stable
as $$
  select m.title, m.artist, m.url
    from lock_in_sessions s
    join lock_in_music m on m.session_id = s.id
   where s.ended_check_in_id = p_check_in_id
     and s.user_id = auth.uid()
     and m.user_id = auth.uid()
   limit 1;
$$;

revoke execute on function get_lockin_music(uuid) from public, anon;
grant execute on function get_lockin_music(uuid) to authenticated;

create function spotify_connection_gone_clear_music()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from lock_in_music where user_id = old.user_id;
  return old;
end;
$$;

revoke execute on function spotify_connection_gone_clear_music() from public, anon, authenticated;

create trigger spotify_connection_gone_clear_music_trg
  after delete on spotify_connections
  for each row execute function spotify_connection_gone_clear_music();

-- ─────────────────────────────── 4. Health workouts → lock-ins ───────────────────────────────
/**
 * p_workouts: [{ "id": text, "kind": "cardio"|"strength", "started_at": iso, "duration_seconds": int,
 *                "distance_m": number|null, "title": text|null }, …] — at most 50.
 * Per workout, one row back: outcome 'lock_in' (new or already imported), 'duplicate' (a Strava
 * lock-in started within ±10 minutes), 'too_short' (< 10 min, the Strava floor), 'skipped' (out of
 * range, or the daily cap). The same floor and ceiling as a Strava import; created_at is the workout's
 * own start, like Strava's.
 */
create function import_health_workouts(p_source text, p_workouts jsonb)
returns table (external_id text, outcome text, check_in_id uuid)
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_me uuid := auth.uid();
  w jsonb;
  v_ext text;
  v_kind text;
  v_start timestamptz;
  v_secs integer;
  v_dist numeric;
  v_title text;
  v_id uuid;
begin
  if v_me is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_source not in ('healthkit', 'health_connect') then
    raise exception 'bad source' using errcode = '22023';
  end if;
  if jsonb_typeof(p_workouts) is distinct from 'array' or jsonb_array_length(p_workouts) > 50 then
    raise exception 'bad workouts' using errcode = '22023';
  end if;

  for w in select * from jsonb_array_elements(p_workouts) loop
    v_ext := left(nullif(btrim(w ->> 'id'), ''), 200);
    v_kind := w ->> 'kind';
    v_secs := nullif(w ->> 'duration_seconds', '')::numeric::integer;
    v_dist := nullif(w ->> 'distance_m', '')::numeric;
    v_title := left(nullif(btrim(coalesce(w ->> 'title', '')), ''), 90);
    begin
      v_start := (w ->> 'started_at')::timestamptz;
    exception when others then
      v_start := null;
    end;

    if v_ext is null then continue; end if;

    -- Already imported: report it as the lock-in it already is.
    select ci.id into v_id from check_ins ci
     where ci.user_id = v_me and ci.source = p_source and ci.external_id = v_ext;
    if v_id is not null then
      external_id := v_ext; outcome := 'lock_in'; check_in_id := v_id; return next;
      v_id := null;
      continue;
    end if;

    if v_kind not in ('cardio', 'strength') or v_start is null or v_secs is null
       or v_start > now() + interval '5 minutes' or v_start < now() - interval '8 days'
       or v_secs > 6 * 3600 or v_secs < 0 then
      external_id := v_ext; outcome := 'skipped'; check_in_id := null; return next;
      continue;
    end if;

    if v_secs < 600 then
      external_id := v_ext; outcome := 'too_short'; check_in_id := null; return next;
      continue;
    end if;

    -- ±10 minutes of a Strava lock-in = the same workout recorded twice. Strava got there first.
    if exists (select 1 from check_ins ci
                where ci.user_id = v_me and ci.source = 'strava' and ci.removed_at is null
                  and ci.created_at between v_start - interval '10 minutes' and v_start + interval '10 minutes') then
      external_id := v_ext; outcome := 'duplicate'; check_in_id := null; return next;
      continue;
    end if;
    -- …and the same rule across the two Health stores / a re-exported copy.
    if exists (select 1 from check_ins ci
                where ci.user_id = v_me and ci.source in ('healthkit', 'health_connect') and ci.removed_at is null
                  and ci.created_at between v_start - interval '10 minutes' and v_start + interval '10 minutes') then
      external_id := v_ext; outcome := 'duplicate'; check_in_id := null; return next;
      continue;
    end if;

    -- Daily cap: 4 imported workouts per UTC day. A real day of training fits; a forged history doesn't.
    if (select count(*) from check_ins ci
         where ci.user_id = v_me and ci.source in ('healthkit', 'health_connect')
           and ci.created_at >= date_trunc('day', v_start) and ci.created_at < date_trunc('day', v_start) + interval '1 day') >= 4 then
      external_id := v_ext; outcome := 'skipped'; check_in_id := null; return next;
      continue;
    end if;

    begin
      insert into check_ins (user_id, goal_type, goal_detail, duration_seconds, distance_m, source, external_id, status, created_at)
      values (v_me, case v_kind when 'strength' then 'gym' else 'run' end, v_title, v_secs,
              case when v_kind = 'cardio' and v_dist > 0 then v_dist end, p_source, v_ext, 'on_time', v_start)
      returning id into v_id;
    exception when unique_violation then
      select ci.id into v_id from check_ins ci
       where ci.user_id = v_me and ci.source = p_source and ci.external_id = v_ext;
    end;
    external_id := v_ext; outcome := 'lock_in'; check_in_id := v_id; return next;
    v_id := null;
  end loop;
end;
$$;

revoke execute on function import_health_workouts(text, jsonb) from public, anon;
grant execute on function import_health_workouts(text, jsonb) to authenticated;

-- ─────────────────────────────── 5. No push for a Health import ───────────────────────────────
-- notify_group_of_check_in()  (live md5 eb343dc8147175e06a6fd2fe048d4d3b; only the 0324 line added)
CREATE OR REPLACE FUNCTION public.notify_group_of_check_in()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_poster_name text;
  v_recipient_ids uuid[];
begin
  -- 0319 · Strava is owner-only: a Strava import never announces itself to anyone else.
  if new.source = 'strava' then
    return new;
  end if;
  -- 0324 · a Health import is a past workout, not a live session: no "X locked in" push.
  if new.source in ('healthkit', 'health_connect') then
    return new;
  end if;
  select display_name into v_poster_name from profiles where id = new.user_id;

  select coalesce(array_agg(distinct gm2.user_id), '{}')
  into v_recipient_ids
  from group_members gm1
  join group_members gm2 on gm1.group_id = gm2.group_id
  where gm1.user_id = new.user_id and gm2.user_id <> new.user_id;

  if array_length(v_recipient_ids, 1) > 0 then
    perform notify_push(
      v_recipient_ids,
      coalesce(v_poster_name, 'Someone') || ' locked in 🔥',
      coalesce(new.goal_detail, new.goal_label, initcap(new.goal_type)),
      jsonb_build_object('type', 'check_in', 'goal_type', new.goal_type)
    );
  end if;

  return new;
end;
$function$;

-- ─────────────────────────────── 6. Profile "This week" + "Going" ───────────────────────────────
/**
 * Self, or an accepted + unblocked friend. Anyone else: zero rows.
 *   locked_in_seconds / workouts — this week (week_start(now()), the same week as get_my_week_vs_last).
 *       The owner counts Strava; a friend never does (0319 pattern (a)).
 *   steps — only with show_steps on AND a total from this local week; null otherwise (both views).
 *   next event — the subject's next RSVP; a friend gets it only if they can see that event too.
 */
create function get_profile_week(p_user_id uuid)
returns table (
  locked_in_seconds integer,
  workouts integer,
  steps integer,
  next_event_id uuid,
  next_event_title text,
  next_event_starts_at timestamptz,
  next_event_club text,
  next_event_place text
)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_me uuid := auth.uid();
  v_self boolean;
  v_ws timestamptz := week_start(now());
  v_tz text;
  v_today date;
begin
  if v_me is null or p_user_id is null then return; end if;
  v_self := v_me = p_user_id;
  if not v_self and (not is_friend_of(p_user_id) or is_blocked_either_way(p_user_id)) then
    return;
  end if;

  select nullif(btrim(p.timezone), '') into v_tz from profiles p where p.id = p_user_id;
  if v_tz is null or not exists (select 1 from pg_timezone_names z where z.name = v_tz) then v_tz := 'UTC'; end if;
  v_today := (now() at time zone v_tz)::date;

  return query
  with wk as (
    select coalesce(sum(ci.duration_seconds), 0)::int as secs,
           (count(*) filter (where ci.category = 'fitness'))::int as wo
      from check_ins ci
     where ci.user_id = p_user_id
       and ci.removed_at is null
       and ci.duration_seconds > 0
       and ci.created_at >= v_ws
       and (v_self or ci.source <> 'strava')
  ),
  st as (
    select h.steps
      from health_week_steps h
      join profiles p on p.id = h.user_id
     where h.user_id = p_user_id
       and p.show_steps
       and h.week_start > v_today - 7
       and h.week_start <= v_today
  ),
  ev as (
    select e.id, e.title, e.starts_at, c.name as club, coalesce(cp.name, e.location_text) as place
      from club_event_rsvps r
      join club_events e on e.id = r.event_id
      join clubs c on c.id = e.club_id
      left join campus_places cp on cp.id = e.place_id
     where r.user_id = p_user_id
       and e.status = 'published'
       and coalesce(e.ends_at, e.starts_at + interval '2 hours') > now()
       and (v_self or can_see_club_event(e.id))
     order by e.starts_at
     limit 1
  )
  select wk.secs, wk.wo, (select st.steps from st),
         ev.id, ev.title, ev.starts_at, ev.club, ev.place
    from wk
    left join ev on true;
end;
$$;

revoke execute on function get_profile_week(uuid) from public, anon;
grant execute on function get_profile_week(uuid) to authenticated;

-- ─────────────────────────────── 7. Assertions ───────────────────────────────
do $assert$
declare
  f text;
begin
  -- Every new client-callable function: authenticated yes, anon/public no, security definer, pinned path.
  foreach f in array array[
    'public.set_my_show_steps(boolean)',
    'public.set_my_week_steps(date,integer)',
    'public.set_lock_in_music(uuid,text,text,text)',
    'public.get_lockin_music(uuid)',
    'public.import_health_workouts(text,jsonb)',
    'public.get_profile_week(uuid)'
  ] loop
    if has_function_privilege('anon', f, 'execute') then raise exception '0324: % is anon-callable', f; end if;
    if not has_function_privilege('authenticated', f, 'execute') then raise exception '0324: % not callable by authenticated', f; end if;
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure(f) and p.prosecdef
                     and p.proconfig @> array['search_path=public']) then
      raise exception '0324: % must be security definer with search_path=public', f;
    end if;
  end loop;
  -- Trigger functions are not client-callable at all.
  foreach f in array array[
    'public.strava_sync_events_prune()',
    'public.strava_connection_gone_clear_log()',
    'public.spotify_connection_gone_clear_music()'
  ] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then
      raise exception '0324: trigger fn % is client-callable', f;
    end if;
  end loop;

  -- Tables: read-only for the owner, never anon, never client-writable.
  foreach f in array array['public.health_week_steps', 'public.strava_sync_events', 'public.lock_in_music'] loop
    if has_table_privilege('anon', f, 'select') then raise exception '0324: % readable by anon', f; end if;
    if has_table_privilege('authenticated', f, 'insert') or has_table_privilege('authenticated', f, 'update')
       or has_table_privilege('authenticated', f, 'delete') then
      raise exception '0324: % client-writable', f;
    end if;
    if not exists (select 1 from pg_class c where c.oid = f::regclass and c.relrowsecurity) then
      raise exception '0324: % has RLS off', f;
    end if;
    if (select count(*) from pg_policies pp where pp.schemaname || '.' || pp.tablename = f) <> 1
       or not exists (select 1 from pg_policies pp where pp.schemaname || '.' || pp.tablename = f
                        and pp.cmd = 'SELECT' and pp.qual like '%auth.uid()%') then
      raise exception '0324: % must have exactly one own-row select policy', f;
    end if;
  end loop;

  -- Defaults: steps on profile is OFF.
  if (select column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'show_steps') is distinct from 'false' then
    raise exception '0324: profiles.show_steps must default to false';
  end if;
  -- No caller in a migration: the profile read must return nothing, not error.
  if exists (select 1 from get_profile_week('00000000-0000-0000-0000-000000000000'::uuid)) then
    raise exception '0324: get_profile_week returned a row with no caller';
  end if;

  -- The splice landed and kept the 0319 Strava line.
  if (select prosrc from pg_proc where oid = 'public.notify_group_of_check_in()'::regprocedure)
       !~ 'new\.source = ''strava''' or
     (select prosrc from pg_proc where oid = 'public.notify_group_of_check_in()'::regprocedure)
       !~ 'healthkit' then
    raise exception '0324: notify_group_of_check_in splice is wrong';
  end if;
end;
$assert$;
