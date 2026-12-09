-- 0317 · Places "usually busy" + faculty + the privacy switches (CORE-1 §C; VENUE_INSIGHTS §2b, §2c, §4;
--        CORE_MOCKS 10–13).
--
-- Student-facing plumbing only. NOTHING HERE SELLS OR EXPORTS DATA, and there is no partner-facing
-- surface: Venue Insights stays blocked on VENUE_INSIGHTS §1.
--
--   1. place_busy_snapshots — every 15 minutes, ONE ROW PER PLACE with how many people are live there.
--      Counts only. There is no user column and there never will be: the table cannot answer
--      "who was here", only "how many". No client can read it (no policy, no grant); the two
--      security-definer readers below hand back a 0–3 level, never a count. Kept 26 weeks.
--   2. place_usual_busy(place) — today's weekday, hour by hour, as a level, averaged over the last
--      8 weeks. Returns NOTHING until the place has 8 weeks of snapshots (mock 10: hidden till then).
--   3. place_busy_now(place) — 'quieter' | 'usual' | 'busier' than usual for this hour, compared on the
--      server so the raw count never leaves it.
--   4. programs.faculty_key — Laurier only, verified against wlu.ca (mapping in the PR, Noah confirms).
--   5. profiles.faculty_targeting_opt_out (default false = faculty-targeted posts on, mock 12),
--      profiles.venue_insights_opt_in (default FALSE, stays false until a tap on "Turn on", mock 13),
--      venue_insights_opted_at, venue_insights_asked_at; set_privacy_prefs() writes them.
--
-- Club audience_faculties / reach live with club_events in 0318 (they need 0314). This file needs
-- only 0308 (campus_places, presence) and 0257 (programs) and can apply before 0314.
--
-- WHAT COUNTS AS "LIVE" for a snapshot: exactly what place_live_counts() (0308) counts as the public
-- number — fresh (30 min), visibility 'campus', a verified, enabled account. A ghosted or
-- friends-only student is not in the public count, so they are not in its history either.

do $guard$
begin
  if to_regclass('public.campus_places') is null or to_regclass('public.presence') is null then
    raise exception '0317 needs campus_places + presence (0308)';
  end if;
  if to_regclass('public.programs') is null then
    raise exception '0317 needs programs (0257)';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · snapshots ───────────────────────────
create table if not exists place_busy_snapshots (
  place_id uuid not null references campus_places (id) on delete cascade,
  taken_at timestamptz not null,
  live_count integer not null check (live_count >= 0),
  primary key (place_id, taken_at)
);

create index if not exists place_busy_snapshots_taken_idx on place_busy_snapshots (taken_at);

alter table place_busy_snapshots enable row level security;
-- Deliberately NO policy and NO grant: raw counts never reach a client.
revoke all on place_busy_snapshots from public, anon, authenticated;

create or replace function take_place_busy_snapshot()
returns integer
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_at timestamptz := date_trunc('minute', now());
  v_n integer;
begin
  insert into place_busy_snapshots (place_id, taken_at, live_count)
  select cp.id, v_at, coalesce(c.n, 0)
    from campus_places cp
    left join (
      select pr.place_id, count(*)::int as n
        from presence pr
        join profiles t on t.id = pr.user_id
       where pr.place_id is not null
         and pr.visibility = 'campus'
         and pr.updated_at > now() - interval '30 minutes'
         and t.university_email_verified
         and not coalesce(t.is_disabled, false)
       group by pr.place_id
    ) c on c.place_id = cp.id
   where cp.active
  on conflict (place_id, taken_at) do nothing;
  get diagnostics v_n = row_count;

  -- Retention: 26 weeks, swept by the same job.
  delete from place_busy_snapshots where taken_at < now() - interval '26 weeks';
  return v_n;
end;
$$;

revoke execute on function take_place_busy_snapshot() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'philoi-place-busy-snapshot';
    perform cron.schedule('philoi-place-busy-snapshot', '*/15 * * * *', 'select public.take_place_busy_snapshot()');
  else
    raise warning '0317: pg_cron missing; place_busy_snapshots will stay empty';
  end if;
end;
$cron$;

-- ─────────────────────────── 2 · usual busy (read) ───────────────────────────
-- The campus clock. campus_places has no zone of its own; the caller's profile zone stands in for the
-- campus they are on, Toronto when unset (Laurier + Waterloo are both Eastern).
create or replace function place_busy_tz()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (select nullif(btrim(p.timezone), '') from profiles p
      where p.id = auth.uid() and nullif(btrim(p.timezone), '') in (select name from pg_timezone_names)),
    'America/Toronto');
$$;

revoke execute on function place_busy_tz() from public, anon, authenticated;

-- Average live count per hour of TODAY's weekday over the last 8 weeks, for a place the caller can
-- see (their campus). Internal: the public readers turn it into levels.
create or replace function place_busy_profile(p_place_id uuid)
returns table (hour integer, avg_count numeric)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_tz text := place_busy_tz();
  v_campus text;
  v_dow integer := extract(isodow from (now() at time zone place_busy_tz()))::int;
begin
  select coalesce(my_verified_campus(), lower(nullif(btrim(p.university), '')))
    into v_campus from profiles p where p.id = auth.uid();
  if v_campus is null or not exists (
    select 1 from campus_places cp where cp.id = p_place_id and cp.active and cp.campus = v_campus
  ) then
    return;
  end if;
  -- Hidden until 8 full weeks of history exist (mock 10).
  if coalesce((select min(s.taken_at) from place_busy_snapshots s where s.place_id = p_place_id), now())
       > now() - interval '8 weeks' then
    return;
  end if;

  return query
    select extract(hour from (s.taken_at at time zone v_tz))::int,
           avg(s.live_count)::numeric
      from place_busy_snapshots s
     where s.place_id = p_place_id
       and s.taken_at >= now() - interval '8 weeks'
       and extract(isodow from (s.taken_at at time zone v_tz))::int = v_dow
     group by 1;
end;
$$;

revoke execute on function place_busy_profile(uuid) from public, anon, authenticated;

-- Level per hour: 0 quiet (under one person on average), then 1–3 in thirds of that place's own
-- busiest hour today. A level, never a count.
create or replace function place_usual_busy(p_place_id uuid)
returns table (hour integer, level integer)
language sql
security definer
set search_path = public
stable
as $$
  with prof as (select * from place_busy_profile(p_place_id)),
       peak as (select max(avg_count) as m from prof)
  select prof.hour,
         case when prof.avg_count < 1 or peak.m is null or peak.m <= 0 then 0
              else least(3, greatest(1, ceil(3 * prof.avg_count / peak.m)::int)) end
    from prof, peak
   order by prof.hour;
$$;

revoke execute on function place_usual_busy(uuid) from public, anon;
grant execute on function place_usual_busy(uuid) to authenticated;

-- "Quieter / busier than usual right now" (mock 10). The latest snapshot (≤ 20 min old) against the
-- usual average for this hour; within ±25% (or a difference under 3 people) is 'usual'. Null when
-- there is no usual yet or no fresh snapshot.
create or replace function place_busy_now(p_place_id uuid)
returns text
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_hour integer := extract(hour from (now() at time zone place_busy_tz()))::int;
  v_usual numeric;
  v_now integer;
begin
  select p.avg_count into v_usual from place_busy_profile(p_place_id) p where p.hour = v_hour;
  if v_usual is null then return null; end if;
  select s.live_count into v_now
    from place_busy_snapshots s
   where s.place_id = p_place_id and s.taken_at > now() - interval '20 minutes'
   order by s.taken_at desc limit 1;
  if v_now is null then return null; end if;
  if abs(v_now - v_usual) < 3 or abs(v_now - v_usual) <= 0.25 * v_usual then return 'usual'; end if;
  return case when v_now < v_usual then 'quieter' else 'busier' end;
end;
$$;

revoke execute on function place_busy_now(uuid) from public, anon;
grant execute on function place_busy_now(uuid) to authenticated;

-- ─────────────────────────── 4 · faculty ───────────────────────────
alter table programs add column if not exists faculty_key text;

alter table programs drop constraint if exists programs_faculty_key_allowed;
alter table programs add constraint programs_faculty_key_allowed check (
  faculty_key is null or faculty_key in
    ('business-econ', 'science', 'arts', 'music', 'human-social-sci', 'social-work', 'education', 'liberal-arts')
);

-- Laurier only. Each line checked against wlu.ca; the evidence table is in the PR for Noah to confirm.
-- A program Laurier runs in more than one faculty gets its PRIMARY faculty here (listed in the PR).
-- Anything not listed stays null = never matched by a faculty-targeted post.
-- Sources: wlu.ca/programs/index.html + the 2026/27 undergraduate calendar (academic-calendar.wlu.ca),
-- checked 2026-12-09. Admission-suspended programs (physics, digital-media-journalism,
-- health-administration) keep a mapping: their enrolled students still have a faculty.
update programs p
   set faculty_key = m.faculty_key
  from (values
    ('anthropology', 'arts'),
    ('biochemistry', 'science'),
    ('biology', 'science'),
    ('business-administration', 'business-econ'),
    ('business-technology-management', 'business-econ'),
    ('chemistry', 'science'),
    ('communication-studies', 'arts'),
    ('computer-science', 'science'),
    ('criminology', 'human-social-sci'),
    ('data-science', 'science'),
    ('digital-media-journalism', 'liberal-arts'),
    ('economics', 'business-econ'),
    ('education', 'education'),
    ('english', 'arts'),
    ('environmental-science', 'science'),
    ('film-studies', 'arts'),
    ('financial-mathematics', 'science'),  -- ⚠️ two faculties: also LSBE via the BBA double degree; primary used
    ('game-design', 'human-social-sci'),
    ('geography', 'science'),
    ('global-studies', 'arts'),
    ('health-administration', 'human-social-sci'),
    ('health-sciences', 'science'),
    ('history', 'arts'),  -- ⚠️ two faculties: Brantford BA is Liberal Arts; primary used
    ('kinesiology', 'science'),
    ('law-society', 'liberal-arts'),
    ('mathematics', 'science'),
    ('music', 'music'),
    ('music-therapy', 'music'),
    ('philosophy', 'arts'),
    ('physics', 'science'),
    ('policing', 'human-social-sci'),
    ('political-science', 'arts'),
    ('psychology', 'science'),  -- ⚠️ two faculties: Brantford BA/BSc is Human & Social Sciences; primary used
    ('religion-culture', 'arts'),
    ('social-work', 'social-work'),
    ('sociology', 'arts'),
    ('ux-design', 'liberal-arts'),
    ('gender-studies', 'arts'),
    ('youth-childrens-studies', 'liberal-arts'),
    ('__none__', null::text)
  ) as m(program_key, faculty_key)
 where p.university = 'Wilfrid Laurier University'
   and p.program_key = m.program_key;

-- The viewer's own faculty (null when no program or no mapping). Used by 0318's feed and by the
-- client's "Shown to you because you're in …" line. Only ever the CALLER's.
create or replace function my_faculty_key()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select pr.faculty_key from profiles p join programs pr on pr.id = p.program_id where p.id = auth.uid();
$$;

revoke execute on function my_faculty_key() from public, anon;
grant execute on function my_faculty_key() to authenticated;

-- ─────────────────────────── 5 · privacy switches ───────────────────────────
alter table profiles add column if not exists faculty_targeting_opt_out boolean not null default false;
alter table profiles add column if not exists venue_insights_opt_in boolean not null default false;
alter table profiles add column if not exists venue_insights_opted_at timestamptz;
alter table profiles add column if not exists venue_insights_asked_at timestamptz;

-- One writer for all four. Every argument is optional: null leaves that setting alone.
--   p_mark_asked  stamps venue_insights_asked_at (the once-only ask, mock 13) — set by BOTH buttons.
--   Opting in stamps venue_insights_opted_at; opting out clears it (no new data flows from then on).
create or replace function set_privacy_prefs(
  p_faculty_targeting_opt_out boolean default null,
  p_venue_insights_opt_in boolean default null,
  p_mark_asked boolean default false
)
returns table (faculty_targeting_opt_out boolean, venue_insights_opt_in boolean, venue_insights_asked_at timestamptz)
language plpgsql
security definer
set search_path = public
volatile
as $$
#variable_conflict use_column
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  update profiles p
     set faculty_targeting_opt_out = coalesce(p_faculty_targeting_opt_out, p.faculty_targeting_opt_out),
         venue_insights_opt_in = coalesce(p_venue_insights_opt_in, p.venue_insights_opt_in),
         venue_insights_opted_at = case
           when p_venue_insights_opt_in is true and not p.venue_insights_opt_in then now()
           when p_venue_insights_opt_in is false then null
           else p.venue_insights_opted_at end,
         venue_insights_asked_at = case when p_mark_asked then coalesce(p.venue_insights_asked_at, now())
                                        else p.venue_insights_asked_at end
   where p.id = auth.uid();

  return query
    select p.faculty_targeting_opt_out, p.venue_insights_opt_in, p.venue_insights_asked_at
      from profiles p where p.id = auth.uid();
end;
$$;

revoke execute on function set_privacy_prefs(boolean, boolean, boolean) from public, anon;
grant execute on function set_privacy_prefs(boolean, boolean, boolean) to authenticated;

-- ─────────────────────────── assertions ───────────────────────────
do $assert$
declare
  r record;
begin
  -- No user column on the snapshots, ever.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'place_busy_snapshots'
       and (column_name like '%user%' or column_name like '%profile%')
  ) then
    raise exception '0317: place_busy_snapshots must not carry a user column';
  end if;
  if (select array_agg(column_name::text order by column_name) from information_schema.columns
       where table_schema = 'public' and table_name = 'place_busy_snapshots')
     <> array['live_count', 'place_id', 'taken_at'] then
    raise exception '0317: place_busy_snapshots columns drifted';
  end if;

  -- No client can read the raw counts.
  if has_table_privilege('anon', 'public.place_busy_snapshots', 'select')
     or has_table_privilege('authenticated', 'public.place_busy_snapshots', 'select') then
    raise exception '0317: place_busy_snapshots is client-readable';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'place_busy_snapshots') then
    raise exception '0317: place_busy_snapshots must have no policy';
  end if;

  -- Grants: the public readers to authenticated only; the internals to nobody.
  for r in select * from (values
      ('public.place_usual_busy(uuid)', true),
      ('public.place_busy_now(uuid)', true),
      ('public.my_faculty_key()', true),
      ('public.set_privacy_prefs(boolean,boolean,boolean)', true),
      ('public.take_place_busy_snapshot()', false),
      ('public.place_busy_profile(uuid)', false),
      ('public.place_busy_tz()', false)
    ) as t(fn, authed)
  loop
    if has_function_privilege('anon', r.fn, 'execute') then
      raise exception '0317: % is anon-callable', r.fn;
    end if;
    if has_function_privilege('authenticated', r.fn, 'execute') <> r.authed then
      raise exception '0317: % authenticated execute should be %', r.fn, r.authed;
    end if;
  end loop;

  -- Defaults the mocks promise: faculty targeting ON (opt-out false), venue insights OFF.
  if (select column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'venue_insights_opt_in') <> 'false'
     or (select column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'faculty_targeting_opt_out') <> 'false' then
    raise exception '0317: privacy defaults drifted';
  end if;
  if exists (select 1 from profiles where venue_insights_opt_in) then
    raise exception '0317: nobody may be opted in to venue insights by a migration';
  end if;

  -- One definition each.
  if (select count(*) from pg_proc where proname in
        ('place_usual_busy', 'place_busy_now', 'set_privacy_prefs', 'my_faculty_key', 'take_place_busy_snapshot')
        and pronamespace = 'public'::regnamespace) <> 5 then
    raise exception '0317: unexpected overloads';
  end if;
end;
$assert$;
