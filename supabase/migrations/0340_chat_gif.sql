-- 0340 · spec 24 §8 — GIFs in chats: the pushes say "Sent a GIF", not a GIPHY link.
--
-- A GIF travels as a TEXT body, in DMs (dm_messages) and campfires (messages) alike — no new kind,
-- no new column, no check-constraint change (see src/lib/giphy.ts for why):
--
--   Sent a GIF
--   https://media.giphy.com/media/<id>/<file>.gif#<w>x<h>
--
-- Every push that previews a message body passed it through as-is, so a recipient with previews on
-- would see the CDN link under "Sent a GIF". This adds one helper that maps a GIF body to its first
-- line and threads it through the three preview sites. Nothing else in those functions changes.
--
-- The three bodies below are the LIVE definitions (pg_get_functiondef, read 2026-12-17), each with
-- exactly one change, marked "0340". Same signatures and return types, so CREATE OR REPLACE keeps
-- their grants (dm_notify / forest_chat_notify stay revoked from every client role).
--   · dm_notify            — DMs (chat_send + dm_send both call it with the body).
--   · forest_chat_notify   — forest rooms (chat_send).
--   · notify_message_batches — the campfire's batched "chat_batch" push (cron).

-- ─────────────────────────── the helper ───────────────────────────

create or replace function public.chat_preview_text(p_body text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select case
    when p_body ~ '^Sent a GIF\nhttps://media\.giphy\.com/media/' then 'Sent a GIF'
    else p_body
  end;
$$;

revoke all on function public.chat_preview_text(text) from public, anon;
grant execute on function public.chat_preview_text(text) to authenticated;

-- ─────────────────────────── dm_notify ───────────────────────────

CREATE OR REPLACE FUNCTION public.dm_notify(p_thread_id uuid, p_sender uuid, p_other uuid, p_preview text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pending int;
  v_sender text;
  v_previews boolean;
begin
  if exists (select 1 from chat_reads cr
              where cr.scope = 'dm' and cr.room_id = p_thread_id and cr.user_id = p_other and cr.muted) then
    return;
  end if;

  select count(*) into v_pending
  from notification_events ne
  where ne.user_id = p_other
    and ne.type = 'dm_received'
    and ne.target_id = p_thread_id
    and ne.created_at > coalesce(
      (select case when t.user_a = p_other then t.a_last_read_at else t.b_last_read_at end
         from dm_threads t where t.id = p_thread_id),
      '-infinity'::timestamptz
    );
  if v_pending > 0 then return; end if;

  select display_name into v_sender from profiles where id = p_sender;
  select coalesce(p.show_message_previews, false) into v_previews from profiles p where p.id = p_other;

  perform notify_event(
    array[p_other],
    'dm_received',
    coalesce(v_sender, 'A friend'),
    -- 0340: a GIF body previews as "Sent a GIF".
    case when v_previews then left(chat_preview_text(p_preview), 140) else 'Sent you a message' end,
    p_sender, p_thread_id,
    '/dm/[friendId]', jsonb_build_object('friendId', p_sender::text),
    null, 'circle',
    jsonb_build_object('thread_id', p_thread_id)
  );
end;
$function$;

-- ─────────────────────────── forest_chat_notify ───────────────────────────

CREATE OR REPLACE FUNCTION public.forest_chat_notify(p_forest_id uuid, p_sender uuid, p_preview text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_forest text;
  v_sender text;
  v_on uuid[];
  v_off uuid[];
begin
  select f.name into v_forest from forests f where f.id = p_forest_id;
  select p.display_name into v_sender from profiles p where p.id = p_sender;

  with targets as (
    select fm.user_id, coalesce(p.show_message_previews, false) as previews
      from forest_members fm
      join profiles p on p.id = fm.user_id
      left join chat_reads cr
        on cr.scope = 'forest' and cr.room_id = p_forest_id and cr.user_id = fm.user_id
     where fm.forest_id = p_forest_id
       and fm.status = 'active'
       and fm.user_id <> p_sender
       and not coalesce(cr.muted, false)
       -- Called inside chat_send, so auth.uid() is the sender: this is "blocked with the sender".
       and not is_blocked_either_way(fm.user_id)
       and not exists (
         select 1 from notification_events ne
          where ne.user_id = fm.user_id
            and ne.type = 'forest_message'
            and ne.target_id = p_forest_id
            and ne.created_at > coalesce(cr.last_read_at, fm.joined_at)
       )
  )
  select coalesce(array_agg(user_id) filter (where previews), '{}'),
         coalesce(array_agg(user_id) filter (where not previews), '{}')
    into v_on, v_off
    from targets;

  -- '/forest/[id]' rather than the new chat route: an installed build has no chat screen to land
  -- on, and the forest page is the next best place. A new build reads `open=chat` and goes on in.
  if array_length(v_on, 1) is not null then
    perform notify_event(v_on, 'forest_message', coalesce(v_forest, 'Your forest'),
      -- 0340: a GIF body previews as "Sent a GIF".
      coalesce(v_sender, 'Someone') || ': ' || left(chat_preview_text(p_preview), 120),
      p_sender, p_forest_id, '/forest/[id]',
      jsonb_build_object('id', p_forest_id::text, 'open', 'chat'), null, 'circle', '{}'::jsonb);
  end if;
  if array_length(v_off, 1) is not null then
    perform notify_event(v_off, 'forest_message', coalesce(v_forest, 'Your forest'),
      'New message from ' || coalesce(v_sender, 'someone'),
      p_sender, p_forest_id, '/forest/[id]',
      jsonb_build_object('id', p_forest_id::text, 'open', 'chat'), null, 'circle', '{}'::jsonb);
  end if;
end;
$function$;

-- ─────────────────────────── notify_message_batches ───────────────────────────

CREATE OR REPLACE FUNCTION public.notify_message_batches()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_body text;
begin
  for r in
    select
      gm.group_id,
      gm.user_id,
      g.name as group_name,
      p.show_message_previews,
      coalesce(mns.last_notified_at, gm.joined_at) as since,
      count(m.id) as new_count,
      (array_agg(m.body order by m.created_at desc))[1] as latest_body
    from group_members gm
    join groups g on g.id = gm.group_id
    join profiles p on p.id = gm.user_id
    left join message_notify_state mns on mns.group_id = gm.group_id and mns.user_id = gm.user_id
    join messages m on m.group_id = gm.group_id
      and m.user_id <> gm.user_id
      and m.deleted_at is null
      and m.created_at > coalesce(mns.last_notified_at, gm.joined_at)
    where gm.chat_muted = false
    group by gm.group_id, gm.user_id, g.name, p.show_message_previews, mns.last_notified_at, gm.joined_at
  loop
    v_body := case
      -- 0340: a GIF body previews as "Sent a GIF".
      when r.new_count = 1 and r.show_message_previews then chat_preview_text(r.latest_body)
      when r.new_count = 1 then 'New message'
      else r.new_count || ' new messages'
    end;

    perform notify_push(
      array[r.user_id],
      r.group_name,
      v_body,
      jsonb_build_object('type', 'chat_batch', 'group_id', r.group_id),
      'messages'
    );

    insert into message_notify_state (group_id, user_id, last_notified_at)
    values (r.group_id, r.user_id, now())
    on conflict (group_id, user_id) do update set last_notified_at = excluded.last_notified_at;
  end loop;
end;
$function$;

-- ─────────────────────────── verify ───────────────────────────

do $$
begin
  if public.chat_preview_text(E'Sent a GIF\nhttps://media.giphy.com/media/abc123/giphy.gif#480x270') <> 'Sent a GIF' then
    raise exception '0340: a GIF body did not preview as "Sent a GIF"';
  end if;
  -- Positive control: an ordinary body (even one that mentions GIFs) passes through untouched.
  if public.chat_preview_text('Sent a GIF yesterday, did you see it') <> 'Sent a GIF yesterday, did you see it' then
    raise exception '0340: an ordinary body was rewritten';
  end if;
  if public.chat_preview_text(null) is not null then
    raise exception '0340: a null body stopped being null';
  end if;
  if (select prosrc from pg_proc where oid = 'public.dm_notify(uuid, uuid, uuid, text)'::regprocedure) !~ 'chat_preview_text\(p_preview\)'
     or (select prosrc from pg_proc where oid = 'public.forest_chat_notify(uuid, uuid, text)'::regprocedure) !~ 'chat_preview_text\(p_preview\)'
     or (select prosrc from pg_proc where oid = 'public.notify_message_batches()'::regprocedure) !~ 'chat_preview_text\(r\.latest_body\)' then
    raise exception '0340: a preview site is not using chat_preview_text';
  end if;
end;
$$;
