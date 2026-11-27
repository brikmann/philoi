-- 0311 · Weekly Log aggregate + campus lore cache (agent file 20, direction §2 / §8).
--
-- 1. get_campus_week_log() — the Sunday-night "this week on campus" numbers for the CALLER's own
--    campus (profiles.university). Counts only, never rows. Every number is k-anonymity
--    thresholded: it is returned only when at least K distinct people contributed to it, otherwise
--    it comes back NULL (the screen renders "quiet"). A campus with fewer than K active people that
--    week gets nothing but its name and the dates. K = 5 (direction §3: "hide counts under ~5–8").
--    Only the caller's own campus can be asked about: there is no school argument to probe with.
--
-- 2. campus_lore — ONE canonical lore object per school, written only by the campus-lore edge
--    function (service role) after an Anthropic API generation, readable by every signed-in user.
--    campus_lore_suggestions — students propose edits (one field, free text); a human applies them.
--    "Student-editable" goes through review rather than letting any student rewrite the canonical
--    row directly — lore is shown to every new student at that school during onboarding.

-- ─────────────────────────────── 1. the weekly log ───────────────────────────────

create or replace function public.get_campus_week_log(p_week_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  k constant integer := 5;
  v_uid uuid := auth.uid();
  v_school text;
  v_tz text;
  v_start timestamptz;
  v_end timestamptz;
  v_active integer;
  r record;
  v_club jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_week_offset is null or p_week_offset < 0 or p_week_offset > 12 then
    raise exception 'week offset must be between 0 and 12';
  end if;

  select p.university, coalesce(nullif(p.timezone, ''), 'America/Toronto')
    into v_school, v_tz
    from profiles p where p.id = v_uid;
  if v_school is null or btrim(v_school) = '' then
    return null;
  end if;

  -- Monday-to-Monday in the caller's local time; offset 0 is the current week to date.
  v_start := (date_trunc('week', now() at time zone v_tz) - make_interval(weeks => p_week_offset)) at time zone v_tz;
  v_end := v_start + interval '7 days';

  with campus as (
    select p.id
      from profiles p
     where p.university = v_school
       and not coalesce(p.is_test, false)
       and not coalesce(p.is_demo, false)
       and not coalesce(p.is_disabled, false)
  ),
  ci as (
    select c.user_id, c.duration_seconds, c.category, c.photo_url, c.circle_id, c.created_at
      from check_ins c
      join campus on campus.id = c.user_id
     where c.created_at >= v_start and c.created_at < v_end
       and c.removed_at is null
  ),
  posts as (
    select a.user_id, a.created_at,
           (a.photo_path is not null
             or (jsonb_typeof(a.attachments) = 'array' and jsonb_array_length(a.attachments) > 0)) as has_photo
      from agora_posts a
      join campus on campus.id = a.user_id
     where a.created_at >= v_start and a.created_at < v_end
  ),
  moments as (
    select user_id, created_at, photo_url is not null as has_photo from ci
    union all
    select user_id, created_at, has_photo from posts
  ),
  nightlife as (
    -- Afterglow: Fri/Sat/Sun nights, 8pm–4am local.
    select m.user_id from moments m
     where m.has_photo
       and ((extract(isodow from m.created_at at time zone v_tz) in (5, 6, 7)
              and extract(hour from m.created_at at time zone v_tz) >= 20)
         or (extract(isodow from m.created_at at time zone v_tz) in (6, 7, 1)
              and extract(hour from m.created_at at time zone v_tz) < 4))
  )
  select
    (select count(distinct user_id) from moments) as active,
    (select count(*) from moments) as moments_n,
    (select count(distinct user_id) from moments) as moments_u,
    (select count(*) from moments where has_photo) as photos_n,
    (select count(distinct user_id) from moments where has_photo) as photos_u,
    (select coalesce(sum(duration_seconds), 0) / 3600.0 from ci where category = 'fitness') as gym_h,
    (select count(distinct user_id) from ci where category = 'fitness' and duration_seconds > 0) as gym_u,
    (select coalesce(sum(duration_seconds), 0) / 3600.0 from ci where category in ('study', 'deep_work')) as study_h,
    (select count(distinct user_id) from ci where category in ('study', 'deep_work') and duration_seconds > 0) as study_u,
    (select coalesce(sum(duration_seconds), 0) / 3600.0 from ci
      where coalesce(category, '') not in ('fitness', 'study', 'deep_work')) as other_h,
    (select count(distinct user_id) from ci
      where coalesce(category, '') not in ('fitness', 'study', 'deep_work') and duration_seconds > 0) as other_u,
    (select count(*) from nightlife) as night_n,
    (select count(distinct user_id) from nightlife) as night_u
  into r;

  v_active := r.active;

  -- Most active club: the campfire/group with the most logged hours, among groups with at least K
  -- distinct contributors on this campus this week.
  select jsonb_build_object('name', g.name, 'hours', round(sum(ci.duration_seconds) / 3600.0))
    into v_club
    from check_ins ci
    join profiles p on p.id = ci.user_id and p.university = v_school
    join groups g on g.id = ci.circle_id
   where ci.created_at >= v_start and ci.created_at < v_end
     and ci.removed_at is null
     and not coalesce(p.is_test, false)
     and not coalesce(p.is_demo, false)
     and not coalesce(p.is_disabled, false)
   group by g.id, g.name
  having count(distinct ci.user_id) >= k
   order by sum(ci.duration_seconds) desc
   limit 1;

  return jsonb_build_object(
    'school', v_school,
    'week_start', (v_start at time zone v_tz)::date,
    'week_end', ((v_end at time zone v_tz)::date - 1),
    'k', k,
    'quiet', v_active < k,
    'moments', case when v_active >= k and r.moments_u >= k then r.moments_n end,
    'photos', case when v_active >= k and r.photos_u >= k then r.photos_n end,
    'gym_hours', case when v_active >= k and r.gym_u >= k then round(r.gym_h) end,
    'study_hours', case when v_active >= k and r.study_u >= k then round(r.study_h) end,
    'other_hours', case when v_active >= k and r.other_u >= k then round(r.other_h) end,
    'top_club', case when v_active >= k then v_club end,
    'afterglow_moments', case when v_active >= k and r.night_u >= k then r.night_n end
  );
end;
$$;

revoke all on function public.get_campus_week_log(integer) from public, anon;
grant execute on function public.get_campus_week_log(integer) to authenticated;

-- ─────────────────────────────── 2. campus lore ───────────────────────────────

create table if not exists campus_lore (
  school_key text primary key,              -- lower(trim(collapsed-whitespace school name))
  school text not null,
  lore jsonb not null,                      -- the CampusLore object the client renders
  source text not null default 'generated' check (source in ('generated', 'seeded', 'edited')),
  model text,
  generated_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table campus_lore enable row level security;
drop policy if exists campus_lore_read on campus_lore;
create policy campus_lore_read on campus_lore for select to authenticated using (true);
revoke insert, update, delete on campus_lore from anon, authenticated;

create table if not exists campus_lore_suggestions (
  id uuid primary key default gen_random_uuid(),
  school_key text not null references campus_lore(school_key) on delete cascade,
  user_id uuid not null default auth.uid() references profiles(id) on delete cascade,
  field text not null check (field in ('mascot', 'colors', 'founded', 'location', 'namesake', 'heritage', 'knownFor')),
  suggestion text not null check (char_length(suggestion) between 3 and 600),
  status text not null default 'open' check (status in ('open', 'applied', 'dismissed')),
  created_at timestamptz not null default now()
);

create index if not exists campus_lore_suggestions_school_idx on campus_lore_suggestions (school_key, status);

alter table campus_lore_suggestions enable row level security;
drop policy if exists campus_lore_suggestions_insert_own on campus_lore_suggestions;
create policy campus_lore_suggestions_insert_own on campus_lore_suggestions
  for insert to authenticated with check (user_id = auth.uid() and status = 'open');
drop policy if exists campus_lore_suggestions_read_own on campus_lore_suggestions;
create policy campus_lore_suggestions_read_own on campus_lore_suggestions
  for select to authenticated using (user_id = auth.uid());
revoke update, delete on campus_lore_suggestions from anon, authenticated;
revoke all on campus_lore_suggestions from anon;

-- Generation log: the campus-lore edge function refuses a 4th fresh generation per user per day, so
-- a client typing arbitrary school names cannot run up the Anthropic bill. Service role only.
create table if not exists campus_lore_generations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  school_key text not null,
  ok boolean not null,
  created_at timestamptz not null default now()
);
create index if not exists campus_lore_generations_user_idx on campus_lore_generations (user_id, created_at desc);
alter table campus_lore_generations enable row level security;
revoke all on campus_lore_generations from anon, authenticated;

-- Seed Laurier with the verified lore that shipped in the client table (direction §8), so the one
-- campus with real density never waits on a generation.
insert into campus_lore (school_key, school, lore, source, model)
values (
  'wilfrid laurier university',
  'Wilfrid Laurier University',
  jsonb_build_object(
    'school', 'Wilfrid Laurier University',
    'mascot', 'Golden Hawk',
    'colors', jsonb_build_object('primary', '#6a2fa0', 'secondary', '#ffd166'),
    'founded', 1911,
    'location', 'Waterloo, Ontario',
    'namesake', 'Sir Wilfrid Laurier, Canada''s 7th prime minister',
    'heritage', 'Laurier began in 1911 as the Evangelical Lutheran Seminary of Canada, grew through Waterloo College and Waterloo Lutheran University, and in 1973 took the name of Sir Wilfrid Laurier. A century on it is one of the country’s most spirited mid-size universities — home to the Lazaridis School of Business and a nationally respected Faculty of Music.',
    'knownFor', jsonb_build_array(
      'Laurier Love — maybe the loudest school spirit in the country.',
      'Purple-and-gold game days and a Homecoming that takes over the city.',
      'Ezra Ave — the street that becomes a sea of purple on the big weekends.',
      'Business & finance energy pouring out of Lazaridis.',
      'Tight-knit campus — nights at the Turret, pints at Wilf’s, everyone knows everyone.'
    )
  ),
  'seeded',
  null
)
on conflict (school_key) do nothing;

do $assert$
begin
  if (select count(*) from pg_proc where proname = 'get_campus_week_log') <> 1 then
    raise exception '0311: get_campus_week_log must have exactly one overload';
  end if;
  if has_function_privilege('anon', 'public.get_campus_week_log(integer)', 'execute') then
    raise exception '0311: anon must not execute get_campus_week_log';
  end if;
end
$assert$;
