-- 0318 · Club events: the minimal events layer CORE-1 §A and §C stand on (EVENTS_AND_CLUBS §5–§7,
--        CORE_MOCKS 11 and 14–17). Noah, 2026-12-09: "build minimal club_events" — S2 prompt 03 was
--        never built, and "what fits", one-tap join and faculty targeting all need an event to hang on.
--
-- ⚠️ NEEDS 0314 (clubs, club_admins, is_club_admin) AND 0317 (programs.faculty_key, my_faculty_key,
--    profiles.faculty_targeting_opt_out). 0314 is NOT applied in prod as of 2026-12-09, so this file is
--    blocked behind it. The guard below refuses to run without both.
--
-- MINIMAL, ON PURPOSE. Title, time, place (an on-campus campus_places row OR a free-text off-campus
-- location), blurb, faculty audience. No covers, no CTA links, no live headcount, no promoted unit, no
-- geocoding — the rest of EVENTS_AND_CLUBS §5–§7 is still S2's to build on top of this table.
--
--   club_events                  one row per event; campus copied from the club
--   club_event_rsvps             "Going": own rows only; clubs see a ROUNDED count, never who
--   club_event_calendar_links    rsvp → Google event id in the member's own "Philoi" calendar, so Undo and
--                                a time change can update/delete it. Service role only: no client grant.
--   club_event_impressions       one row per (event, viewer, view|tap), for reach. Never client-readable;
--                                only club_post_reach reads it, rounded to 5 and suppressed below 20.
--
-- WHO SEES AN EVENT (can_see_club_event): same verified campus (my_verified_campus, 0308), the club is
-- 'verified' (pending = zero reach), the event is published and not over, and — if the event targets
-- faculties — the viewer's own programs.faculty_key is in audience_faculties AND they have not opted out
-- (profiles.faculty_targeting_opt_out). A club's own admins always see their club's events.
-- Faculty level only. There is no program-level targeting anywhere in this file.
--
-- CALENDAR DATA NEVER COMES HERE. "What fits" is computed per request in the events_fit_for_me edge
-- function and returned only to the caller; nothing about anyone's calendar is written to any table in
-- this migration. club_event_calendar_links stores only the id of an event PHILOI created in the
-- member's own Philoi calendar.

do $guard$
begin
  if to_regclass('public.clubs') is null or to_regprocedure('public.is_club_admin(uuid)') is null then
    raise exception '0318 needs 0314 (clubs, club_admins, is_club_admin) — apply 0314 first';
  end if;
  if to_regprocedure('public.my_faculty_key()') is null then
    raise exception '0318 needs 0317 (programs.faculty_key, my_faculty_key)';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · tables ───────────────────────────
create table if not exists club_events (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references clubs (id) on delete cascade,
  campus text not null,
  title text not null check (char_length(btrim(title)) between 1 and 90),
  blurb text check (blurb is null or char_length(blurb) <= 600),
  starts_at timestamptz not null,
  -- Null = no stated end; "what fits" assumes two hours.
  ends_at timestamptz check (ends_at is null or ends_at > starts_at),
  place_id uuid references campus_places (id) on delete set null,
  -- Off campus (or a room the registry doesn't have, "Bricker 201").
  location_text text check (location_text is null or char_length(btrim(location_text)) between 1 and 120),
  -- Null = everyone on campus. Otherwise a non-empty subset of the faculty keys (0317's check list).
  audience_faculties text[] check (
    audience_faculties is null or (
      cardinality(audience_faculties) between 1 and 8
      and audience_faculties <@ array['business-econ', 'science', 'arts', 'music', 'human-social-sci',
                                      'social-work', 'education', 'liberal-arts']::text[]
    )
  ),
  status text not null default 'published' check (status in ('published', 'cancelled')),
  created_by uuid references profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists club_events_campus_time_idx on club_events (campus, starts_at) where status = 'published';
create index if not exists club_events_club_idx on club_events (club_id, starts_at desc);

create table if not exists club_event_rsvps (
  event_id uuid not null references club_events (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

create index if not exists club_event_rsvps_user_idx on club_event_rsvps (user_id);

create table if not exists club_event_calendar_links (
  event_id uuid not null,
  user_id uuid not null,
  google_event_id text not null check (char_length(google_event_id) between 1 and 1024),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id),
  -- The link dies with the RSVP (Undo, or the account going), so a stale id can never be replayed.
  foreign key (event_id, user_id) references club_event_rsvps (event_id, user_id) on delete cascade
);

create table if not exists club_event_impressions (
  event_id uuid not null references club_events (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  kind text not null check (kind in ('view', 'tap')),
  first_at timestamptz not null default now(),
  primary key (event_id, user_id, kind)
);

alter table club_events enable row level security;
alter table club_event_rsvps enable row level security;
alter table club_event_calendar_links enable row level security;
alter table club_event_impressions enable row level security;

revoke all on club_events, club_event_rsvps, club_event_calendar_links, club_event_impressions from public, anon;
revoke all on club_event_calendar_links, club_event_impressions from authenticated;
revoke all on club_events, club_event_rsvps from authenticated;
grant select on club_events to authenticated;
grant select on club_event_rsvps to authenticated;

-- ─────────────────────────── 2 · visibility ───────────────────────────
create or replace function can_see_club_event(p_event_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
      from club_events e
      join clubs c on c.id = e.club_id
     where e.id = p_event_id
       and (
         is_club_admin(e.club_id)
         or (
           e.status = 'published'
           and c.status = 'verified'
           and e.campus = my_verified_campus()
           and coalesce(e.ends_at, e.starts_at + interval '2 hours') > now()
           and (
             e.audience_faculties is null
             or (
               my_faculty_key() = any (e.audience_faculties)
               and not coalesce((select p.faculty_targeting_opt_out from profiles p where p.id = auth.uid()), false)
             )
           )
         )
       )
  );
$$;

revoke execute on function can_see_club_event(uuid) from public, anon;
-- Used by the RLS policy below, which runs as the querying role.
grant execute on function can_see_club_event(uuid) to authenticated;

drop policy if exists club_events_read on club_events;
create policy club_events_read on club_events for select to authenticated using (can_see_club_event(id));

-- Own RSVPs only. Counts come from the RPCs, never from reading other people's rows.
drop policy if exists club_event_rsvps_own on club_event_rsvps;
create policy club_event_rsvps_own on club_event_rsvps for select to authenticated using (user_id = auth.uid());

-- ─────────────────────────── 3 · club side ───────────────────────────
create or replace function club_clean_faculties(p_faculties text[])
returns text[]
language plpgsql
immutable
set search_path = public
as $$
declare
  v text[];
begin
  if p_faculties is null or cardinality(p_faculties) = 0 then return null; end if;
  select array_agg(distinct f order by f) into v from unnest(p_faculties) f where f is not null;
  if v is null then return null; end if;
  if not v <@ array['business-econ', 'science', 'arts', 'music', 'human-social-sci',
                    'social-work', 'education', 'liberal-arts']::text[] then
    raise exception 'unknown faculty' using errcode = '22023';
  end if;
  -- Every faculty ticked is the same as "Everyone".
  if cardinality(v) = 8 then return null; end if;
  return v;
end;
$$;

revoke execute on function club_clean_faculties(text[]) from public, anon, authenticated;

/**
 * Create (p_event_id null) or edit an event. Club admins only. When an edit moves the time of a
 * published event, everyone Going gets one push ("club_event_moved"); the client's own calendar
 * hand-off decides what "update my calendar" means for each of them (auto-update when connected,
 * re-open the hand-off otherwise).
 */
create or replace function club_event_upsert(
  p_club_id uuid,
  p_title text,
  p_starts_at timestamptz,
  p_ends_at timestamptz default null,
  p_blurb text default null,
  p_place_id uuid default null,
  p_location_text text default null,
  p_audience_faculties text[] default null,
  p_event_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_campus text;
  v_id uuid;
  v_old record;
  v_going uuid[];
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not is_club_admin(p_club_id) then raise exception 'not a club admin' using errcode = '42501'; end if;

  select c.campus into v_campus from clubs c where c.id = p_club_id and c.status <> 'revoked';
  if v_campus is null then raise exception 'club not found' using errcode = '22023'; end if;
  if p_starts_at < now() - interval '1 hour' then raise exception 'event is in the past' using errcode = '22023'; end if;
  if p_place_id is not null and not exists (
    select 1 from campus_places cp where cp.id = p_place_id and cp.campus = v_campus and cp.active
  ) then
    raise exception 'place is not on this campus' using errcode = '22023';
  end if;

  if p_event_id is null then
    insert into club_events (club_id, campus, title, blurb, starts_at, ends_at, place_id, location_text,
                             audience_faculties, created_by)
    values (p_club_id, v_campus, btrim(p_title), nullif(btrim(p_blurb), ''), p_starts_at, p_ends_at, p_place_id,
            nullif(btrim(p_location_text), ''), club_clean_faculties(p_audience_faculties), auth.uid())
    returning id into v_id;
    return v_id;
  end if;

  select e.* into v_old from club_events e where e.id = p_event_id and e.club_id = p_club_id for update;
  if not found then raise exception 'event not found' using errcode = '22023'; end if;

  update club_events
     set title = btrim(p_title),
         blurb = nullif(btrim(p_blurb), ''),
         starts_at = p_starts_at,
         ends_at = p_ends_at,
         place_id = p_place_id,
         location_text = nullif(btrim(p_location_text), ''),
         audience_faculties = club_clean_faculties(p_audience_faculties),
         updated_at = now()
   where id = p_event_id;

  if v_old.status = 'published'
     and (v_old.starts_at is distinct from p_starts_at or v_old.ends_at is distinct from p_ends_at) then
    select coalesce(array_agg(r.user_id), '{}') into v_going from club_event_rsvps r where r.event_id = p_event_id;
    perform notify_event(
      v_going,
      'club_event_moved',
      btrim(p_title) || ' moved',
      'New time: ' || to_char(p_starts_at at time zone 'America/Toronto', 'Dy Mon FMDD, FMHH12:MIam')
        || '. Tap to update your calendar.',
      null,
      p_event_id,
      '/event/[id]',
      jsonb_build_object('id', p_event_id),
      null,
      null,
      jsonb_build_object('event_id', p_event_id, 'moved', true)
    );
  end if;
  return p_event_id;
end;
$$;

revoke execute on function club_event_upsert(uuid, text, timestamptz, timestamptz, text, uuid, text, text[], uuid) from public, anon;
grant execute on function club_event_upsert(uuid, text, timestamptz, timestamptz, text, uuid, text, text[], uuid) to authenticated;

create or replace function club_event_cancel(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_club uuid;
begin
  select e.club_id into v_club from club_events e where e.id = p_event_id;
  if v_club is null or not is_club_admin(v_club) then raise exception 'not a club admin' using errcode = '42501'; end if;
  update club_events set status = 'cancelled', updated_at = now() where id = p_event_id;
end;
$$;

revoke execute on function club_event_cancel(uuid) from public, anon;
grant execute on function club_event_cancel(uuid) to authenticated;

-- Rounding the club-facing numbers: to the nearest 5, null below 20 (VENUE_INSIGHTS §2c).
create or replace function club_round_reach(p_n bigint)
returns integer
language sql
immutable
set search_path = public
as $$
  select case when p_n is null or p_n < 20 then null else (round(p_n / 5.0) * 5)::int end;
$$;

revoke execute on function club_round_reach(bigint) from public, anon, authenticated;

/**
 * "About 1,200 students" (mock 14): verified students on the club's campus whose faculty is ticked and
 * who have not opted out. Rounded to the nearest 50; null below 20. Club admins only.
 */
create or replace function club_audience_estimate(p_club_id uuid, p_faculties text[] default null)
returns integer
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_campus text;
  v_f text[] := club_clean_faculties(p_faculties);
  v_n bigint;
begin
  if not is_club_admin(p_club_id) then raise exception 'not a club admin' using errcode = '42501'; end if;
  select c.campus into v_campus from clubs c where c.id = p_club_id;
  select count(*) into v_n
    from profiles p
    left join programs pr on pr.id = p.program_id
   where p.university_email_verified
     and not coalesce(p.is_disabled, false)
     and lower(btrim(p.university)) = v_campus
     and (v_f is null or (pr.faculty_key = any (v_f) and not p.faculty_targeting_opt_out));
  if v_n < 20 then return null; end if;
  return (round(v_n / 50.0) * 50)::int;
end;
$$;

revoke execute on function club_audience_estimate(uuid, text[]) from public, anon;
grant execute on function club_audience_estimate(uuid, text[]) to authenticated;

/**
 * Reach for one event (mock 14 "After it runs"): views / taps / going, each rounded to the nearest 5
 * and null below 20. Callable only by that club's admins. Never who — there is no list anywhere.
 */
create or replace function club_post_reach(p_post_id uuid)
returns table (views integer, taps integer, going integer)
language plpgsql
security definer
set search_path = public
stable
as $$
#variable_conflict use_column
declare
  v_club uuid;
begin
  select e.club_id into v_club from club_events e where e.id = p_post_id;
  if v_club is null or not is_club_admin(v_club) then raise exception 'not a club admin' using errcode = '42501'; end if;
  return query
    select club_round_reach((select count(*) from club_event_impressions i where i.event_id = p_post_id and i.kind = 'view')),
           club_round_reach((select count(*) from club_event_impressions i where i.event_id = p_post_id and i.kind = 'tap')),
           club_round_reach((select count(*) from club_event_rsvps r where r.event_id = p_post_id));
end;
$$;

revoke execute on function club_post_reach(uuid) from public, anon;
grant execute on function club_post_reach(uuid) to authenticated;

-- ─────────────────────────── 4 · student side ───────────────────────────
/**
 * The week's events the caller can see (Events "This week", mock 15; the feed card, mock 11).
 * shown_for_faculty is set only when the event is faculty-targeted, and is the CALLER's own faculty —
 * the "Shown to you because you're in Science" line. going_count is the exact count (students see
 * "48 going"); friends_going counts accepted, unblocked friends.
 */
create or replace function club_events_upcoming(p_from timestamptz default now(), p_to timestamptz default now() + interval '7 days')
returns table (
  id uuid, club_id uuid, club_name text, club_logo_url text, club_verified boolean,
  title text, blurb text, starts_at timestamptz, ends_at timestamptz,
  place_id uuid, place_name text, location_text text,
  going_count integer, friends_going integer, i_am_going boolean, shown_for_faculty text
)
language sql
security definer
set search_path = public
stable
as $$
  select e.id, c.id, c.name, c.logo_url, c.status = 'verified',
         e.title, e.blurb, e.starts_at, e.ends_at,
         e.place_id, cp.name, e.location_text,
         (select count(*)::int from club_event_rsvps r where r.event_id = e.id),
         (select count(*)::int from club_event_rsvps r
           where r.event_id = e.id and r.user_id <> auth.uid()
             and is_friend_of(r.user_id) and not is_blocked_either_way(r.user_id)),
         exists (select 1 from club_event_rsvps r where r.event_id = e.id and r.user_id = auth.uid()),
         case when e.audience_faculties is not null then my_faculty_key() end
    from club_events e
    join clubs c on c.id = e.club_id
    left join campus_places cp on cp.id = e.place_id
   where coalesce(e.ends_at, e.starts_at + interval '2 hours') > greatest(p_from, now())
     and e.starts_at < least(p_to, p_from + interval '31 days')
     and can_see_club_event(e.id)
   order by e.starts_at
   limit 200;
$$;

revoke execute on function club_events_upcoming(timestamptz, timestamptz) from public, anon;
grant execute on function club_events_upcoming(timestamptz, timestamptz) to authenticated;

/** "Going" on / off. Returns the new going count. Removing an RSVP also drops its calendar link row
 * (FK cascade); the edge function deletes the Google event BEFORE calling this with false. */
create or replace function club_event_set_going(p_event_id uuid, p_going boolean)
returns integer
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_going then
    if not can_see_club_event(p_event_id)
       or not exists (select 1 from club_events e where e.id = p_event_id and e.status = 'published') then
      raise exception 'event not available' using errcode = '22023';
    end if;
    insert into club_event_rsvps (event_id, user_id) values (p_event_id, auth.uid()) on conflict do nothing;
  else
    delete from club_event_rsvps where event_id = p_event_id and user_id = auth.uid();
  end if;
  return (select count(*)::int from club_event_rsvps r where r.event_id = p_event_id);
end;
$$;

revoke execute on function club_event_set_going(uuid, boolean) from public, anon;
grant execute on function club_event_set_going(uuid, boolean) to authenticated;

/** A view (the card was on screen) or a tap (opened the detail). First one counts; repeats are free. */
create or replace function club_event_seen(p_event_id uuid, p_kind text default 'view')
returns void
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null or p_kind not in ('view', 'tap') then return; end if;
  if not can_see_club_event(p_event_id) then return; end if;
  -- An admin previewing their own event is not reach.
  if exists (select 1 from club_events e where e.id = p_event_id and is_club_admin(e.club_id)) then return; end if;
  insert into club_event_impressions (event_id, user_id, kind) values (p_event_id, auth.uid(), p_kind)
  on conflict do nothing;
end;
$$;

revoke execute on function club_event_seen(uuid, text) from public, anon;
grant execute on function club_event_seen(uuid, text) to authenticated;

-- ─────────────────────────── assertions ───────────────────────────
do $assert$
declare
  r record;
begin
  -- Calendar links + impressions: no client can read or write them.
  for r in select unnest(array['club_event_calendar_links', 'club_event_impressions']) as t loop
    if has_table_privilege('authenticated', 'public.' || r.t, 'select')
       or has_table_privilege('authenticated', 'public.' || r.t, 'insert')
       or has_table_privilege('anon', 'public.' || r.t, 'select') then
      raise exception '0318: % is client-accessible', r.t;
    end if;
  end loop;
  -- Clients only ever SELECT events / their own RSVPs; every write goes through an RPC.
  if has_table_privilege('authenticated', 'public.club_events', 'insert')
     or has_table_privilege('authenticated', 'public.club_events', 'update')
     or has_table_privilege('authenticated', 'public.club_event_rsvps', 'insert')
     or has_table_privilege('anon', 'public.club_events', 'select') then
    raise exception '0318: direct writes / anon reads must be impossible';
  end if;
  if (select qual from pg_policies where tablename = 'club_event_rsvps' and policyname = 'club_event_rsvps_own')
     <> '(user_id = auth.uid())' then
    raise exception '0318: club_event_rsvps must be own-rows only';
  end if;

  for r in select * from (values
      ('public.can_see_club_event(uuid)', true),
      ('public.club_event_upsert(uuid,text,timestamptz,timestamptz,text,uuid,text,text[],uuid)', true),
      ('public.club_event_cancel(uuid)', true),
      ('public.club_audience_estimate(uuid,text[])', true),
      ('public.club_post_reach(uuid)', true),
      ('public.club_events_upcoming(timestamptz,timestamptz)', true),
      ('public.club_event_set_going(uuid,boolean)', true),
      ('public.club_event_seen(uuid,text)', true),
      ('public.club_clean_faculties(text[])', false),
      ('public.club_round_reach(bigint)', false)
    ) as t(fn, authed)
  loop
    if has_function_privilege('anon', r.fn, 'execute') then
      raise exception '0318: % is anon-callable', r.fn;
    end if;
    if has_function_privilege('authenticated', r.fn, 'execute') <> r.authed then
      raise exception '0318: % authenticated execute should be %', r.fn, r.authed;
    end if;
  end loop;

  -- Rounding: below 20 is null, then nearest 5.
  if club_round_reach(19) is not null or club_round_reach(20) <> 20 or club_round_reach(22) <> 20
     or club_round_reach(23) <> 25 or club_round_reach(912) <> 910 then
    raise exception '0318: club_round_reach drifted';
  end if;
  if club_clean_faculties(array['science', 'arts', 'science']) <> array['arts', 'science']
     or club_clean_faculties(array[]::text[]) is not null
     or club_clean_faculties(array['business-econ', 'science', 'arts', 'music', 'human-social-sci',
                                   'social-work', 'education', 'liberal-arts']) is not null then
    raise exception '0318: club_clean_faculties drifted';
  end if;

  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in
        ('can_see_club_event', 'club_event_upsert', 'club_event_cancel', 'club_audience_estimate',
         'club_post_reach', 'club_events_upcoming', 'club_event_set_going', 'club_event_seen')) <> 8 then
    raise exception '0318: unexpected overloads';
  end if;
end;
$assert$;
