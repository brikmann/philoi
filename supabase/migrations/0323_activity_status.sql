-- 0323 — Activity status: the friends-only online dot + the "listening" note (CORE-1 §F, mocks 34–37).
--
-- WHAT A FRIEND CAN LEARN, AND NOTHING MORE
--   friend_activity(p_ids uuid[]) returns, for each MUTUAL friend among p_ids (cap 200; never
--   yourself, never a blocked pair, never a disabled account), exactly three things:
--     online              the friend's app was open in the last 5 minutes
--     last_active_bucket  '5m ago' / '15m ago' / '30m ago' / '3h ago' / 'yesterday' / '4d ago' /
--                         'a while ago' — never a timestamp
--     now_playing         {title, artist, art_url, spotify_url} — or null
--   A non-friend id comes back as NO ROW, not as an "offline" row, so the shape of the answer
--   does not reveal who is a friend of whom beyond what the caller already knows.
--
-- RECIPROCAL ONLINE (profiles.show_online, default true — mock 37, "the Instagram rule")
--   Caller's show_online off  -> online = false and bucket = null for EVERYONE.
--   Friend's show_online off  -> that friend is always online = false, bucket = null.
--
-- LISTENING (profiles.show_now_playing, default false — the SAME column §E's Spotify screen
--   "On my profile while I'm listening" writes). now_playing is non-null only when:
--     · the friend's show_now_playing is on,
--     · the friend's Philoi app is open (heartbeat in the last 5 minutes) or they are locked in —
--       mock 27: "Philoi checks what's playing only while the app is open or you're locked in",
--     · and a Spotify read in the last 3 minutes said something is playing.
--   It does not depend on show_online (two independent switches, mock 37), and it is not
--   reciprocal: the brief makes only online status reciprocal.
--
-- WHERE THE TIMESTAMP LIVES — NOT ON PROFILES
--   The brief names `profiles.last_active_at`. 0262 already moved the heartbeat OFF profiles,
--   because profiles is readable by anyone ("profiles: read any" using (true) + table-level SELECT
--   to anon AND authenticated), so any column there is an exact last-seen time for the whole
--   internet, and a column-level REVOKE is ignored while the table grant stands. So there is no
--   profiles.last_active_at. The one timestamp is user_presence.last_seen_at (0262: RLS on, no
--   policies, no client grants), written by the EXISTING heartbeat touch_presence() — the
--   PresenceHeartbeat component already fires it on foreground and every 60s while foregrounded,
--   never in the background. That is the brief's touch_active(); a second heartbeat RPC writing
--   the same row would be duplication, so none is added. It is one row per user, overwritten in
--   place: no history.
--
--   The two new booleans DO go on profiles: they are preferences, not activity, exactly like the
--   show_live_status / show_last_active flags already there, and settings reads them with the
--   profile row.
--
-- THE SPOTIFY READ (60-second cache, one row per user, overwritten — not history)
--   SQL cannot call Spotify. The friend-activity edge function does, with the FRIEND's stored
--   grant (spotify_connections, 0194), and parks the answer in spotify_now_playing_cache:
--     1. friend-activity asks claim_now_playing_refresh(viewer, ids) — service role only — which
--        returns the eligible friends whose row is older than 60s and stamps them claimed in the
--        same statement, so concurrent viewers never double-read one friend's Spotify.
--     2. It calls _shared/spotify.ts getNowPlaying() for each claimed friend and writes back the
--        four display fields (or nulls for "nothing playing").
--     3. It returns friend_activity(ids) as the CALLER (JWT), so every gate above is applied in
--        one place — this function — whether the client goes through the edge function or calls
--        the RPC directly.
--   The cache row is deleted when the owner turns show_now_playing off or disconnects Spotify
--   (triggers below), and claim_* purges rows idle for 10 minutes. No track is ever kept past that.
--
-- PRIVILEGES
--   friend_activity          authenticated only (revoked from public, anon)
--   claim_now_playing_refresh service_role only — it takes the viewer as an argument, so a client
--                            must never call it; revoked from public, anon AND authenticated.
--   spotify_now_playing_cache RLS on, no policies, no client grants.

-- ─────────────────────────── 1 · the two switches ───────────────────────────

alter table public.profiles add column if not exists show_online boolean not null default true;
alter table public.profiles add column if not exists show_now_playing boolean not null default false;

comment on column public.profiles.show_online is
  '0323. Friends see a green dot when you are on Philoi. Reciprocal: off also hides everyone else''s from you.';
comment on column public.profiles.show_now_playing is
  '0323. Friends see a music note while Spotify is playing. Off by default. Same switch as Spotify → "On my profile while I''m listening" (§E).';

-- ─────────────────────────── 2 · the 60s cache ───────────────────────────

create table if not exists public.spotify_now_playing_cache (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  -- Last attempt (claim). Gates the 60s refresh.
  fetched_at  timestamptz not null default now(),
  -- Last SUCCESSFUL Spotify answer. A transient failure (rate limit, outage) leaves the previous
  -- answer in place, and friend_activity stops trusting it 3 minutes after this.
  read_at     timestamptz,
  title       text,
  artist      text,
  art_url     text,
  spotify_url text
);

comment on table public.spotify_now_playing_cache is
  '0323. One row per user, overwritten: what Spotify said was playing at the last read (60s cache). Not history. Read only through friend_activity.';

alter table public.spotify_now_playing_cache enable row level security;
revoke all on public.spotify_now_playing_cache from public, anon, authenticated;
grant select, insert, update, delete on public.spotify_now_playing_cache to service_role;

-- Owner turns the note off, or disconnects Spotify: the cached track goes with it.
create or replace function public.spotify_now_playing_cache_forget()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_table_name = 'profiles' then
    if new.show_now_playing is distinct from true then
      delete from spotify_now_playing_cache c where c.user_id = new.id;
    end if;
    return new;
  end if;
  delete from spotify_now_playing_cache c where c.user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.spotify_now_playing_cache_forget() from public, anon, authenticated;

drop trigger if exists profiles_now_playing_off on public.profiles;
create trigger profiles_now_playing_off
  after update of show_now_playing on public.profiles
  for each row
  when (old.show_now_playing is distinct from new.show_now_playing and new.show_now_playing is not true)
  execute function public.spotify_now_playing_cache_forget();

drop trigger if exists spotify_connection_gone on public.spotify_connections;
create trigger spotify_connection_gone
  after delete on public.spotify_connections
  for each row
  execute function public.spotify_now_playing_cache_forget();

-- ─────────────────────────── 3 · friend_activity ───────────────────────────

drop function if exists public.friend_activity(uuid[]);
create function public.friend_activity(p_ids uuid[])
returns table(user_id uuid, online boolean, last_active_bucket text, now_playing jsonb)
language sql
stable
security definer
set search_path = public
as $$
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
                       and c.read_at > now() - interval '3 minutes')
         end
    from fr;
$$;

revoke all on function public.friend_activity(uuid[]) from public, anon;
grant execute on function public.friend_activity(uuid[]) to authenticated;

-- ─────────────────────────── 4 · the refresh claim (service role only) ───────────────────────────
-- Returns the friends of p_viewer (among p_ids) whose note COULD show — switch on, Spotify
-- connected, app open or locked in, not blocked, mutual — and whose cache is older than 60s,
-- stamping fetched_at = now() in the same statement so a concurrent caller skips them.

drop function if exists public.claim_now_playing_refresh(uuid, uuid[]);
create function public.claim_now_playing_refresh(p_viewer uuid, p_ids uuid[])
returns table(user_id uuid)
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Nothing about anyone's listening outlives 10 idle minutes.
  delete from spotify_now_playing_cache c where c.fetched_at < now() - interval '10 minutes';

  return query
  with eligible as (
    select t.id
      from (select distinct r.id from unnest(p_ids[1:200]) as r(id) where r.id is not null) req
      join profiles t on t.id = req.id
      join spotify_connections sc on sc.user_id = t.id
      left join user_presence up on up.user_id = t.id
     where p_viewer is not null
       and t.id <> p_viewer
       and t.show_now_playing
       and not coalesce(t.is_disabled, false)
       and are_friends(p_viewer, t.id)
       and not exists (select 1 from blocked_users b
                        where (b.blocker_id = p_viewer and b.blocked_id = t.id)
                           or (b.blocker_id = t.id and b.blocked_id = p_viewer))
       and (up.last_seen_at > now() - interval '5 minutes'
            or exists (select 1 from lock_in_sessions s where s.user_id = t.id and s.status = 'active'))
  ),
  claimed as (
    insert into spotify_now_playing_cache as c (user_id, fetched_at)
    select e.id, now() from eligible e
    on conflict on constraint spotify_now_playing_cache_pkey do update
       set fetched_at = excluded.fetched_at
     where c.fetched_at <= now() - interval '60 seconds'
    returning c.user_id
  )
  select cl.user_id from claimed cl;
end;
$$;

revoke all on function public.claim_now_playing_refresh(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.claim_now_playing_refresh(uuid, uuid[]) to service_role;

-- ─────────────────────────── self-check ───────────────────────────

do $assert$
declare
  v_def text;
begin
  -- Columns, defaults.
  select column_default into v_def from information_schema.columns
   where table_schema = 'public' and table_name = 'profiles' and column_name = 'show_online';
  if v_def is distinct from 'true' then raise exception '0323: profiles.show_online default is %, want true', v_def; end if;
  select column_default into v_def from information_schema.columns
   where table_schema = 'public' and table_name = 'profiles' and column_name = 'show_now_playing';
  if v_def is distinct from 'false' then raise exception '0323: profiles.show_now_playing default is %, want false', v_def; end if;

  -- The timestamp did NOT come back to profiles (0262).
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'profiles'
                and column_name in ('last_active_at', 'last_seen_at')) then
    raise exception '0323: a last-active timestamp is on profiles, which anyone can read';
  end if;

  -- No history: no online/listening log table; the cache is one row per user (checked next).
  -- (user_presence, 0262, is the other one-row-per-user table; its PK is user_id.)
  if exists (select 1 from information_schema.tables
              where table_schema = 'public'
                and table_type = 'BASE TABLE'  -- storage only: analytics_user_last_active is an owner-only view
                and table_name ~ '(online|now_playing|listening|last_active|activity_status|activity_log|activity_history|presence_log|presence_history)'
                and table_name <> 'spotify_now_playing_cache') then
    raise exception '0323: an activity/listening history table exists';
  end if;
  if (select count(*) from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
       where i.indrelid = 'public.spotify_now_playing_cache'::regclass and i.indisprimary
         and a.attname = 'user_id') <> 1 then
    raise exception '0323: spotify_now_playing_cache must be keyed by user_id alone (one row per user)';
  end if;

  -- Neither client role can read the cache or the heartbeat table.
  if has_table_privilege('anon', 'public.spotify_now_playing_cache', 'select')
     or has_table_privilege('authenticated', 'public.spotify_now_playing_cache', 'select')
     or has_table_privilege('authenticated', 'public.user_presence', 'select') then
    raise exception '0323: a client role can read the cache or user_presence';
  end if;

  -- Function privileges.
  if not has_function_privilege('authenticated', 'public.friend_activity(uuid[])', 'execute') then
    raise exception '0323: authenticated cannot execute friend_activity';
  end if;
  if has_function_privilege('anon', 'public.friend_activity(uuid[])', 'execute') then
    raise exception '0323: anon can execute friend_activity';
  end if;
  if has_function_privilege('anon', 'public.claim_now_playing_refresh(uuid, uuid[])', 'execute')
     or has_function_privilege('authenticated', 'public.claim_now_playing_refresh(uuid, uuid[])', 'execute') then
    raise exception '0323: a client role can execute claim_now_playing_refresh';
  end if;
  if not has_function_privilege('service_role', 'public.claim_now_playing_refresh(uuid, uuid[])', 'execute') then
    raise exception '0323: service_role cannot execute claim_now_playing_refresh';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public'
                and p.proname in ('friend_activity', 'claim_now_playing_refresh', 'spotify_now_playing_cache_forget')
                and (not p.prosecdef or p.proconfig is null)) then
    raise exception '0323: a new function is missing security definer or set search_path';
  end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('friend_activity', 'claim_now_playing_refresh')) <> 2 then
    raise exception '0323: expected exactly one friend_activity and one claim_now_playing_refresh';
  end if;
end;
$assert$;

-- ─────────────────────────── behaviour check (rolled back) ───────────────────────────
-- Runs the real gates on LIVE rows (profiles.id references auth.users, so throwaway profiles are
-- not an option) inside a subtransaction that always raises, so every write below is undone.
-- It asserts invariants, never counts of live data, and pairs every "expect nothing" with a
-- positive control on the same rows. Skips with a notice on a DB with no friendship at all.

do $verify$
declare
  a uuid;   -- caller
  b uuid;   -- a's mutual friend
  c uuid;   -- someone who is NOT a's friend
  n int;
  r record;
begin
  select fr.requester_id, fr.recipient_id into a, b
    from friend_requests fr
    join profiles pa on pa.id = fr.requester_id and not coalesce(pa.is_disabled, false)
    join profiles pb on pb.id = fr.recipient_id and not coalesce(pb.is_disabled, false)
   where fr.status = 'accepted' and fr.requester_id <> fr.recipient_id
     and not exists (select 1 from blocked_users bu
                      where (bu.blocker_id = fr.requester_id and bu.blocked_id = fr.recipient_id)
                         or (bu.blocker_id = fr.recipient_id and bu.blocked_id = fr.requester_id))
   limit 1;
  if a is null then
    raise notice '0323 verify: no accepted friendship in this database, behaviour check skipped';
    return;
  end if;
  select p.id into c from profiles p
   where p.id <> a and not coalesce(p.is_disabled, false) and not are_friends(a, p.id)
   limit 1;

  begin
    perform set_config('philoi.suppress_push', 'on', true);
    perform set_config('request.jwt.claim.sub', a::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    update profiles set show_online = true, show_now_playing = false where id in (a, b);
    insert into user_presence as up (user_id, last_seen_at) values (b, now())
      on conflict (user_id) do update set last_seen_at = excluded.last_seen_at;

    -- 1 · a non-friend gets nothing; the friend, in the same call, does.
    if c is not null then
      select count(*) into n from friend_activity(array[c]);
      if n <> 0 then raise exception '0323 verify: a non-friend came back from friend_activity'; end if;
      select count(*) into n from friend_activity(array[b, c]);
      if n <> 1 then raise exception '0323 verify: expected exactly the friend from [friend, non-friend], got % rows', n; end if;
    end if;
    select count(*) into n from friend_activity(array[a]);
    if n <> 0 then raise exception '0323 verify: friend_activity returned the caller'; end if;

    -- 2 · online, both switches on (positive control for 3).
    select * into r from friend_activity(array[b]);
    if r.online is not true then raise exception '0323 verify: a friend seen just now is not online'; end if;

    -- 3 · reciprocal show_online: friend off -> offline; caller off -> nobody's status.
    update profiles set show_online = false where id = b;
    select * into r from friend_activity(array[b]);
    if r.online or r.last_active_bucket is not null then raise exception '0323 verify: friend with show_online off still shows status'; end if;
    update profiles set show_online = true where id = b;
    update profiles set show_online = false where id = a;
    select * into r from friend_activity(array[b]);
    if r.online or r.last_active_bucket is not null then raise exception '0323 verify: caller with show_online off still sees status'; end if;
    update profiles set show_online = true where id = a;

    -- 4 · now_playing only with the friend's switch on.
    insert into spotify_now_playing_cache as x (user_id, fetched_at, read_at, title, artist, art_url, spotify_url)
      values (b, now(), now(), '0323-probe', 'probe', null, 'https://open.spotify.com/track/probe')
      on conflict (user_id) do update set read_at = excluded.read_at, title = excluded.title;
    select * into r from friend_activity(array[b]);
    if r.now_playing is not null then raise exception '0323 verify: now_playing returned with the switch off'; end if;
    update profiles set show_now_playing = true where id = b;
    select * into r from friend_activity(array[b]);
    if r.now_playing ->> 'title' is distinct from '0323-probe' then raise exception '0323 verify: now_playing missing with the switch on'; end if;
    update profiles set show_now_playing = false where id = b;
    if exists (select 1 from spotify_now_playing_cache x where x.user_id = b) then
      raise exception '0323 verify: turning the note off kept the cached track';
    end if;

    raise exception using errcode = 'P0001', message = '0323-verify-ok';
  exception when raise_exception then
    if sqlerrm <> '0323-verify-ok' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end;
$verify$;
