-- Voice messages in chats (DMs + forest rooms): the server half of the DM tray's Voice tile.
--
-- ⚠ NOT A MIGRATION YET. This lives in supabase/pending/ so no `db push` can pick it up. Per
-- MIGRATIONS.md: copy it onto the push branch as the next free number (claim the number by creating
-- the file there first), push from that one branch, then commit + push the branch in the same breath.
-- Then deploy chat-media-purge (its key regex gained `m4a` in the same change) from a clean
-- `git archive` export — `functions deploy` ships the working tree.
--
-- Why: the Voice tile was drawn "soon" because nothing on the server could hold a recording —
-- chat-media's allowed_mime_types has no audio type, and chat_freeze_attachments raises
-- "This build can't send that yet." for any kind it doesn't list.
--
-- What it does
--   1. chat-media takes audio/mp4 (expo-audio's AAC .m4a; the client always uploads with this type).
--   2. chat_freeze_attachments — a 'voice' arm: the key must be the sender's own
--      `<scope>/<room>/<you>/<uuid>.m4a` in chat-media, storage's mimetype must be audio/*, and the
--      snapshot is { mime, bytes, duration_ms? } (duration is the client's, clamped to 10 min).
--      RESTATED FROM THE LIVE prod body (pg_get_functiondef, 2026-12-15), the only change being the
--      new arm — diff prosrc before/after (a restatement from an older base silently reverts).
--   3. chat_attachments_phrase — 'Sent a voice message' (Chats list line + the DM / forest push),
--      instead of falling through to the old reward line.
--   4. chat_purge_media — queues 'voice' keys (`.m4a`) for removal when a message is deleted.
--   5. chat_voice_supported() — the probe the app asks once (chat.ts · chatVoiceSupported). It
--      exists iff this file is applied, so a build with the Voice tile lights it only then.
--
-- Same signatures throughout, so CREATE OR REPLACE keeps the existing grants.

begin;

-- 1. The bucket -----------------------------------------------------------------------------------
update storage.buckets
   set allowed_mime_types = array_append(allowed_mime_types, 'audio/mp4')
 where id = 'chat-media'
   and not ('audio/mp4' = any (allowed_mime_types));

-- 2. The freeze -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chat_freeze_attachments(p_user uuid, p_scope text, p_room_id uuid, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_out jsonb := '[]'::jsonb;
  v_el jsonb;
  v_kind text;
  v_key text;
  v_ref uuid;
  v_snap jsonb;
  v_meta jsonb;
  v_prefix text := p_scope || '/' || p_room_id::text || '/' || p_user::text || '/';
  v_videos int := 0;
begin
  if p_input is null or jsonb_typeof(p_input) <> 'array' then
    return '[]'::jsonb;
  end if;
  if jsonb_array_length(p_input) > 10 then
    raise exception 'Up to 10 attachments per message.';
  end if;

  for v_el in select value from jsonb_array_elements(p_input) loop
    v_kind := v_el->>'kind';
    v_key := nullif(v_el->>'key', '');
    v_ref := case when coalesce(v_el->>'ref_id', '') ~ '^[0-9a-f-]{36}$' then (v_el->>'ref_id')::uuid end;
    v_snap := null;

    if v_kind in ('image', 'file') then
      if v_key is null
         or left(v_key, length(v_prefix)) <> v_prefix
         or v_key !~ '^[a-z]+/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|heic|pdf|txt|md|docx)$' then
        raise exception 'That attachment is not yours to send.';
      end if;
      select o.metadata into v_meta
        from storage.objects o
       where o.bucket_id = 'chat-media' and o.name = v_key;
      if not found then
        raise exception 'That upload did not finish â€” try attaching it again.';
      end if;
      v_snap := jsonb_strip_nulls(jsonb_build_object(
        'mime', v_meta->>'mimetype',
        'bytes', (v_meta->>'size')::bigint,
        'name', case when v_kind = 'file'
                     then left(btrim(coalesce(v_el->'meta'->>'name', 'File')), 120) end,
        'width', case when v_kind = 'image' and (v_el->'meta'->>'width') ~ '^\d{1,5}$'
                      then (v_el->'meta'->>'width')::int end,
        'height', case when v_kind = 'image' and (v_el->'meta'->>'height') ~ '^\d{1,5}$'
                       then (v_el->'meta'->>'height')::int end
      ));
      if v_kind = 'image' and coalesce(v_snap->>'mime', '') not like 'image/%' then
        raise exception 'That photo is not an image.';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'kind', v_kind, 'ref_id', null, 'key', v_key, 'snapshot', v_snap));

    elsif v_kind = 'voice' then
      -- A recorded voice message: one chat-media object, the sender's own, AAC in an .m4a. Same key
      -- rules as image/file; mime and size are storage's, only the length is the client's (clamped).
      if v_key is null
         or left(v_key, length(v_prefix)) <> v_prefix
         or v_key !~ '^[a-z]+/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.m4a$' then
        raise exception 'That voice message is not yours to send.';
      end if;
      select o.metadata into v_meta
        from storage.objects o
       where o.bucket_id = 'chat-media' and o.name = v_key;
      if not found then
        raise exception 'That upload did not finish — try recording it again.';
      end if;
      if coalesce(v_meta->>'mimetype', '') not like 'audio/%' then
        raise exception 'That voice message is not audio.';
      end if;
      v_snap := jsonb_strip_nulls(jsonb_build_object(
        'mime', v_meta->>'mimetype',
        'bytes', (v_meta->>'size')::bigint,
        'duration_ms', case when (v_el->'meta'->>'duration_ms') ~ '^\d{1,7}$'
                            then least((v_el->'meta'->>'duration_ms')::int, 600000) end
      ));
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'kind', 'voice', 'ref_id', null, 'key', v_key, 'snapshot', v_snap));

    elsif v_kind = 'video' then
      -- 0279's ledger is the only source of truth: a key it issued to THIS sender that no post and
      -- no message has claimed. The facts are the ledger's, never the client's. chat_send claims
      -- the row once the message exists; that UPDATE re-checks both nulls, which settles a race.
      v_videos := v_videos + 1;
      if v_videos > 1 then
        raise exception 'One video per message.';
      end if;
      select jsonb_build_object(
        'video_key', u.video_key, 'poster_key', u.poster_key,
        'duration_s', u.duration_s, 'width', u.width, 'height', u.height
      ) into v_snap
        from agora_video_uploads u
       where u.video_key = v_key and u.user_id = p_user
         and u.post_id is null and u.chat_message_id is null;
      if v_snap is null then
        raise exception 'That video is already sent, or is not yours.';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'kind', 'video', 'ref_id', null, 'key', v_key, 'snapshot', v_snap));

    elsif v_kind = 'anthem' then
      select jsonb_build_object('title', pi.anthem->>'title', 'artist', pi.anthem->>'artist',
                                'url', pi.anthem->>'url')
        into v_snap
        from profile_identity pi
       where pi.user_id = p_user and nullif(btrim(coalesce(pi.anthem->>'title', '')), '') is not null;
      if v_snap is null then
        raise exception 'Set your anthem on your identity card first.';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'kind', 'anthem', 'ref_id', null, 'key', null, 'snapshot', jsonb_strip_nulls(v_snap)));

    elsif v_kind in ('lockin', 'milestone', 'rank', 'streak', 'pass', 'cosmetic', 'pr') then
      v_snap := agora_attachment_snapshot(p_user, v_kind, v_ref, v_key);
      if v_snap is null then
        raise exception 'That % is not yours to share.', case when v_kind = 'lockin' then 'session' else 'reward' end;
      end if;
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'kind', v_kind, 'ref_id', v_ref, 'key', v_key, 'snapshot', v_snap));

    else
      raise exception 'This build can''t send that yet.';
    end if;
  end loop;

  return v_out;
end;
$function$;

-- 3. The phrase ----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chat_attachments_phrase(p_attachments jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when p_attachments is null or jsonb_typeof(p_attachments) <> 'array'
         or jsonb_array_length(p_attachments) = 0 then null
    when p_attachments->0->>'kind' = 'image' then
      case when jsonb_array_length(p_attachments) > 1 then 'Sent photos' else 'Sent a photo' end
    when p_attachments->0->>'kind' = 'file' then 'Sent a file'
    when p_attachments->0->>'kind' = 'video' then 'Sent a video'
    when p_attachments->0->>'kind' = 'voice' then 'Sent a voice message'
    when p_attachments->0->>'kind' = 'lockin' then 'Shared a session'
    when p_attachments->0->>'kind' = 'anthem' then 'Shared their anthem'
    else 'Shared a win'
  end;
$function$;

-- 4. The purge -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.chat_purge_media(p_attachments jsonb, p_sender uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into chat_media_purges (object_key)
  select a.value->>'key'
    from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) a
   where a.value->>'kind' in ('image', 'file', 'voice')
     -- Only the chat-media key shape chat_freeze_attachments admits...
     and a.value->>'key' ~ '^(dm|forest)/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|heic|pdf|txt|md|docx|m4a)$'
     -- ...and only ever the sender's own segment: a forged key in the jsonb cannot aim this at
     -- anyone else's file.
     and split_part(a.value->>'key', '/', 3) = p_sender::text;
end;
$function$;

-- 5. The probe ------------------------------------------------------------------------------------
create or replace function public.chat_voice_supported()
returns boolean
language sql
immutable
as $function$
  select true;
$function$;

revoke all on function public.chat_voice_supported() from public, anon;
grant execute on function public.chat_voice_supported() to authenticated;

-- Verify ------------------------------------------------------------------------------------------
do $verify$
begin
  if not exists (select 1 from storage.buckets where id = 'chat-media' and 'audio/mp4' = any (allowed_mime_types)) then
    raise exception 'chat-media does not list audio/mp4';
  end if;
  -- Positive control first: the image arm must still be there, so the restatement didn't lose it.
  if (select prosrc from pg_proc where oid = 'public.chat_freeze_attachments(uuid, text, uuid, jsonb)'::regprocedure)
     !~ 'v_kind in \(''image'', ''file''\)' then
    raise exception 'chat_freeze_attachments lost its image/file arm';
  end if;
  if (select prosrc from pg_proc where oid = 'public.chat_freeze_attachments(uuid, text, uuid, jsonb)'::regprocedure)
     !~ 'v_kind = ''voice''' then
    raise exception 'chat_freeze_attachments has no voice arm';
  end if;
  if public.chat_attachments_phrase('[{"kind":"image"}]'::jsonb) is distinct from 'Sent a photo' then
    raise exception 'chat_attachments_phrase image control failed';
  end if;
  if public.chat_attachments_phrase('[{"kind":"voice"}]'::jsonb) is distinct from 'Sent a voice message' then
    raise exception 'chat_attachments_phrase has no voice line';
  end if;
  if (select prosrc from pg_proc where oid = 'public.chat_purge_media(jsonb, uuid)'::regprocedure) !~ 'm4a' then
    raise exception 'chat_purge_media does not purge voice keys';
  end if;
  if not public.chat_voice_supported() then
    raise exception 'chat_voice_supported is not true';
  end if;
end;
$verify$;

commit;
