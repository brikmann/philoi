-- QA3 (C) · the v2 Log shows posts from beyond your friends — a new 'log' scope on get_agora_feed.
--
-- PENDING. Not a migration: claim a number per MIGRATIONS.md before moving it into
-- supabase/migrations. Apply as one transaction; every assertion below aborts it on failure.
--
-- WHY. The v2 Log (src/components/log/daily-log.tsx) asked for 'friends', and only if that was
-- EMPTY fell back to 'all' and then 'everyone'. One friend with one post = a feed of only friends:
-- a public or campus post from anyone else never reached the home feed.
--
-- WHAT 'log' RETURNS (every other scope is byte-for-byte unchanged — asserted below):
--   · you + your accepted friends, by their posts' own dials (as 'friends');
--   · posts for the campfires / forests you're in (as 'all'; can_see_agora_post gates each);
--   · anyone's post or milestone dialled 'public';
--   · anyone's post or milestone dialled 'campus' — ONLY when you are a VERIFIED student
--     (my_verified_campus()) of the author's campus. Stricter than can_see_agora, which compares
--     self-declared profiles.university; in 'log' this also applies to friends' campus posts.
--   · never: 'friends'-dialled posts of non-friends (no scope arm admits them, and the existing
--     can_see_agora_post gate refuses them); blocked either way; disabled authors; room posts you
--     can't read (stored 'public', but gated by can_see_agora_post, never can_see_agora).
--   Moderation removal is a hard delete (0278), so removed posts are already gone.
--
-- SIGNATURE AND RETURN SHAPE UNCHANGED, so CREATE OR REPLACE is safe (no drop). The body is the
-- LIVE prosrc read 2026-12-10 (md5 5e361c4b66f34ef972b92c3194023d7f) with seven additive edits,
-- each marked "QA3". The guard below refuses to run if a sibling has changed the live body since.

begin;

do $guard$
declare v_h text;
begin
  select md5(p.prosrc) into v_h from pg_proc p where p.oid = 'public.get_agora_feed(text,timestamptz,uuid,integer)'::regprocedure;
  if v_h is distinct from '5e361c4b66f34ef972b92c3194023d7f' then
    raise exception 'get_agora_feed changed since this file was written (md5 %): re-derive from live prosrc', v_h;
  end if;
end
$guard$;

-- Act as a viewer inside this transaction (auth.uid() reads these settings).
create or replace function pg_temp.qa3_as(p_uid uuid) returns void language sql as $f$
  select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_uid::text, true);
$f$;

-- Snapshot every OLD scope for a sample of viewers, to prove they are untouched.
create or replace function pg_temp.qa3_hash(p_scope text) returns text language sql as $f$
  select md5(coalesce(string_agg(f.item_type || ':' || f.id::text, ',' order by f.created_at desc, f.id desc), ''))
    from public.get_agora_feed(p_scope, null, null, 50) f;
$f$;

create temp table qa3_before (viewer uuid, scope text, h text) on commit drop;
do $snap$
declare v uuid; s text;
begin
  for v in select pr.id from profiles pr where not coalesce(pr.is_disabled, false) order by pr.created_at desc limit 8 loop
    perform pg_temp.qa3_as(v);
    foreach s in array array['friends', 'all', 'everyone', 'global', 'university', 'campfires'] loop
      insert into qa3_before values (v, s, pg_temp.qa3_hash(s));
    end loop;
  end loop;
end
$snap$;

create or replace function public.get_agora_feed(
  p_scope text default 'friends'::text,
  p_before_at timestamp with time zone default null::timestamp with time zone,
  p_before_id uuid default null::uuid,
  p_limit integer default 20
)
returns table(item_type text, id uuid, user_id uuid, display_name text, handle text, avatar_url text,
              university text, rank_tier text, rank_division integer, visibility text, body text,
              photo_path text, attach_kind text, attach_snapshot jsonb, attachments jsonb,
              cheers bigint, cheered boolean, comments bigint, created_at timestamp with time zone,
              audience text, audience_ref_id uuid, audience_name text, audience_emoji text)
language sql
stable
security definer
set search_path = public
as $body$

  -- Every reference is alias-qualified. RETURNS TABLE's OUT names (id, user_id, body, visibility,
  -- created_at, university, attachments, audience…) shadow the identically-named columns on
  -- agora_posts, milestones and profiles inside this body, and an unqualified one silently resolves
  -- to the OUT parameter — which is null on every row.
  with me as (
    -- QA3 · vcampus: your campus only once you're verified there (same reader as the presence RPCs).
    select p.id, p.university, my_verified_campus() as vcampus from profiles p where p.id = auth.uid()
  ),
  -- The scope's author set, resolved once. 'global' returns no rows and is handled by the
  -- `p_scope = 'global'` disjunct below rather than by materialising every profile in the table.
  scoped as (
    select case when fr.requester_id = auth.uid() then fr.recipient_id else fr.requester_id end as uid
    from friend_requests fr
    -- 0280 · 'all' starts from the same friend set.
    -- QA3 · and 'log' (the v2 Log).
    where p_scope in ('friends', 'all', 'log') and fr.status = 'accepted'
      and (fr.requester_id = auth.uid() or fr.recipient_id = auth.uid())
    union
    select gm2.user_id
    from group_members gm1
    join group_members gm2 on gm2.group_id = gm1.group_id
    where p_scope = 'campfires' and gm1.user_id = auth.uid()
    union
    select p.id
    from profiles p, me
    where p_scope = 'university' and me.university is not null and p.university = me.university
    union
    -- Always yourself. Your own post has to be visible in the square you just posted it to,
    -- and the friend graph does not contain you — without this, Friends is the one scope where
    -- posting appears to have done nothing.
    -- 0280 · except in 'everyone': that channel is posts MADE for everyone, yours included only
    -- when they were.
    select auth.uid() where p_scope not in ('global', 'everyone')
  ),
  -- 0280 · the rooms you're in — 'all' carries every post made for one of them.
  my_campfires as (
    select gm.group_id from group_members gm where p_scope in ('all', 'log') and gm.user_id = auth.uid()
  ),
  my_forests as (
    select fm.forest_id from forest_members fm
    where p_scope in ('all', 'log') and fm.user_id = auth.uid() and fm.status = 'active'
  ),
  items as (
    select
      'post'::text as item_type,
      ap.id,
      ap.user_id,
      ap.visibility,
      nullif(btrim(ap.body), '') as body,
      ap.photo_path,
      ap.attach_kind,
      ap.attach_snapshot,
      -- 0140: the array, normalised so a row still carrying only the 0128 triple reads the same.
      agora_attachments_json(
        ap.attachments, ap.attach_kind, ap.attach_ref_id, ap.attach_key, ap.attach_snapshot
      ) as attachments,
      ap.created_at,
      -- 0280
      ap.forest_id,
      ap.campfire_id,
      ap.audience
    from agora_posts ap
    where (
        -- 0274 · forest posts live in their forest, not the global square.
        ap.forest_id is null
        -- 0277 · and campfire posts live in their campfire's channel (get_campfire_feed).
        and ap.campfire_id is null
        and (p_scope = 'global'
             -- 0280 · the public square: made for everyone.
             or (p_scope = 'everyone' and ap.visibility = 'public')
             -- QA3 · 'log': beyond friends + you, posts whose own dial reaches past friends. A
             -- 'campus' post is narrowed below to verified students of the author's campus.
             or (p_scope = 'log' and ap.visibility in ('public', 'campus'))
             or ap.user_id in (select s.uid from scoped s))
      )
      -- 0280 · 'all' also carries the posts made for the rooms you're in.
      or ap.campfire_id in (select c.group_id from my_campfires c)
      or ap.forest_id in (select f.forest_id from my_forests f)

    union all

    select
      'milestone'::text,
      m.id,
      m.user_id,
      m.visibility,
      m.note,
      null::text,
      'milestone'::text,
      -- Shaped exactly like a post's 'milestone' attachment so the card component has one branch
      -- for "a milestone rendered in the Agora", whether it auto-surfaced or somebody quoted it.
      jsonb_build_object(
        'milestone_id', m.id, 'kind', m.kind, 'headline', m.headline,
        'note', m.note, 'effort', m.effort
      ),
      -- 0140: and the same object again as a one-element array, so the renderer has ONE list to
      -- walk for both row types rather than a milestone-shaped exception to it.
      jsonb_build_array(jsonb_build_object(
        'kind', 'milestone', 'ref_id', m.id, 'key', null,
        'snapshot', jsonb_build_object(
          'milestone_id', m.id, 'kind', m.kind, 'headline', m.headline,
          'note', m.note, 'effort', m.effort
        )
      )),
      m.created_at,
      -- 0280 · a milestone is never in a room; its audience is its dial, named like a post's.
      null::uuid,
      null::uuid,
      case m.visibility when 'public' then 'everyone' when 'campus' then 'campus' else 'friends' end
    from milestones m
    where (p_scope = 'global'
           or (p_scope = 'everyone' and m.visibility = 'public')
           or (p_scope = 'log' and m.visibility in ('public', 'campus'))
           or m.user_id in (select s.uid from scoped s))
      -- `pinned` is 0093's "share card only, nothing posted"; `in_agora` is 0128's per-post feed
      -- opt-out. Both have to be true for a milestone to be in the square.
      and m.pinned and m.in_agora
  )
  select
    i.item_type,
    i.id,
    i.user_id,
    p.display_name,
    p.handle,
    p.avatar_url,
    p.university,
    rt.tier,
    rt.division,
    i.visibility,
    i.body,
    i.photo_path,
    i.attach_kind,
    i.attach_snapshot,
    i.attachments,
    case i.item_type
      when 'post' then (select count(*) from agora_post_cheers apc where apc.post_id = i.id)
      else (select count(*) from milestone_cheers mc where mc.milestone_id = i.id)
    end,
    case i.item_type
      when 'post' then exists (
        select 1 from agora_post_cheers apc where apc.post_id = i.id and apc.user_id = auth.uid())
      else exists (
        select 1 from milestone_cheers mc where mc.milestone_id = i.id and mc.user_id = auth.uid())
    end,
    (select count(*) from agora_comments c
      where c.deleted_at is null
        and (case i.item_type when 'post' then c.post_id else c.milestone_id end) = i.id),
    i.created_at,
    -- 0280
    i.audience,
    coalesce(i.campfire_id, i.forest_id),
    coalesce(g.name, fo.name),
    coalesce(g.emoji, fo.emoji)
  from items i
  join profiles p on p.id = i.user_id
  -- 0225 · the seasonal seat, not user_rank_state.rank_index (the permanent peak).
  left join rank_thresholds rt on rt.rank_index = rank_index_for_score(live_rank_xp(i.user_id))
  -- 0280 · the room's name for the tag.
  left join groups g on g.id = i.campfire_id
  left join forests fo on fo.id = i.forest_id
  -- 0280 · the per-post gate: a room post by its room, everything else by its dial. (can_see_agora
  -- alone passes every room post — they are stored 'public'.)
  where can_see_agora_post(i.user_id, i.visibility, i.forest_id, i.campfire_id, auth.uid())
    -- Mutual, same rule as schema.sql's messages policy: a block hides the square in both
    -- directions, not just blocker → blocked.
    and not exists (
      select 1 from blocked_users b
      where (b.blocker_id = auth.uid() and b.blocked_id = i.user_id)
         or (b.blocker_id = i.user_id and b.blocked_id = auth.uid())
    )
    -- A disabled account's posts leave the square with it. Its rows stay in the tables for
    -- moderation; what they stop being is content in front of an audience.
    and not p.is_disabled
    -- QA3 · 'log' only: a campus-dial item from someone else reaches you only when YOU are a
    -- verified student of the author's campus (can_see_agora compares self-declared universities;
    -- this is the stricter verified-campus rule). Room posts are dialled 'public', never 'campus',
    -- and stay gated by can_see_agora_post above.
    and (p_scope <> 'log'
         or i.visibility <> 'campus'
         or i.user_id = auth.uid()
         or exists (select 1 from me
                     where me.vcampus is not null
                       and lower(nullif(btrim(p.university), '')) = me.vcampus))
    and (
      p_before_at is null
      or (i.created_at, i.id) < (p_before_at, coalesce(p_before_id, '00000000-0000-0000-0000-000000000000'::uuid))
    )
  -- Reverse-chronological, and nothing else. No affinity, no engagement, no injected rows.
  order by i.created_at desc, i.id desc
  limit least(greatest(p_limit, 1), 50);
$body$;

revoke all on function public.get_agora_feed(text, timestamptz, uuid, integer) from public, anon;
grant execute on function public.get_agora_feed(text, timestamptz, uuid, integer) to authenticated;

-- ─────────────────────────────── assertions ───────────────────────────────
do $assert$
declare
  r record;
  v_viewer uuid;
  v_post record;
  v_bad int;
  v_n int;
begin
  -- A. Old scopes unchanged for the sampled viewers.
  v_bad := 0;
  for r in select * from qa3_before loop
    perform pg_temp.qa3_as(r.viewer);
    if pg_temp.qa3_hash(r.scope) is distinct from r.h then v_bad := v_bad + 1; end if;
  end loop;
  if v_bad > 0 then raise exception 'A: % old-scope result(s) changed', v_bad; end if;

  -- B. Invariants over every 'log' row for the sampled viewers.
  for r in select distinct b.viewer from qa3_before b loop
    perform pg_temp.qa3_as(r.viewer);
    select count(*) into v_bad
      from public.get_agora_feed('log', null, null, 50) f
      left join agora_posts ap on f.item_type = 'post' and ap.id = f.id
      join profiles au on au.id = f.user_id
     where
        -- friends-dialled from a non-friend
        (f.visibility = 'friends' and f.user_id <> r.viewer and not exists (
           select 1 from friend_requests fr where fr.status = 'accepted'
              and ((fr.requester_id = r.viewer and fr.recipient_id = f.user_id)
                or (fr.recipient_id = r.viewer and fr.requester_id = f.user_id))))
        -- campus-dialled to someone not verified at the author's campus
        or (f.visibility = 'campus' and f.user_id <> r.viewer and not exists (
           select 1 from profiles me where me.id = r.viewer and me.university_email_verified
              and lower(nullif(btrim(me.university), '')) = lower(nullif(btrim(au.university), ''))))
        -- blocked either way
        or exists (select 1 from blocked_users b
                    where (b.blocker_id = r.viewer and b.blocked_id = f.user_id)
                       or (b.blocker_id = f.user_id and b.blocked_id = r.viewer))
        -- a room post the viewer cannot read
        or (ap.id is not null and not can_see_agora_post(ap.user_id, ap.visibility, ap.forest_id, ap.campfire_id, r.viewer))
        or coalesce(au.is_disabled, false);
    if v_bad > 0 then raise exception 'B: viewer % got % forbidden log row(s)', r.viewer, v_bad; end if;
  end loop;

  -- C. POSITIVE: a public, non-room post by a NON-friend appears in 'log' (and not in 'friends').
  select ap.id, ap.created_at, ap.user_id, v.id as viewer into v_post
    from agora_posts ap
    join profiles au on au.id = ap.user_id and not coalesce(au.is_disabled, false)
    join profiles v on v.id <> ap.user_id and not coalesce(v.is_disabled, false)
   where ap.visibility = 'public' and ap.forest_id is null and ap.campfire_id is null
     and not exists (select 1 from friend_requests fr where fr.status = 'accepted'
                      and ((fr.requester_id = v.id and fr.recipient_id = ap.user_id)
                        or (fr.recipient_id = v.id and fr.requester_id = ap.user_id)))
     and not exists (select 1 from blocked_users b
                      where (b.blocker_id = v.id and b.blocked_id = ap.user_id)
                         or (b.blocker_id = ap.user_id and b.blocked_id = v.id))
   limit 1;
  if v_post.id is null then raise exception 'C: no public non-friend post to test against'; end if;
  perform pg_temp.qa3_as(v_post.viewer);
  select count(*) into v_n from public.get_agora_feed('log', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
  if v_n <> 1 then raise exception 'C: public post % missing from log for non-friend %', v_post.id, v_post.viewer; end if;
  select count(*) into v_n from public.get_agora_feed('friends', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
  if v_n <> 0 then raise exception 'C: control broken — public post already in friends scope'; end if;

  -- D. NEGATIVE: a friends-only post is NOT in a non-friend's 'log' — and IS in its author's
  --    (same cursor), so the absence is the rule, not the query missing it.
  v_post := null;
  select ap.id, ap.created_at, ap.user_id, v.id as viewer into v_post
    from agora_posts ap
    join profiles au on au.id = ap.user_id and not coalesce(au.is_disabled, false)
    join profiles v on v.id <> ap.user_id and not coalesce(v.is_disabled, false)
   where ap.visibility = 'friends' and ap.forest_id is null and ap.campfire_id is null
     and not exists (select 1 from blocked_users b
                      where (b.blocker_id = v.id and b.blocked_id = ap.user_id)
                         or (b.blocker_id = ap.user_id and b.blocked_id = v.id))
     and not exists (select 1 from friend_requests fr where fr.status = 'accepted'
                      and ((fr.requester_id = v.id and fr.recipient_id = ap.user_id)
                        or (fr.recipient_id = v.id and fr.requester_id = ap.user_id)))
   limit 1;
  if v_post.id is null then raise exception 'D: no friends-only post to test against'; end if;
  perform pg_temp.qa3_as(v_post.viewer);
  select count(*) into v_n from public.get_agora_feed('log', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
  if v_n <> 0 then raise exception 'D: friends-only post % leaked to non-friend %', v_post.id, v_post.viewer; end if;
  perform pg_temp.qa3_as(v_post.user_id);
  select count(*) into v_n from public.get_agora_feed('log', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
  if v_n <> 1 then raise exception 'D: control broken — author does not see own friends-only post in log'; end if;

  -- E. NEGATIVE: a campus post is NOT in the 'log' of an UNVERIFIED non-friend viewer (paired with
  --    its author seeing it under the same cursor).
  v_post := null;
  select ap.id, ap.created_at, ap.user_id, v.id as viewer into v_post
    from agora_posts ap
    join profiles au on au.id = ap.user_id and not coalesce(au.is_disabled, false)
    join profiles v on v.id <> ap.user_id and not coalesce(v.is_disabled, false)
                   and not coalesce(v.university_email_verified, false)
   where ap.visibility = 'campus' and ap.forest_id is null and ap.campfire_id is null
     and not exists (select 1 from blocked_users b
                      where (b.blocker_id = v.id and b.blocked_id = ap.user_id)
                         or (b.blocker_id = ap.user_id and b.blocked_id = v.id))
   limit 1;
  if v_post.id is null then
    raise notice 'E: skipped — no campus post with an unverified viewer';
  else
    perform pg_temp.qa3_as(v_post.viewer);
    select count(*) into v_n from public.get_agora_feed('log', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
    if v_n <> 0 then raise exception 'E: campus post % reached unverified %', v_post.id, v_post.viewer; end if;
    perform pg_temp.qa3_as(v_post.user_id);
    select count(*) into v_n from public.get_agora_feed('log', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
    if v_n <> 1 then raise exception 'E: control broken — author does not see own campus post'; end if;
  end if;

  -- F. POSITIVE: a campus post DOES reach a verified student of the author's campus who isn't a
  --    friend (notice if prod has no such pair).
  v_post := null;
  select ap.id, ap.created_at, ap.user_id, v.id as viewer into v_post
    from agora_posts ap
    join profiles au on au.id = ap.user_id and not coalesce(au.is_disabled, false)
    join profiles v on v.id <> ap.user_id and not coalesce(v.is_disabled, false)
                   and v.university_email_verified
                   and lower(nullif(btrim(v.university), '')) = lower(nullif(btrim(au.university), ''))
                   and v.university = au.university
   where ap.visibility = 'campus' and ap.forest_id is null and ap.campfire_id is null
     and not exists (select 1 from blocked_users b
                      where (b.blocker_id = v.id and b.blocked_id = ap.user_id)
                         or (b.blocker_id = ap.user_id and b.blocked_id = v.id))
   limit 1;
  if v_post.id is null then
    raise notice 'F: skipped — no verified same-campus viewer for a campus post';
  else
    perform pg_temp.qa3_as(v_post.viewer);
    select count(*) into v_n from public.get_agora_feed('log', v_post.created_at + interval '1 microsecond', null, 50) f where f.id = v_post.id;
    if v_n <> 1 then raise exception 'F: campus post % missing for verified same-campus %', v_post.id, v_post.viewer; end if;
  end if;

  -- G. Grants: anon cannot execute, authenticated can.
  if has_function_privilege('anon', 'public.get_agora_feed(text,timestamptz,uuid,integer)', 'execute') then
    raise exception 'G: anon can execute get_agora_feed';
  end if;
  if not has_function_privilege('authenticated', 'public.get_agora_feed(text,timestamptz,uuid,integer)', 'execute') then
    raise exception 'G: authenticated cannot execute get_agora_feed';
  end if;
end
$assert$;

-- Leave no impersonation behind for the rest of the session.
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

commit;
