-- 0333 · "Where u at?" ping + "{you} is coming" (spec 23 §1 Join, §4).
--
-- ping_where_at(recipient): a DM card (dm_messages.kind 'where_at') + a push. The recipient's card
--   offers "Share for 1 hr" (share_live_location_with(sender, 60), already shipped) and "Not now".
--   1 per sender→recipient per 30 min, read off notification_events like nudge_to_lock_in does;
--   a repeat is reported ('rate_limited'), not raised.
-- notify_friend_coming(friend, place): the Join button. A push to the friend whose lock-in you are
--   joining. 1 per pair per 10 min.
--
-- Installed builds: the DM screen renders NOTHING for a kind it doesn't know (dm/[friendId].tsx), and
-- the body 'Where u at?' is what a thread preview shows. The new notification types fall to the
-- 'friends_social' category and push by default (notification_category / notification_push_default
-- are deliberately not restated).

begin;

alter table public.dm_messages drop constraint dm_messages_kind_check;
alter table public.dm_messages add constraint dm_messages_kind_check
  check (kind = any (array['text', 'challenge', 'invite', 'cheer', 'media', 'where_at']));

create or replace function public.ping_where_at(p_recipient uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_sender text;
  v_thread uuid;
begin
  if v_me is null then raise exception 'Not signed in.' using errcode = '42501'; end if;
  if p_recipient is null or p_recipient = v_me then raise exception 'Pick a friend to ask.' using errcode = '22023'; end if;

  -- Same generic refusal for a non-friend and a block: "you were blocked" is itself information.
  if is_blocked_either_way(p_recipient) or not exists (
    select 1 from friend_requests fr
     where fr.status = 'accepted'
       and ((fr.requester_id = v_me and fr.recipient_id = p_recipient)
         or (fr.requester_id = p_recipient and fr.recipient_id = v_me))
  ) then
    raise exception 'You can only ask friends.' using errcode = '42501';
  end if;
  if exists (select 1 from profiles p where p.id = v_me and coalesce(p.is_disabled, false)) then
    raise exception 'Your account is disabled.' using errcode = '42501';
  end if;

  if exists (
    select 1 from notification_events ne
     where ne.user_id = p_recipient and ne.actor_id = v_me and ne.type = 'where_at'
       and ne.created_at > now() - interval '30 minutes'
  ) then
    return 'rate_limited';
  end if;

  v_thread := dm_open_thread(p_recipient);

  insert into dm_messages (thread_id, sender_id, body, kind)
  values (v_thread, v_me, 'Where u at?', 'where_at');

  update dm_threads t
     set last_message_at = now(),
         a_last_read_at = case when t.user_a = v_me then now() else t.a_last_read_at end,
         b_last_read_at = case when t.user_b = v_me then now() else t.b_last_read_at end
   where t.id = v_thread;

  select display_name into v_sender from profiles where id = v_me;

  perform notify_event(
    array[p_recipient],
    'where_at',
    coalesce(v_sender, 'A friend'),
    'Where u at? Tap to share your location for an hour.',
    v_me, v_thread,
    '/dm/[friendId]', jsonb_build_object('friendId', v_me::text),
    null, 'circle',
    jsonb_build_object('type', 'where_at', 'thread_id', v_thread, 'from_user_id', v_me)
  );

  return 'sent';
end;
$function$;

create or replace function public.notify_friend_coming(p_friend uuid, p_place uuid default null)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_sender text;
  v_place text;
begin
  if v_me is null then raise exception 'Not signed in.' using errcode = '42501'; end if;
  if p_friend is null or p_friend = v_me then raise exception 'Pick a friend.' using errcode = '22023'; end if;
  if is_blocked_either_way(p_friend) or not is_friend_of(p_friend) then
    raise exception 'You can only join friends.' using errcode = '42501';
  end if;

  if exists (
    select 1 from notification_events ne
     where ne.user_id = p_friend and ne.actor_id = v_me and ne.type = 'friend_coming'
       and ne.created_at > now() - interval '10 minutes'
  ) then
    return 'rate_limited';
  end if;

  select display_name into v_sender from profiles where id = v_me;
  select cp.name into v_place from campus_places cp where cp.id = p_place;

  perform notify_event(
    array[p_friend],
    'friend_coming',
    coalesce(v_sender, 'A friend') || ' is coming',
    case when v_place is not null then 'On the way to ' || v_place || ' to lock in with you.'
         else 'On the way to lock in with you.' end,
    v_me, p_place,
    '/map', jsonb_build_object('friend', v_me::text),
    null, 'circle',
    jsonb_build_object('type', 'friend_coming', 'from_user_id', v_me, 'place_id', p_place)
  );
  return 'sent';
end;
$function$;

revoke all on function public.ping_where_at(uuid) from public, anon;
grant execute on function public.ping_where_at(uuid) to authenticated;
revoke all on function public.notify_friend_coming(uuid, uuid) from public, anon;
grant execute on function public.notify_friend_coming(uuid, uuid) to authenticated;

do $verify$
begin
  if has_function_privilege('anon', 'public.ping_where_at(uuid)', 'execute')
     or has_function_privilege('anon', 'public.notify_friend_coming(uuid,uuid)', 'execute') then
    raise exception '0333: anon can execute a new function';
  end if;
  if not has_function_privilege('authenticated', 'public.ping_where_at(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.notify_friend_coming(uuid,uuid)', 'execute') then
    raise exception '0333: authenticated cannot execute a new function';
  end if;
  if pg_get_constraintdef((select oid from pg_constraint where conname = 'dm_messages_kind_check'
                            and conrelid = 'public.dm_messages'::regclass)) not like '%where_at%' then
    raise exception '0333: dm_messages kind check lacks where_at';
  end if;
end
$verify$;

commit;
