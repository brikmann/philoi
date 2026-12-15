-- PENDING (not in supabase/migrations/, unnumbered) — place_live_counts(): stop the ROW ORDER from
-- leaking the sub-threshold head-count the 8-person privacy floor hides.
--
-- ─────────────────────────────── WHY ───────────────────────────────
--
-- 0308 thresholds live_count: NULL (level 'quiet') under 8 people at a venue, because "a tiny venue
-- must never reveal that exactly one person is there" (0308 header; v2 P1_GUIDE "threshold
-- everything; never out an individual"). That floor is intentional and stays.
--
-- But the function, as live in prod (prosrc read 2026-12-15, identical to 0308), ends with
--
--     order by coalesce(a.n, 0) desc, cp.sort_order
--
-- i.e. it sorts on the RAW count. A venue with 1 person sorts above an empty venue with a lower
-- sort_order, so any caller can read "someone is at Bricker right now" straight off the row order,
-- even though both rows say live_count = NULL / 'quiet'. Unverified callers (who get no counts at
-- all) see the same ordering. The leak reaches the UI: the Log's Places deck and the club/composer
-- place pickers keep server order as their tie-break, and get_place_tiles (0327) orders by
-- `place_live_counts() with ordinality` after posts_24h.
--
-- Fix: sort on exactly what the caller is shown — the thresholded count (0 under the floor, or for
-- an unverified caller), then sort_order. Above the floor nothing changes (busiest first).
--
-- ── Shape ──
--
-- Same name, no params, same RETURNS TABLE columns and types → CREATE OR REPLACE is safe (no
-- drop-first needed) and get_place_tiles (0327), which calls it with ordinality, needs no restate.
-- The body is prod's prosrc verbatim except the ORDER BY. Grants restated unchanged.
--
-- ── Old builds ──
--
-- No shape change. Installed builds see the same rows; only the order of sub-threshold venues
-- changes (they fall back to sort_order, which is what an empty campus already looks like).
--
-- ── Before applying ──
--
-- Re-read prod's prosrc for place_live_counts and diff it against the body below (memory:
-- parallel agents clobber replaced functions). If it has moved since 2026-12-15, restate from the
-- live body and change only the ORDER BY. Claim a number on the push branch per MIGRATIONS.md.

create or replace function place_live_counts()
returns table (
  place_id uuid, key text, name text, category text,
  lat double precision, lng double precision,
  live_count integer, level text, friends_here integer
)
language sql
security definer
set search_path = public
stable
as $$
  with me as (
    select lower(nullif(btrim(p.university), '')) as campus_any,
           my_verified_campus() as campus
      from profiles p where p.id = auth.uid()
  ),
  live as (
    select pr.user_id, pr.place_id, pr.visibility
      from presence pr
      join profiles t on t.id = pr.user_id
     where pr.place_id is not null
       and pr.visibility <> 'off'
       and pr.updated_at > now() - interval '30 minutes'
       and not coalesce(t.is_disabled, false)
       and t.university_email_verified
  ),
  agg as (
    select l.place_id,
           count(*) filter (where l.visibility = 'campus'
                              and (l.user_id = auth.uid() or not is_blocked_either_way(l.user_id)))::int as n,
           count(*) filter (where l.user_id <> auth.uid()
                              and is_friend_of(l.user_id)
                              and not is_blocked_either_way(l.user_id))::int as f
      from live l
     group by l.place_id
  )
  select cp.id, cp.key, cp.name, cp.category, cp.lat, cp.lng,
         case when me.campus is not null and coalesce(a.n, 0) >= 8 then a.n end,
         case when me.campus is null or coalesce(a.n, 0) < 8 then 'quiet'
              when a.n < 20 then 'live'
              else 'busy' end,
         case when me.campus is not null then coalesce(a.f, 0) else 0 end
    from me
    join campus_places cp on cp.active and cp.campus = coalesce(me.campus, me.campus_any)
    left join agg a on a.place_id = cp.id
   order by case when me.campus is not null and coalesce(a.n, 0) >= 8 then a.n else 0 end desc,
            cp.sort_order;
$$;

revoke execute on function place_live_counts() from public, anon;
grant execute on function place_live_counts() to authenticated;

-- ─────────────────────────── postconditions ───────────────────────────
do $post$
declare
  v_src text;
begin
  select p.prosrc into v_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'place_live_counts';

  -- the floor itself is untouched
  if v_src !~ 'coalesce\(a\.n, 0\) >= 8 then a\.n end' then
    raise exception 'place_live_counts: live_count threshold (>= 8) missing';
  end if;
  -- the order is on the thresholded count, never the raw one
  if v_src !~ 'order by case when me\.campus is not null and coalesce\(a\.n, 0\) >= 8 then a\.n else 0 end desc' then
    raise exception 'place_live_counts: ORDER BY is not on the thresholded count';
  end if;
  if v_src ~ 'order by coalesce\(a\.n, 0\) desc' then
    raise exception 'place_live_counts: still orders by the raw count';
  end if;

  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'place_live_counts') <> 1 then
    raise exception 'place_live_counts has more than one overload';
  end if;
  if has_function_privilege('anon', 'public.place_live_counts()', 'execute') then
    raise exception 'anon can execute place_live_counts';
  end if;
  if not has_function_privilege('authenticated', 'public.place_live_counts()', 'execute') then
    raise exception 'authenticated cannot execute place_live_counts';
  end if;
end;
$post$;
