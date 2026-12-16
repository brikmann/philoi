-- 0337 · spec 24 N3 — blocks leave the friends list on both sides, and friends can be removed.
--
-- 1. get_my_friends drops anyone blocked either way (the helper every location function uses).
--    Same signature, so CREATE OR REPLACE keeps its grants.
-- 2. remove_friend(p_friend): deletes the accepted friend_requests row between me and them. There
--    was no unfriend anywhere. Everything friend-gated (map, live location, friend activity) keys
--    off is_friend_of / accepted friend_requests, so it stops with the row. Either side can call
--    it; they aren't told. Returns whether a friendship was removed.

CREATE OR REPLACE FUNCTION public.get_my_friends()
 RETURNS TABLE(friend_id uuid, display_name text, avatar_url text, tier text, division integer, current_streak integer, last_lockin_at timestamp with time zone, shared_circle_id uuid, shared_circle_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with fr as (
    select case when requester_id = auth.uid() then recipient_id else requester_id end as uid
    from friend_requests
    where status = 'accepted' and (requester_id = auth.uid() or recipient_id = auth.uid())
  )
  select
    p.id as friend_id,
    p.display_name,
    p.avatar_url,
    -- 0217 · a friend on Private keeps their row; only the rank goes.
    case when vis.ok then r.tier end,
    case when vis.ok then r.division end,
    p.current_streak,
    (
      select max(ci.created_at)
      from check_ins ci
      where ci.user_id = p.id and ci.duration_seconds > 0 and ci.removed_at is null
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only
    ) as last_lockin_at,
    shared.circle_id as shared_circle_id,
    shared.circle_name as shared_circle_name
  from fr
  join profiles p on p.id = fr.uid
  -- 0337 · a block either way drops the row for BOTH people (the blocker's client filtered its own
  -- list since 1066d3f, but the blocked person still saw the blocker; spec 24 N3).
  -- Not a WHERE: the lateral joins below follow, so it rides on the join.
  and not is_blocked_either_way(p.id)
  -- 0225 · the badge is the seasonal seat; order/score stay lifetime.
  cross join lateral rank_tier_for_score(live_rank_xp(p.id)) r
  cross join lateral (select can_see_rank(auth.uid(), p.id) as ok) vis
  left join lateral (
    select g.id as circle_id, g.name as circle_name
    from group_members gm1
    join group_members gm2 on gm2.group_id = gm1.group_id and gm2.user_id = p.id
    join groups g on g.id = gm1.group_id
    where gm1.user_id = auth.uid()
    limit 1
  ) shared on true
  order by p.display_name;
$function$;

create or replace function public.remove_friend(p_friend uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_n int;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_friend is null or p_friend = v_me then
    return false;
  end if;

  delete from friend_requests
  where status = 'accepted'
    and ((requester_id = v_me and recipient_id = p_friend)
      or (requester_id = p_friend and recipient_id = v_me));
  get diagnostics v_n = row_count;

  -- A live-location share either way would otherwise outlive the friendship until it expires.
  delete from location_shares
  where (owner_id = v_me and viewer_id = p_friend)
     or (owner_id = p_friend and viewer_id = v_me);

  return v_n > 0;
end;
$function$;

revoke all on function public.remove_friend(uuid) from public, anon;
grant execute on function public.remove_friend(uuid) to authenticated;
