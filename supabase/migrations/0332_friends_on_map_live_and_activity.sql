-- 0332 · friends_on_map: live point, active lock-in, who's with them (spec 23 §1–§3, data).
--
-- Adds five columns to friends_on_map (same rows, same filters, same order):
--   is_live          the friend is live-sharing with the CALLER right now (can_view_live_location)
--                    and has an unexpired live_locations row.
--   live_lat/lng     that live point. NULL unless is_live: a non-live friend's GPS is never returned,
--                    only the venue centroid in lat/lng (which set_presence snapped it to).
--   active_lockin    {minutes, label, category, activity} for an active session started in the last
--                    12 h, or NULL. label = their course code, else goal label, else goal detail.
--   co_present_count other friends of the CALLER checked in at the same venue (same visibility rules).
--   place_short      the venue's one-word label (campus_places.short_label: "AC", "Library"), or NULL.
--
-- DROP first: the RETURNS TABLE shape changes, and CREATE OR REPLACE cannot change it (and silently
-- keeps the old shape if only appended — see postgres_create_or_replace_signature_gotcha). Installed
-- builds select by name and ignore the extra columns.

begin;

drop function if exists public.friends_on_map();

create function public.friends_on_map()
returns table(
  user_id uuid,
  place_id uuid,
  place_name text,
  category text,
  lat double precision,
  lng double precision,
  updated_at timestamptz,
  display_name text,
  handle text,
  avatar_url text,
  program_id text,
  patron_key text,
  is_live boolean,
  live_lat double precision,
  live_lng double precision,
  active_lockin jsonb,
  co_present_count integer,
  place_short text
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with seen as (
    select pr.user_id, pr.place_id, cp.name as place_name, cp.short_label as place_short, cp.category, pr.lat, pr.lng, pr.updated_at,
           t.display_name, t.handle, t.avatar_url, t.program_id::text as program_id, t.patron_key::text as patron_key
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
  )
  select s.user_id, s.place_id, s.place_name, s.category, s.lat, s.lng, s.updated_at,
         s.display_name, s.handle, s.avatar_url, s.program_id, s.patron_key,
         (lv.lat is not null) as is_live,
         lv.lat as live_lat,
         lv.lng as live_lng,
         lk.info as active_lockin,
         (select count(*)::int from seen o where o.place_id = s.place_id and o.user_id <> s.user_id) as co_present_count,
         s.place_short
    from seen s
    left join lateral (
      select ll.lat, ll.lng
        from live_locations ll
       where ll.user_id = s.user_id
         and ll.expires_at > now()
         and can_view_live_location(s.user_id)
    ) lv on true
    left join lateral (
      select jsonb_build_object(
               'minutes', greatest(0, floor((
                 extract(epoch from (case when ls.paused and ls.paused_at is not null then ls.paused_at else now() end) - ls.started_at)
                 - coalesce(ls.accumulated_paused_seconds, 0)) / 60))::int,
               'label', coalesce(nullif(btrim(uc.code), ''), nullif(btrim(g.label), ''), nullif(btrim(ls.goal_detail), '')),
               'category', ls.category,
               'activity', ls.activity
             ) as info
        from lock_in_sessions ls
        left join user_courses uc on uc.id = ls.course_id
        left join goals g on g.id = ls.goal_id
       where ls.user_id = s.user_id
         and ls.status = 'active'
         and ls.started_at > now() - interval '12 hours'
       order by ls.started_at desc
       limit 1
    ) lk on true
   order by s.updated_at desc
   limit 300;
$function$;

revoke all on function public.friends_on_map() from public, anon;
grant execute on function public.friends_on_map() to authenticated;

do $verify$
declare
  v_cols text;
begin
  select string_agg(a, ',') into v_cols
    from unnest((select proargnames from pg_proc where oid = 'public.friends_on_map()'::regprocedure)) a;
  if v_cols is distinct from 'user_id,place_id,place_name,category,lat,lng,updated_at,display_name,handle,avatar_url,program_id,patron_key,is_live,live_lat,live_lng,active_lockin,co_present_count,place_short' then
    raise exception '0332: friends_on_map columns are %', v_cols;
  end if;
  if has_function_privilege('anon', 'public.friends_on_map()', 'execute') then
    raise exception '0332: anon can execute friends_on_map';
  end if;
  if not has_function_privilege('authenticated', 'public.friends_on_map()', 'execute') then
    raise exception '0332: authenticated cannot execute friends_on_map';
  end if;
end
$verify$;

commit;
