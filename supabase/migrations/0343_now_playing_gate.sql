-- 0343 · spec 24 #6b — "Listening now" expires after 2 minutes without an update.
--
-- Audit of the live now-playing path (read-only, prod, 2026-12-17):
--   • friends only + toggle: friend_activity (0323) returns now_playing only for a mutual friend
--     (is_friend_of), never across a block (is_blocked_either_way), never for a disabled account,
--     only while profiles.show_now_playing is on and they have the app open or are locked in.
--     claim_now_playing_refresh applies the same gates before any Spotify read. OK.
--   • spotify_now_playing_cache: RLS on, no policies, no client grants (service_role only). Turning
--     the switch off or disconnecting deletes the row (spotify_now_playing_cache_forget). OK.
--   • polling cap: one Spotify read per friend per 60 s however many viewers (claim gate), and
--     _shared/spotify.ts caps every grant at 120 reads/hour (= one per 30 s). The client polls every
--     60 s, only while focused and foregrounded. Within the spec's "at most every 30 s". OK.
--   • profiles.show_now_playing defaults to FALSE already; 0 of 61 profiles have it on and 0 have a
--     Spotify connection. No default change and no backfill needed.
--   • GAP: friend_activity trusted a cached song for 3 minutes after the last good read; the spec
--     says 2. Fixed here, nothing else in the function changes.
--
-- Restated verbatim from the live definition (pg_get_functiondef, 2026-12-17) with only the
-- interval changed. Same signature and RETURNS TABLE → CREATE OR REPLACE keeps the grants;
-- restated anyway.
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

create or replace function public.friend_activity(p_ids uuid[])
 returns table(user_id uuid, online boolean, last_active_bucket text, now_playing jsonb)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with me as (
    select p.id, p.show_online
      from profiles p
     where p.id = auth.uid()
  ),
  req as (
    select distinct r.id
      from unnest(p_ids[1:200]) as r(id)
     where r.id is not null
  ),
  fr as (
    select t.id,
           (me.show_online and t.show_online) as visible,
           t.show_now_playing,
           up.last_seen_at,
           coalesce(up.last_seen_at > now() - interval '5 minutes', false) as app_open
      from req
      join profiles t on t.id = req.id
      cross join me
      left join user_presence up on up.user_id = t.id
     where t.id <> me.id
       and not coalesce(t.is_disabled, false)
       and is_friend_of(t.id)
       and not is_blocked_either_way(t.id)
  )
  select fr.id,
         fr.visible and fr.app_open,
         case
           when not fr.visible or fr.app_open or fr.last_seen_at is null then null
           when now() - fr.last_seen_at < interval '15 minutes' then '5m ago'
           when now() - fr.last_seen_at < interval '30 minutes' then '15m ago'
           when now() - fr.last_seen_at < interval '1 hour'     then '30m ago'
           when now() - fr.last_seen_at < interval '24 hours'
             then floor(extract(epoch from now() - fr.last_seen_at) / 3600)::int || 'h ago'
           when now() - fr.last_seen_at < interval '48 hours'   then 'yesterday'
           when now() - fr.last_seen_at < interval '7 days'
             then floor(extract(epoch from now() - fr.last_seen_at) / 86400)::int || 'd ago'
           else 'a while ago'
         end,
         case when fr.show_now_playing
                   and (fr.app_open
                        or exists (select 1 from lock_in_sessions s
                                    where s.user_id = fr.id and s.status = 'active'))
              then (select jsonb_build_object('title', c.title, 'artist', c.artist,
                                              'art_url', c.art_url, 'spotify_url', c.spotify_url)
                      from spotify_now_playing_cache c
                     where c.user_id = fr.id
                       and c.title is not null
                       and c.read_at > now() - interval '2 minutes')
         end
    from fr;
$function$;

revoke all on function public.friend_activity(uuid[]) from public, anon;
grant execute on function public.friend_activity(uuid[]) to authenticated;

-- ── verify ────────────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_src text := (select prosrc from pg_proc where oid = 'public.friend_activity(uuid[])'::regprocedure);
begin
  if v_src !~ 'read_at > now\(\) - interval ''2 minutes''' then
    raise exception '0343: friend_activity now_playing is not on a 2-minute expiry';
  end if;
  if v_src !~ 'show_now_playing' or v_src !~ 'is_friend_of' or v_src !~ 'is_blocked_either_way' then
    raise exception '0343: friend_activity lost a visibility gate';
  end if;
  if has_function_privilege('anon', 'public.friend_activity(uuid[])', 'execute')
     or not has_function_privilege('authenticated', 'public.friend_activity(uuid[])', 'execute') then
    raise exception '0343: friend_activity grants are wrong';
  end if;
end;
$$;
