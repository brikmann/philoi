-- 0347 · spec 26 §B / 27 §3 — get_search_home(): the Search screen's empty state.
--
--   get_search_home() → {
--     trending_circles: [{id, name, emoji, logo_url, cover_url, member_count, posts_7d, posters_7d}],
--     live_rooms:       [{id, name, place_label, course_code, online_count}]
--   }
--
-- trending_circles — top 10 circles (forests) on the viewer's campus plus cross-uni ones
--   (forests.university is null), ranked by DISTINCT posters in the last 7 days, member_count as the
--   tiebreak. Same visibility rules as get_forests: not removed, not a circle you were removed from,
--   not one created by someone you've blocked / who blocked you, and only 'open' circles unless
--   you're an active member. Posts and posters from disabled or blocked accounts don't count.
--
-- live_rooms — top 5 rooms with someone locked in RIGHT NOW, by online_count desc. 26 §B says
--   "reuse get_discoverable_rooms", but that is 0297's and 0297 is not applied on prod, so this
--   reads `groups` directly (a Room is a groups row). A room is listed when it is open/gated, or
--   you're in it; its owner is on your campus or you're in it; and its owner isn't blocked either
--   way. online_count = room_locked_in(): active, unpaused lock-ins tagged to the room
--   (lock_in_sessions.circle_id) by people who show live status, minus blocks and disabled
--   accounts — the SAME rows get_room_live (0348) shows in its grid, so "● N locked in" always
--   matches the grid. Rooms have no spot column yet, so place_label is always null for now.
--   A room never shows a member count (27 §1), so none is returned.
--
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

-- ─────────────────────────── room_locked_in (internal) ───────────────────────────
-- Who is locked in in a room right now, as p_viewer may see it. Shared by get_search_home and
-- get_room_live. Called only from definer bodies; closed to clients.
create or replace function public.room_locked_in(p_room_id uuid, p_viewer uuid)
 returns table(out_user_id uuid, out_started_at timestamptz)
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select distinct on (ls.user_id) ls.user_id, ls.started_at
    from lock_in_sessions ls
    join profiles lp on lp.id = ls.user_id
   where ls.circle_id = p_room_id
     and ls.status = 'active'
     and not coalesce(ls.paused, false)
     and not coalesce(lp.is_disabled, false)
     and (ls.user_id = p_viewer or coalesce(lp.show_live_status, true))
     and not exists (
       select 1 from blocked_users bu
        where (bu.blocker_id = p_viewer and bu.blocked_id = ls.user_id)
           or (bu.blocker_id = ls.user_id and bu.blocked_id = p_viewer))
   order by ls.user_id, ls.started_at;
$function$;

revoke all on function public.room_locked_in(uuid, uuid) from public, anon, authenticated;

-- ─────────────────────────── get_search_home ───────────────────────────
create or replace function public.get_search_home()
 returns jsonb
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  with me as (
    select pm.id, pm.university from profiles pm where pm.id = auth.uid()
  ),
  circles as (
    select f.id, f.name, f.emoji, f.logo_url, f.cover_url, f.created_at,
           (select count(*)::int from forest_members fm
             where fm.forest_id = f.id and fm.status = 'active') as member_count,
           st.posts_7d, st.posters_7d
      from forests f
      cross join me
      cross join lateral (
        select count(*)::int as posts_7d, count(distinct ap.user_id)::int as posters_7d
          from agora_posts ap
          join profiles pp on pp.id = ap.user_id
         where ap.forest_id = f.id
           and ap.created_at > now() - interval '7 days'
           and not coalesce(pp.is_disabled, false)
           and not exists (
             select 1 from blocked_users bu
              where (bu.blocker_id = me.id and bu.blocked_id = ap.user_id)
                 or (bu.blocker_id = ap.user_id and bu.blocked_id = me.id))
      ) st
     where f.removed_at is null
       and (f.university is null or f.university = me.university)
       and coalesce(forest_status_of(f.id, me.id), '') <> 'removed'
       and (f.visibility = 'open' or forest_status_of(f.id, me.id) = 'active')
       and (f.created_by is null or not exists (
             select 1 from blocked_users bu
              where (bu.blocker_id = me.id and bu.blocked_id = f.created_by)
                 or (bu.blocker_id = f.created_by and bu.blocked_id = me.id)))
     order by st.posters_7d desc, member_count desc, f.created_at desc
     limit 10
  ),
  rooms as (
    select g.id, g.name, g.course_code,
           (select count(*)::int from room_locked_in(g.id, me.id)) as online_count
      from groups g
      cross join me
      join profiles ow on ow.id = g.owner_id
     where (g.privacy in ('open', 'gated')
            or exists (select 1 from group_members gm where gm.group_id = g.id and gm.user_id = me.id))
       and ((me.university is not null and ow.university = me.university)
            or exists (select 1 from group_members gm where gm.group_id = g.id and gm.user_id = me.id))
       and not exists (
         select 1 from blocked_users bu
          where (bu.blocker_id = me.id and bu.blocked_id = g.owner_id)
             or (bu.blocker_id = g.owner_id and bu.blocked_id = me.id))
       -- Only rooms with a lock-in tagged to them can be live; cheap pre-filter.
       and exists (select 1 from lock_in_sessions ls where ls.circle_id = g.id and ls.status = 'active')
  ),
  live as (
    select r.* from rooms r where r.online_count > 0
     order by r.online_count desc, r.name, r.id
     limit 5
  )
  select jsonb_build_object(
    'trending_circles', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'name', c.name, 'emoji', c.emoji, 'logo_url', c.logo_url,
               'cover_url', c.cover_url, 'member_count', c.member_count,
               'posts_7d', c.posts_7d, 'posters_7d', c.posters_7d)
             order by c.posters_7d desc, c.member_count desc, c.created_at desc)
        from circles c), '[]'::jsonb),
    'live_rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'name', l.name, 'place_label', null, 'course_code', l.course_code,
               'online_count', l.online_count)
             order by l.online_count desc, l.name, l.id)
        from live l), '[]'::jsonb)
  );
$function$;

revoke all on function public.get_search_home() from public, anon;
grant execute on function public.get_search_home() to authenticated;

-- ─────────────────────────── self-checks ───────────────────────────
do $assert$
begin
  if has_function_privilege('anon', 'public.get_search_home()', 'execute')
     or not has_function_privilege('authenticated', 'public.get_search_home()', 'execute') then
    raise exception '0347: get_search_home grants are wrong';
  end if;
  if has_function_privilege('authenticated', 'public.room_locked_in(uuid, uuid)', 'execute')
     or has_function_privilege('anon', 'public.room_locked_in(uuid, uuid)', 'execute') then
    raise exception '0347: room_locked_in must be closed to clients';
  end if;
end;
$assert$;
