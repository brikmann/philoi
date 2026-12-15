-- 0327 · Home feed People ↔ Places (21_FIX_map_nav_v4 §E2): the place tiles and the per-place feed.
--
-- NOT APPLIED. Written on feat/v4-home; push per MIGRATIONS.md from the one push branch.
--
-- WHAT THE CLIENT DOES WITH IT (src/components/log/log-modes.tsx, daily-log.tsx, place-tiles.tsx):
--   · Places mode swaps the Home stories row for place tiles. get_place_tiles() lists your campus's
--     spots with a short label, posts in the last 24 h (that YOU can see) and the live count.
--   · Tapping a tile filters the feed to that spot: get_place_feed(place_id, …).
--   · A server without this migration: the client falls back to a campus_places select for tiles and
--     a quiet empty state for the filter. Nothing here is required for the app to run.
--
-- VISIBILITY (same rules as get_agora_feed's 'log' scope, which is the Home feed):
--   · rooms never: campfire/forest posts are stored visibility 'public' (0280), so they are excluded
--     by campfire_id/forest_id/audience, not just gated by the dial;
--   · each post by its own dial via can_see_agora_post (friends-only posts of non-friends refused);
--   · a 'campus' post from someone else only when YOU are a verified student of the author's campus
--     (my_verified_campus(), the 0322 rule);
--   · blocked either way, disabled authors: hidden.
--   · milestones have no place, so they never appear here.
--   Campus-wide posts at the spot are included (not friends-only) — that is the point of the filter.
--
-- ROW SHAPE: get_place_feed returns exactly get_agora_feed's columns so the client reuses AgoraItem
-- and the Log cards. rank_tier / rank_division are always null (no ranks on Home; also skips the
-- per-row live_rank_xp). audience_ref_id / name / emoji are null (no room posts).
--
-- LIVE COUNTS come from place_live_counts() (0308), called, not copied: its 8-person threshold
-- (live_count null below it) and campus choice (verified campus, else self-declared) stay one rule.
-- If a later migration changes place_live_counts' return shape, get_place_tiles must be restated.
--
-- New functions only (no existing signature changes). Drop-first anyway so a re-run with a changed
-- shape can't trip CREATE OR REPLACE.

begin;

-- ── 1. Short tile labels ──────────────────────────────────────────────────────────────────────
-- "Library", "AC", "Concourse". Null = the client derives one from the name.
alter table public.campus_places add column if not exists short_label text;

update public.campus_places cp
   set short_label = v.lbl
  from (values
    -- Laurier
    ('wilfrid laurier university', 'library',   'Library'),
    ('wilfrid laurier university', 'lazaridis', 'Lazaridis'),
    ('wilfrid laurier university', 'bricker',   'Bricker'),
    ('wilfrid laurier university', 'science',   'Science'),
    ('wilfrid laurier university', 'ac',        'AC'),
    ('wilfrid laurier university', 'fnc',       'FNCC'),
    ('wilfrid laurier university', 'quad',      'Quad'),
    ('wilfrid laurier university', 'terrace',   'Terrace'),
    ('wilfrid laurier university', 'turret',    'Turret'),
    ('wilfrid laurier university', 'concourse', 'Concourse'),
    -- Waterloo
    ('university of waterloo', 'dc',     'DC'),
    ('university of waterloo', 'dp',     'DP'),
    ('university of waterloo', 'e7',     'E7'),
    ('university of waterloo', 'pac',    'PAC'),
    ('university of waterloo', 'cif',    'CIF'),
    ('university of waterloo', 'slc',    'SLC'),
    ('university of waterloo', 'rev',    'REV'),
    ('university of waterloo', 'bomber', 'Bomber')
  ) as v(campus, k, lbl)
 where cp.campus = v.campus
   and cp.key = v.k
   and cp.short_label is null;

-- ── 2. Index for "posts at this place, newest first" ──────────────────────────────────────────
create index if not exists agora_posts_place_feed_idx
  on public.agora_posts (place_id, created_at desc, id desc)
  where place_id is not null;

-- ── 3. The one visibility rule (internal; both RPCs call it) ──────────────────────────────────
drop function if exists public.place_post_ids_visible(uuid, timestamptz);
create function public.place_post_ids_visible(p_place_id uuid, p_since timestamptz default null)
returns table (post_id uuid)
language sql
stable
set search_path = public
as $$
  select ap.id
    from agora_posts ap
    join profiles au on au.id = ap.user_id
   where auth.uid() is not null
     and ap.place_id = p_place_id
     -- Rooms never: stored 'public' (0280), so the dial alone would let them through.
     and ap.campfire_id is null
     and ap.forest_id is null
     and coalesce(ap.audience, '') not in ('campfire', 'forest')
     and (p_since is null or ap.created_at >= p_since)
     and can_see_agora_post(ap.user_id, ap.visibility, ap.forest_id, ap.campfire_id, auth.uid())
     and not coalesce(au.is_disabled, false)
     and not exists (
       select 1 from blocked_users b
        where (b.blocker_id = auth.uid() and b.blocked_id = ap.user_id)
           or (b.blocker_id = ap.user_id and b.blocked_id = auth.uid())
     )
     -- 0322's verified-campus rule for 'campus'-dialled posts of others.
     and (ap.visibility <> 'campus'
          or ap.user_id = auth.uid()
          or lower(nullif(btrim(au.university), '')) = my_verified_campus());
$$;

-- Internal only: called from the SECURITY DEFINER RPCs below, which run as the owner.
revoke all on function public.place_post_ids_visible(uuid, timestamptz) from public, anon, authenticated;

-- ── 4. get_place_feed ─────────────────────────────────────────────────────────────────────────
drop function if exists public.get_place_feed(uuid, timestamptz, integer, uuid);
create function public.get_place_feed(
  p_place_id uuid,
  p_before timestamptz default null,
  p_limit integer default 30,
  p_before_id uuid default null
)
returns table (
  item_type text, id uuid, user_id uuid, display_name text, handle text, avatar_url text,
  university text, rank_tier text, rank_division integer, visibility text, body text,
  photo_path text, attach_kind text, attach_snapshot jsonb, attachments jsonb, cheers bigint,
  cheered boolean, comments bigint, created_at timestamptz, audience text, audience_ref_id uuid,
  audience_name text, audience_emoji text
)
language sql
stable
security definer
set search_path = public
as $$
  -- Every column is alias-qualified: the RETURNS TABLE names (id, user_id, body, created_at…)
  -- shadow agora_posts / profiles columns inside this body.
  select
    'post'::text,
    ap.id,
    ap.user_id,
    pr.display_name,
    pr.handle,
    pr.avatar_url,
    pr.university,
    null::text,
    null::integer,
    ap.visibility,
    nullif(btrim(ap.body), ''),
    ap.photo_path,
    ap.attach_kind,
    ap.attach_snapshot,
    agora_attachments_json(ap.attachments, ap.attach_kind, ap.attach_ref_id, ap.attach_key, ap.attach_snapshot),
    (select count(*) from agora_post_cheers apc where apc.post_id = ap.id),
    exists (select 1 from agora_post_cheers apc where apc.post_id = ap.id and apc.user_id = auth.uid()),
    (select count(*) from agora_comments c where c.deleted_at is null and c.post_id = ap.id),
    ap.created_at,
    ap.audience,
    null::uuid,
    null::text,
    null::text
  from place_post_ids_visible(p_place_id, null) v
  join agora_posts ap on ap.id = v.post_id
  join profiles pr on pr.id = ap.user_id
  where p_before is null
     or (ap.created_at, ap.id) < (p_before, coalesce(p_before_id, '00000000-0000-0000-0000-000000000000'::uuid))
  -- Reverse-chronological, nothing else (same as get_agora_feed).
  order by ap.created_at desc, ap.id desc
  limit least(greatest(coalesce(p_limit, 30), 1), 50);
$$;

revoke all on function public.get_place_feed(uuid, timestamptz, integer, uuid) from public, anon;
grant execute on function public.get_place_feed(uuid, timestamptz, integer, uuid) to authenticated;

-- ── 5. get_place_tiles ────────────────────────────────────────────────────────────────────────
-- Your campus's spots (place_live_counts' campus rule), ordered by posts you can see in the last
-- 24 h, then by place_live_counts' own order (busiest first, then sort_order).
drop function if exists public.get_place_tiles();
create function public.get_place_tiles()
returns table (
  place_id uuid, key text, name text, short_label text, category text,
  posts_24h integer, live_count integer, level text, friends_here integer
)
language sql
stable
security definer
set search_path = public
as $$
  select lc.pid, lc.pkey, lc.pname, cp.short_label, lc.pcat,
         n.posts::int, lc.plive, lc.plevel, lc.pfriends
    from place_live_counts() with ordinality
         as lc(pid, pkey, pname, pcat, plat, plng, plive, plevel, pfriends, ord)
    join campus_places cp on cp.id = lc.pid
    cross join lateral (
      select count(*) as posts
        from place_post_ids_visible(lc.pid, now() - interval '24 hours') pv
    ) n
   order by n.posts desc, lc.ord;
$$;

revoke all on function public.get_place_tiles() from public, anon;
grant execute on function public.get_place_tiles() to authenticated;

-- ── 6. Self-checks (abort the transaction on failure) ─────────────────────────────────────────
do $check$
begin
  if exists (
    select 1 from pg_proc p
     where p.proname in ('get_place_feed', 'get_place_tiles')
       and p.pronamespace = 'public'::regnamespace
       and (has_function_privilege('anon', p.oid, 'execute')
            or not has_function_privilege('authenticated', p.oid, 'execute')
            or not p.prosecdef)
  ) then
    raise exception '0327: grants/security definer wrong on get_place_feed/get_place_tiles';
  end if;
  if exists (
    select 1 from pg_proc p
     where p.proname = 'place_post_ids_visible' and p.pronamespace = 'public'::regnamespace
       and (has_function_privilege('anon', p.oid, 'execute')
            or has_function_privilege('authenticated', p.oid, 'execute'))
  ) then
    raise exception '0327: place_post_ids_visible must not be client-callable';
  end if;
end
$check$;

commit;
