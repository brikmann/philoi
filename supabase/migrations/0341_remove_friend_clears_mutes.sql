-- 0341 · spec 24 #13 — removing a friend also clears the arrival-alert mutes between you.
--
-- Mock H: "Removal deletes the friendship both ways, ends any active location_shares between the
-- two immediately, clears mutes, and leaves the DMs intact. No notification is sent."
--
-- remove_friend (0337) already did the first two. This restates it from the LIVE definition
-- (pg_get_functiondef on prod, 2026-12-17) and adds one delete: friend_alert_mutes (0334, the
-- per-friend "Mute arrival alerts") in BOTH directions, so a later re-add through a normal friend
-- request starts clean instead of silently inheriting an old mute. DM rows, DM mutes and chat
-- history are untouched ("Your DMs stay"). Still sends nothing to the other person.
--
-- Same signature and return type → CREATE OR REPLACE keeps the grants; restated anyway.
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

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

  -- 0341: arrival-alert mutes either way end with the friendship.
  delete from friend_alert_mutes m
  where (m.user_id = v_me and m.friend_id = p_friend)
     or (m.user_id = p_friend and m.friend_id = v_me);

  return v_n > 0;
end;
$function$;

revoke all on function public.remove_friend(uuid) from public, anon;
grant execute on function public.remove_friend(uuid) to authenticated;

-- ── verify ────────────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_src text := (select prosrc from pg_proc where oid = 'public.remove_friend(uuid)'::regprocedure);
begin
  if v_src !~ 'delete from friend_alert_mutes' then
    raise exception '0341: remove_friend does not clear friend_alert_mutes';
  end if;
  if v_src !~ 'delete from location_shares' or v_src !~ 'delete from friend_requests' then
    raise exception '0341: remove_friend lost a 0337 delete';
  end if;
  if has_function_privilege('anon', 'public.remove_friend(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.remove_friend(uuid)', 'execute') then
    raise exception '0341: remove_friend grants are wrong';
  end if;
end;
$$;
