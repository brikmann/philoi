-- 0338 · spec 24 N4 — "checked in Xm ago" counts from arrival.
--
-- presence had only updated_at, which every location refresh bumps, so a friend at Davis Centre for
-- 35 min read "checked in 2m ago". presence.place_since is stamped when place_id changes (cleared when
-- it goes null) by a BEFORE trigger that also keeps a client write from setting it. Existing rows are
-- backfilled from updated_at (the best we have). friends_on_map returns it as a new LAST column, so
-- the return shape changes: drop + create, then restate its grants (authenticated only, as before).
-- Installed clients ignore the extra column.

alter table public.presence add column if not exists place_since timestamptz;

update public.presence
set place_since = updated_at
where place_id is not null and place_since is null;

create or replace function public.presence_stamp_place_since()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if new.place_id is null then
    new.place_since := null;
  elsif tg_op = 'INSERT' or old.place_id is distinct from new.place_id or old.place_since is null then
    new.place_since := now();
  else
    new.place_since := old.place_since;
  end if;
  return new;
end;
$function$;

drop trigger if exists presence_stamp_place_since on public.presence;
create trigger presence_stamp_place_since
  before insert or update on public.presence
  for each row execute function public.presence_stamp_place_since();

drop function if exists public.friends_on_map();

CREATE FUNCTION public.friends_on_map()
 RETURNS TABLE(user_id uuid, place_id uuid, place_name text, category text, lat double precision, lng double precision, updated_at timestamp with time zone, display_name text, handle text, avatar_url text, program_id text, patron_key text, is_live boolean, live_lat double precision, live_lng double precision, active_lockin jsonb, co_present_count integer, place_short text, place_since timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with seen as (
    select pr.user_id, pr.place_id, cp.name as place_name, cp.short_label as place_short, cp.category, pr.lat, pr.lng, pr.updated_at, pr.place_since,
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
         s.place_short,
         s.place_since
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
