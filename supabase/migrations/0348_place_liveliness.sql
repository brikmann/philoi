-- 0348 · spec 27 §2 — a liveliness layer on the map that never reveals a small exact count.
-- Plus get_room_live() — 27 §1, the Room as a LIVE screen.
--
-- place_live_counts (0308/0331) and its 8-person exact-count floor are NOT touched. This is a
-- second, coarser reader beside it.
--
--   place_liveliness() → setof {place_id, busy_level, checkins_today, last_active_bucket,
--                               usual_peak, friends_here}
--   One row per active spot on the viewer's campus (verified campus, else self-declared — the same
--   set place_live_counts returns).
--     busy_level          0 Quiet (0) · 1 A few (1–7) · 2 Busy (8–24) · 3 Packed (25+), bucketed
--                         HERE from the same live count place_live_counts uses (campus-dial presence
--                         updated in the last 30 min by verified, enabled accounts; never someone
--                         blocked either way). A bucket, never a number under 8.
--     checkins_today      distinct check-ins at the spot since 6 am local today, NULL under 5.
--     last_active_bucket  minutes since the last check-in at the spot: '5m' (<5) · '15m' (<15) ·
--                         '60m' (<60) · NULL. No identity, coarse time.
--     usual_peak          the busiest 2-hour window of the spot's hourly busy curve, averaged over
--                         the last 4 weeks of place_busy_snapshots, as "2–4 pm". NULL until the spot
--                         has ≥ 7 days of snapshots, while its curve is flat zero, or while fewer
--                         than 5 distinct people checked in there in those 4 weeks (a routine of
--                         one or two regulars is theirs, not the map's).
--     friends_here        friends sharing presence there now (same count as place_live_counts).
--   Everything live (busy, today, last active, friends) is 0/NULL for a viewer who is not verified
--   at the campus, exactly as place_live_counts gives them 'quiet'/null. usual_peak, a historical
--   aggregate, follows place_busy_profile and is shown to self-declared students too.
--   Blocked users (either way) and disabled accounts never count toward any of it. The viewer's own
--   presence and check-ins DO count, as in place_live_counts.
--   Times are local to place_busy_tz() (the viewer's valid profile timezone, else America/Toronto).
--
--   get_room_live(p_room_id) → { room: {id, name, place_label, course_code} | null,
--                                locked_in: [{user_id, display_name, avatar, started_at}],
--                                earlier_today: [{user_id, display_name, avatar, started_at,
--                                                 ended_at, duration_seconds}] }
--   locked_in is room_locked_in() (0347) — the same rows get_search_home counts. earlier_today is
--   lock-ins tagged to the room that ended since local midnight; the duration is the check-in's
--   duration_seconds, never last_confirmed_at − started_at (which is ~0 on 92% of rows). A private
--   room is only readable by its members (can_read_campfire); a room whose owner is blocked either
--   way reads as not found. Not found → {room: null, locked_in: [], earlier_today: []}.
--   place_label is null until rooms can be pinned to a spot.
--
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

-- ─────────────────────────── liveliness_peak_label (internal) ───────────────────────────
-- 14 → "2–4 pm", 11 → "11 am–1 pm", 22 → "10 pm–12 am".
create or replace function public.liveliness_peak_label(p_hour integer)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $function$
  with h as (
    select (p_hour % 24) as a, ((p_hour + 2) % 24) as b
  ),
  f as (
    select case when h.a % 12 = 0 then 12 else h.a % 12 end as a12,
           case when h.a < 12 then 'am' else 'pm' end as asfx,
           case when h.b % 12 = 0 then 12 else h.b % 12 end as b12,
           case when h.b < 12 then 'am' else 'pm' end as bsfx
      from h
  )
  select case when f.asfx = f.bsfx
              then f.a12 || '–' || f.b12 || ' ' || f.bsfx
              else f.a12 || ' ' || f.asfx || '–' || f.b12 || ' ' || f.bsfx end
    from f;
$function$;

revoke all on function public.liveliness_peak_label(integer) from public, anon, authenticated;

-- ─────────────────────────── place_liveliness ───────────────────────────
create or replace function public.place_liveliness()
 returns table(place_id uuid, busy_level integer, checkins_today integer, last_active_bucket text,
               usual_peak text, friends_here integer)
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  -- Every reference is alias-qualified: the OUT names (place_id, friends_here…) shadow columns.
  with me as (
    select pm.id as uid,
           lower(nullif(btrim(pm.university), '')) as campus_any,
           my_verified_campus() as campus,
           place_busy_tz() as tz
      from profiles pm where pm.id = auth.uid()
  ),
  spots as (
    select cp.id as pid, cp.sort_order
      from me
      join campus_places cp on cp.active and cp.campus = coalesce(me.campus, me.campus_any)
  ),
  bounds as (
    select me.uid, me.campus, me.tz,
           -- 6 am local today (before 6 am, yesterday's 6 am).
           ((date_trunc('day', (now() at time zone me.tz) - interval '6 hours') + interval '6 hours')
              at time zone me.tz) as day_start
      from me
  ),
  -- Live presence, the same population place_live_counts counts.
  live as (
    select pr.user_id as luid, pr.place_id as lpid, pr.visibility as lvis
      from presence pr
      join profiles t on t.id = pr.user_id
      join spots s on s.pid = pr.place_id
     where pr.visibility <> 'off'
       and pr.updated_at > now() - interval '30 minutes'
       and not coalesce(t.is_disabled, false)
       and t.university_email_verified
  ),
  agg as (
    select l.lpid,
           count(*) filter (where l.lvis = 'campus'
                              and (l.luid = auth.uid() or not is_blocked_either_way(l.luid)))::int as n,
           count(*) filter (where l.luid <> auth.uid()
                              and is_friend_of(l.luid)
                              and not is_blocked_either_way(l.luid))::int as f
      from live l
     group by l.lpid
  ),
  -- Check-ins at the spot (removed ones and disabled / blocked people never count).
  cis as (
    select cip.place_id as cpid, cip.check_in_id as ciid, cip.user_id as cuid, cip.created_at as cat
      from check_in_places cip
      join spots s on s.pid = cip.place_id
      join check_ins ci on ci.id = cip.check_in_id and ci.removed_at is null
      join profiles cu on cu.id = cip.user_id and not coalesce(cu.is_disabled, false)
     where cip.created_at > now() - interval '28 days'
       and (cip.user_id = auth.uid() or not is_blocked_either_way(cip.user_id))
  ),
  today as (
    select c.cpid, count(distinct c.ciid)::int as n
      from cis c cross join bounds b
     where c.cat >= b.day_start
     group by c.cpid
  ),
  last_ci as (
    select c.cpid, max(c.cat) as at from cis c where c.cat > now() - interval '60 minutes' group by c.cpid
  ),
  regulars as (
    select c.cpid, count(distinct c.cuid)::int as people from cis c group by c.cpid
  ),
  -- 4-week hourly curve. Snapshots are taken every 15 min for every active spot, zeros included.
  hourly as (
    select sn.place_id as hpid,
           extract(hour from (sn.taken_at at time zone b.tz))::int as hr,
           avg(sn.live_count)::double precision as avg_n
      from place_busy_snapshots sn
      join spots s on s.pid = sn.place_id
      cross join bounds b
     where sn.taken_at >= now() - interval '28 days'
     group by 1, 2
  ),
  history as (
    select sn.place_id as hpid, min(sn.taken_at) as first_at
      from place_busy_snapshots sn
      join spots s on s.pid = sn.place_id
     group by 1
  ),
  windows as (
    select h1.hpid, h1.hr, h1.avg_n + coalesce(h2.avg_n, 0) as w
      from hourly h1
      left join hourly h2 on h2.hpid = h1.hpid and h2.hr = (h1.hr + 1) % 24
  ),
  peak as (
    select distinct on (w.hpid) w.hpid, w.hr, w.w
      from windows w
     order by w.hpid, w.w desc, w.hr
  )
  select s.pid,
         case when b.campus is null then 0
              when coalesce(a.n, 0) = 0 then 0
              when a.n < 8 then 1
              when a.n < 25 then 2
              else 3 end,
         case when b.campus is not null and coalesce(td.n, 0) >= 5 then td.n end,
         case when b.campus is null or lc.at is null then null
              when now() - lc.at < interval '5 minutes' then '5m'
              when now() - lc.at < interval '15 minutes' then '15m'
              else '60m' end,
         case when pk.w > 0
                   and hi.first_at <= now() - interval '7 days'
                   and coalesce(rg.people, 0) >= 5
              then liveliness_peak_label(pk.hr) end,
         case when b.campus is not null then coalesce(a.f, 0) else 0 end
    from spots s
    cross join bounds b
    left join agg a on a.lpid = s.pid
    left join today td on td.cpid = s.pid
    left join last_ci lc on lc.cpid = s.pid
    left join regulars rg on rg.cpid = s.pid
    left join history hi on hi.hpid = s.pid
    left join peak pk on pk.hpid = s.pid
   order by s.sort_order, s.pid;
$function$;

revoke all on function public.place_liveliness() from public, anon;
grant execute on function public.place_liveliness() to authenticated;

-- ─────────────────────────── get_room_live ───────────────────────────
create or replace function public.get_room_live(p_room_id uuid)
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_room groups%rowtype;
  v_tz text;
  v_since timestamptz;
  v_empty jsonb := jsonb_build_object('room', null, 'locked_in', '[]'::jsonb, 'earlier_today', '[]'::jsonb);
  v_locked jsonb;
  v_earlier jsonb;
begin
  if v_me is null or p_room_id is null then
    return v_empty;
  end if;

  select g.* into v_room from groups g where g.id = p_room_id;
  if not found then
    return v_empty;
  end if;
  if v_room.privacy = 'private' and not can_read_campfire(v_room.id, v_me) then
    return v_empty;
  end if;
  if exists (
    select 1 from blocked_users bu
     where (bu.blocker_id = v_me and bu.blocked_id = v_room.owner_id)
        or (bu.blocker_id = v_room.owner_id and bu.blocked_id = v_me)) then
    return v_empty;
  end if;

  v_tz := place_busy_tz();
  v_since := date_trunc('day', now() at time zone v_tz) at time zone v_tz;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', rl.out_user_id,
           'display_name', p.display_name,
           'avatar', p.avatar_url,
           'started_at', rl.out_started_at)
         order by rl.out_started_at, rl.out_user_id), '[]'::jsonb)
    into v_locked
    from room_locked_in(v_room.id, v_me) rl
    join profiles p on p.id = rl.out_user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', e.uid,
           'display_name', e.display_name,
           'avatar', e.avatar_url,
           'started_at', e.started_at,
           'ended_at', e.ended_at,
           'duration_seconds', e.duration_seconds)
         order by e.ended_at desc, e.uid), '[]'::jsonb)
    into v_earlier
    from (
      select ls.user_id as uid, p.display_name, p.avatar_url, ls.started_at,
             ci.created_at as ended_at,
             coalesce(ci.duration_seconds, 0) as duration_seconds
        from lock_in_sessions ls
        join check_ins ci on ci.id = ls.ended_check_in_id and ci.removed_at is null
        join profiles p on p.id = ls.user_id
       where ls.circle_id = v_room.id
         and ls.status = 'completed'
         and ci.created_at >= v_since
         and not coalesce(p.is_disabled, false)
         and (ls.user_id = v_me or coalesce(p.show_live_status, true))
         and not exists (
           select 1 from blocked_users bu
            where (bu.blocker_id = v_me and bu.blocked_id = ls.user_id)
               or (bu.blocker_id = ls.user_id and bu.blocked_id = v_me))
       order by ci.created_at desc
       limit 50
    ) e;

  return jsonb_build_object(
    'room', jsonb_build_object('id', v_room.id, 'name', v_room.name, 'place_label', null,
                               'course_code', v_room.course_code),
    'locked_in', v_locked,
    'earlier_today', v_earlier
  );
end;
$function$;

revoke all on function public.get_room_live(uuid) from public, anon;
grant execute on function public.get_room_live(uuid) to authenticated;

-- ─────────────────────────── self-checks ───────────────────────────
do $assert$
begin
  if has_function_privilege('anon', 'public.place_liveliness()', 'execute')
     or not has_function_privilege('authenticated', 'public.place_liveliness()', 'execute')
     or has_function_privilege('anon', 'public.get_room_live(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.get_room_live(uuid)', 'execute') then
    raise exception '0348: client RPC grants are wrong';
  end if;
  if liveliness_peak_label(14) <> '2–4 pm' or liveliness_peak_label(11) <> '11 am–1 pm'
     or liveliness_peak_label(22) <> '10 pm–12 am' or liveliness_peak_label(0) <> '12–2 am' then
    raise exception '0348: liveliness_peak_label is wrong';
  end if;
  -- The exact-count floor stays where it was.
  if (select prosrc from pg_proc where oid = 'public.place_live_counts()'::regprocedure) !~ '>= 8' then
    raise exception '0348: place_live_counts lost its 8-person floor';
  end if;
end;
$assert$;
