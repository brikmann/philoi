-- 0345 · spec 26 §I — post_views: how long people actually look at a post.
--
-- The For campus ranking (0346) reads median dwell as its quality signal instead of likes, reply
-- velocity or anything controversy-shaped. This is where the dwell lands.
--
--   • post_views(post_id, viewer_id, day, dwell_ms) — one row per viewer per post per UTC day; the
--     best (longest) dwell of the day wins. dwell_ms is capped at 120 s by a CHECK.
--   • RLS on. Clients may INSERT their own rows only (viewer_id = auth.uid()); there is no SELECT,
--     UPDATE or DELETE policy and no such grant, so nobody can read who looked at what.
--     (An INSERT … ON CONFLICT DO UPDATE from a client would need a SELECT policy, which this table
--     deliberately does not have — the upsert path is the RPC below.)
--   • log_post_views(p_views jsonb) — the client's batched flush, [{post_id, dwell_ms}]. Upserts
--     with dwell_ms = greatest(existing, new), capped at 120 000. Server-side it also drops:
--       – views of your OWN posts (your own looking never counts toward your own dwell),
--       – views under 1 s (the client already drops them; enforced here too),
--       – posts you cannot see (same per-post gate as the feed) or whose author you've blocked /
--         who blocked you,
--       – anything past the first 200 entries, and malformed entries (skipped, not raised).
--     Returns the number of rows written. Fire-and-forget for the client.
--   • Retention: 0346's refresh job sweeps rows older than 90 days.
--
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

create table if not exists public.post_views (
  post_id uuid not null references public.agora_posts (id) on delete cascade,
  viewer_id uuid not null references auth.users (id) on delete cascade,
  day date not null default ((now() at time zone 'utc')::date),
  dwell_ms int not null check (dwell_ms between 0 and 120000),
  primary key (post_id, viewer_id, day)
);

create index if not exists post_views_day_idx on public.post_views (day);

comment on table public.post_views is
  '0345 · dwell telemetry for the For campus ranking (0346). Client insert-own only; never readable by clients.';

alter table public.post_views enable row level security;

drop policy if exists "post_views: insert own" on public.post_views;
create policy "post_views: insert own" on public.post_views
  for insert to authenticated
  with check (viewer_id = auth.uid());

-- Supabase's default privileges hand every new table to anon + authenticated in full. Close it,
-- then open exactly the one verb the policy above governs.
revoke all on table public.post_views from public, anon, authenticated;
grant insert on table public.post_views to authenticated;

-- ─────────────────────────── log_post_views ───────────────────────────
create or replace function public.log_post_views(p_views jsonb)
 returns integer
 language plpgsql
 volatile
 security definer
 set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_n integer := 0;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_views is null or jsonb_typeof(p_views) <> 'array' then
    return 0;
  end if;

  with raw as (
    select x.e ->> 'post_id' as pid_txt,
           x.e ->> 'dwell_ms' as d_txt
      from jsonb_array_elements(p_views) with ordinality as x(e, i)
     where x.i <= 200
       and jsonb_typeof(x.e) = 'object'
  ),
  parsed as (
    select r.pid_txt::uuid as pid,
           least(120000, floor(r.d_txt::numeric))::int as dwell
      from raw r
     where r.pid_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and r.d_txt ~ '^[0-9]{1,9}(\.[0-9]+)?$'
  ),
  best as (
    select pr.pid, max(pr.dwell) as dwell from parsed pr group by pr.pid
  )
  insert into post_views as pv (post_id, viewer_id, dwell_ms)
  select b.pid, v_me, b.dwell
    from best b
    join agora_posts ap on ap.id = b.pid
   where b.dwell >= 1000
     -- Your own looking never counts toward your own dwell.
     and ap.user_id <> v_me
     and can_see_agora_post(ap.user_id, ap.visibility, ap.forest_id, ap.campfire_id, v_me)
     and not exists (
       select 1 from blocked_users bu
        where (bu.blocker_id = v_me and bu.blocked_id = ap.user_id)
           or (bu.blocker_id = ap.user_id and bu.blocked_id = v_me)
     )
  on conflict (post_id, viewer_id, day)
  do update set dwell_ms = greatest(pv.dwell_ms, excluded.dwell_ms);

  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke all on function public.log_post_views(jsonb) from public, anon;
grant execute on function public.log_post_views(jsonb) to authenticated;

-- ─────────────────────────── self-checks ───────────────────────────
do $assert$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.post_views'::regclass) then
    raise exception '0345: RLS is off on post_views';
  end if;
  if has_table_privilege('authenticated', 'public.post_views', 'select')
     or has_table_privilege('anon', 'public.post_views', 'select')
     or has_table_privilege('anon', 'public.post_views', 'insert')
     or not has_table_privilege('authenticated', 'public.post_views', 'insert') then
    raise exception '0345: post_views grants are wrong (insert-own for authenticated only, no select)';
  end if;
  if has_function_privilege('anon', 'public.log_post_views(jsonb)', 'execute')
     or not has_function_privilege('authenticated', 'public.log_post_views(jsonb)', 'execute') then
    raise exception '0345: log_post_views grants are wrong';
  end if;
end;
$assert$;
