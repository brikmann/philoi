-- 0346 · spec 26 §I — the "For campus" feed: community-first ranking, not rage-bait.
-- Plus get_campus_pulse() (26 §I, 27 §2 "Campus pulse").
--
-- Latest and Friends stay on get_agora_feed, reverse-chron, untouched. This is a THIRD tab.
--
-- ── feed_scores (refreshed every 10 min by pg_cron, posts from the last 72 h) ──
--   score     = freshness × (quality + community + place)
--   freshness = 0.5 ^ (age_hours / 18)
--   quality   = 1.0·ln(1 + median_dwell_s/3) + 0.6·ln(1 + cheers)
--             + 0.8·ln(1 + distinct_commenters) + 0.5·ln(1 + saves)
--   community = 1.5 if the post is in a circle (forest_id) or a room/campfire (campfire_id)
--             + min(1.6, 0.4 × extra_tagged_people)
--             + 0.8 if it carries a lock-in or a timelapse (video) attachment
--   place     = 0.6 if tagged at an on-campus spot (place_id)
--   Excluded:   ≥2 distinct non-dismissed reports, any 'actioned' report (= hidden by a moderator),
--               or a disabled author.
--   Never used: like/angry ratios, reply velocity, controversy. Commenters are counted DISTINCT
--   (and never the author), so a two-person argument does not trend. Cheers and dwell never count
--   the author either.
--   Prod has no saves table and no people-tagging, so saves = 0 and extra_tagged_people = 0 today;
--   the terms are kept so the formula reads as specced when those land.
--   A post's campus is its author's university, lowercased (the key campus_places uses).
--
-- ── get_campus_feed(p_offset, p_limit) ──
--   Reads feed_scores for the viewer's campus (verified campus, else self-declared). At read time:
--     • +0.4 inside the bracket — score = freshness × (base + 0.4) — when the viewer is an active
--       member of the post's circle/room or a friend of its author;
--     • diversity, per page of p_limit: an author's 1st post on a page ×1.0, 2nd ×0.5, 3rd+ ×0.2;
--       never 3 in a row from the same circle/room (across page boundaries too);
--     • the same gates as get_agora_feed: can_see_agora_post (room posts by their room, the rest by
--       their dial), blocks both ways, disabled authors out, and the 'log' rule that a campus-dial
--       post reaches you only when you are VERIFIED at the author's campus. Posts you reported are
--       dropped for you.
--   Pages by OFFSET over the one feed_scores snapshot (all rows share computed_at), so pages do not
--   shuffle while scrolling inside a refresh window. The greedy re-order is deterministic for a given
--   p_limit; the client must keep p_limit fixed across pages. Reach is capped at 250 posts.
--   Returns get_agora_feed's exact columns + score.
--   COLD START is the client's call (27 §3 Agent 4): fewer than 15 rows on the first page → fall
--   back to Latest, with the pulse card still on top. Nothing in the UI says so.
--
-- ── get_campus_pulse() → {active_people_24h, locked_in_now, topics:[{tag, people}]} ──
--   active_people_24h — distinct people of the campus who opened the app, checked in, locked in,
--                       posted or shared presence in the last 24 h;
--   locked_in_now     — distinct people of the campus in an active, unpaused lock-in who show
--                       live status;
--   both are NULL under 25 (client: "Campus waking up"), never a small number.
--   topics            — hashtags + keywords from the last 24 h of captions on posts that reach
--                       past friends (public/campus dial; open circles; never a campfire/room),
--                       ranked by DISTINCT posters, min 3, stopworded, top 8. Only for viewers
--                       verified at the campus (campus-dial words are theirs to see), else [].
--   active_people_24h + topics are cached for 10 min in campus_pulse_cache by the same cron job;
--   a cache older than 15 min (or none) is computed live. locked_in_now is always live.
--
-- pg_cron is guarded: on a database without it (PGlite checks) the job is skipped with a warning.
--
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

-- ─────────────────────────── tables ───────────────────────────
create table if not exists public.feed_scores (
  post_id uuid primary key references public.agora_posts (id) on delete cascade,
  campus text not null,
  score double precision not null,
  -- The two factors, so the read-time +0.4 can go inside the bracket.
  freshness double precision not null,
  base double precision not null,
  author_id uuid not null,
  forest_id uuid,
  campfire_id uuid,
  post_created_at timestamptz not null,
  computed_at timestamptz not null
);

create index if not exists feed_scores_campus_score_idx on public.feed_scores (campus, score desc);

create table if not exists public.campus_pulse_cache (
  campus text primary key,
  active_people_24h integer not null,
  topics jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null
);

-- Server-only. RLS on with no policies, and no client grants at all.
alter table public.feed_scores enable row level security;
alter table public.campus_pulse_cache enable row level security;
revoke all on table public.feed_scores from public, anon, authenticated;
revoke all on table public.campus_pulse_cache from public, anon, authenticated;

-- ─────────────────────────── campus_pulse_compute (internal) ───────────────────────────
-- Raw, unfloored numbers for one campus. Called only from definer bodies; closed to clients.
create or replace function public.campus_pulse_compute(p_campus text)
 returns jsonb
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  with people as (
    select pp.id from profiles pp
     where lower(nullif(btrim(pp.university), '')) = p_campus
       and not coalesce(pp.is_disabled, false)
  ),
  active as (
    select up.user_id as uid from user_presence up
     where up.last_seen_at > now() - interval '24 hours'
    union
    select ci.user_id from check_ins ci
     where ci.created_at > now() - interval '24 hours' and ci.removed_at is null
    union
    select ls.user_id from lock_in_sessions ls
     where ls.started_at > now() - interval '24 hours' or ls.status = 'active'
    union
    select ap.user_id from agora_posts ap
     where ap.created_at > now() - interval '24 hours'
    union
    select pr.user_id from presence pr
     where pr.updated_at > now() - interval '24 hours' and pr.visibility <> 'off'
  ),
  posts as (
    select ap.user_id, ap.body
      from agora_posts ap
      join people pe on pe.id = ap.user_id
      left join forests fo on fo.id = ap.forest_id
     where ap.created_at > now() - interval '24 hours'
       and nullif(btrim(ap.body), '') is not null
       and ap.campfire_id is null
       and ap.visibility in ('public', 'campus')
       and (ap.forest_id is null or (fo.removed_at is null and fo.visibility = 'open'))
  ),
  toks as (
    select distinct po.user_id, t.tok
      from posts po
      cross join lateral (
        select lower(m.m[1]) as tok
          from regexp_matches(po.body, '#([[:alnum:]_]{2,30})', 'g') as m(m)
        union
        select w.w
          from regexp_split_to_table(
                 lower(regexp_replace(po.body, '#[[:alnum:]_]+', ' ', 'g')), '[^[:alnum:]]+') as w(w)
         where length(w.w) between 4 and 24
      ) t
     where t.tok !~ '^[0-9_]+$'
       and t.tok <> all (array[
         'about','after','again','also','always','another','anyone','back','because','been','before',
         'being','best','better','cant','come','could','didnt','does','doing','done','dont','down',
         'each','even','every','feel','feeling','first','from','getting','going','gonna','good','gotta',
         'great','have','having','here','hours','into','just','know','last','like','little','long',
         'lots','made','make','many','more','most','much','need','never','next','nice','only','other',
         'over','really','right','same','session','should','since','some','still','such','sure','take',
         'than','thank','thanks','that','thats','their','them','then','there','these','they','thing',
         'things','think','this','those','time','today','tomorrow','tonight','very','want','week',
         'well','went','were','what','when','where','which','while','will','with','would','yeah',
         'year','yesterday','your','youre','philoi','locked','lock','lockin'
       ])
  ),
  topics as (
    select t.tok, count(distinct t.user_id)::int as people
      from toks t
     group by t.tok
    having count(distinct t.user_id) >= 3
     order by 2 desc, 1
     limit 8
  )
  select jsonb_build_object(
    'active_people_24h',
      (select count(distinct a.uid)::int from active a join people pe on pe.id = a.uid),
    'topics',
      coalesce((select jsonb_agg(jsonb_build_object('tag', tp.tok, 'people', tp.people)
                                 order by tp.people desc, tp.tok) from topics tp), '[]'::jsonb)
  );
$function$;

revoke all on function public.campus_pulse_compute(text) from public, anon, authenticated;

-- ─────────────────────────── refresh_feed_scores (cron) ───────────────────────────
create or replace function public.refresh_feed_scores()
 returns integer
 language plpgsql
 volatile
 security definer
 set search_path to 'public'
as $function$
declare
  v_at timestamptz := now();
  v_n integer;
begin
  -- One snapshot: readers see the old set or the new one, never half of each.
  delete from feed_scores fs where fs.post_id is not null;

  insert into feed_scores
    (post_id, campus, score, freshness, base, author_id, forest_id, campfire_id, post_created_at, computed_at)
  select ap.id,
         lower(btrim(au.university)),
         fr.f * (q.quality + c.community + pl.place),
         fr.f,
         q.quality + c.community + pl.place,
         ap.user_id, ap.forest_id, ap.campfire_id, ap.created_at, v_at
    from agora_posts ap
    join profiles au on au.id = ap.user_id
    cross join lateral (
      select power(0.5::double precision,
                   greatest(0, extract(epoch from (v_at - ap.created_at)))::double precision / 3600.0 / 18.0) as f
    ) fr
    cross join lateral (
      select
        coalesce((select percentile_cont(0.5) within group (order by pv.dwell_ms)
                    from post_views pv
                   where pv.post_id = ap.id and pv.viewer_id <> ap.user_id), 0) / 1000.0 as median_dwell_s,
        (select count(*) from agora_post_cheers ch
          where ch.post_id = ap.id and ch.user_id <> ap.user_id) as cheers,
        (select count(distinct cm.user_id) from agora_comments cm
          where cm.post_id = ap.id and cm.deleted_at is null and cm.user_id <> ap.user_id) as commenters,
        0::bigint as saves,
        0::int as extra_tagged_people,
        (ap.attach_kind in ('lockin', 'video')
          or exists (select 1 from jsonb_array_elements(
                        case when jsonb_typeof(ap.attachments) = 'array' then ap.attachments else '[]'::jsonb end) a
                      where a ->> 'kind' in ('lockin', 'video'))) as has_session
    ) e
    cross join lateral (
      select 1.0 * ln(1 + e.median_dwell_s / 3.0)
           + 0.6 * ln(1 + e.cheers)
           + 0.8 * ln(1 + e.commenters)
           + 0.5 * ln(1 + e.saves) as quality
    ) q
    cross join lateral (
      select (case when ap.forest_id is not null or ap.campfire_id is not null then 1.5 else 0 end)
           + least(1.6, 0.4 * e.extra_tagged_people)
           + (case when e.has_session then 0.8 else 0 end) as community
    ) c
    cross join lateral (
      select case when ap.place_id is not null then 0.6 else 0 end as place
    ) pl
   where ap.created_at > v_at - interval '72 hours'
     and nullif(btrim(au.university), '') is not null
     and not coalesce(au.is_disabled, false)
     -- Hidden by a moderator.
     and not exists (select 1 from moderation_reports mr
                      where mr.reported_agora_post_id = ap.id and mr.status = 'actioned')
     -- Reported by two or more people (dismissed reports don't count).
     and (select count(distinct mr.reporter_id) from moderation_reports mr
           where mr.reported_agora_post_id = ap.id and mr.status <> 'dismissed') < 2;
  get diagnostics v_n = row_count;

  -- The pulse cache, per campus that has places.
  insert into campus_pulse_cache as pc (campus, active_people_24h, topics, computed_at)
  select cps.campus, (x.j ->> 'active_people_24h')::int, x.j -> 'topics', v_at
    from (select distinct cp.campus from campus_places cp where cp.active) cps
    cross join lateral (select campus_pulse_compute(cps.campus) as j) x
  on conflict (campus) do update
     set active_people_24h = excluded.active_people_24h,
         topics = excluded.topics,
         computed_at = excluded.computed_at;

  -- Dwell telemetry retention (0345).
  delete from post_views pv where pv.day < (v_at at time zone 'utc')::date - 90;

  return v_n;
end;
$function$;

revoke all on function public.refresh_feed_scores() from public, anon, authenticated;

-- ─────────────────────────── get_campus_feed ───────────────────────────
create or replace function public.get_campus_feed(p_offset integer default 0, p_limit integer default 20)
 returns table(item_type text, id uuid, user_id uuid, display_name text, handle text, avatar_url text,
               university text, rank_tier text, rank_division integer, visibility text, body text,
               photo_path text, attach_kind text, attach_snapshot jsonb, attachments jsonb, cheers bigint,
               cheered boolean, comments bigint, created_at timestamp with time zone, audience text,
               audience_ref_id uuid, audience_name text, audience_emoji text, score double precision)
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
-- Every table reference is alias-qualified: the OUT names (id, user_id, body, visibility, score,
-- created_at, university, attachments, audience…) shadow the same-named columns in this body.
declare
  v_me uuid := auth.uid();
  v_campus text;
  v_vcampus text;
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_reach integer;
  v_ids uuid[];
  v_adj double precision[];
  v_author uuid[];
  v_circle uuid[];
  v_used boolean[];
  v_n integer;
  v_out_ids uuid[] := '{}';
  v_out_score double precision[] := '{}';
  v_page_authors uuid[] := '{}';
  v_prev1 uuid;
  v_prev2 uuid;
  v_step integer;
  v_i integer;
  v_best integer;
  v_best_val double precision;
  v_fb integer;
  v_fb_val double precision;
  v_val double precision;
  v_cnt integer;
begin
  if v_me is null then
    return;
  end if;
  v_reach := least(v_offset + v_limit, 250);
  if v_offset >= v_reach then
    return;
  end if;

  select coalesce(my_verified_campus(), lower(nullif(btrim(pm.university), ''))), my_verified_campus()
    into v_campus, v_vcampus
    from profiles pm where pm.id = v_me;
  if v_campus is null then
    return;
  end if;

  -- The candidates, gated exactly like get_agora_feed, with the viewer's +0.4 applied.
  select array_agg(c.pid order by c.adj desc, c.pcreated desc, c.pid desc),
         array_agg(c.adj order by c.adj desc, c.pcreated desc, c.pid desc),
         array_agg(c.author order by c.adj desc, c.pcreated desc, c.pid desc),
         array_agg(c.circle order by c.adj desc, c.pcreated desc, c.pid desc)
    into v_ids, v_adj, v_author, v_circle
    from (
      select fs.post_id as pid,
             fs.post_created_at as pcreated,
             fs.author_id as author,
             coalesce(fs.forest_id, fs.campfire_id) as circle,
             fs.freshness * (fs.base
               + case when (fs.forest_id is not null and exists (
                              select 1 from forest_members fm
                               where fm.forest_id = fs.forest_id and fm.user_id = v_me and fm.status = 'active'))
                        or (fs.campfire_id is not null and exists (
                              select 1 from group_members gm
                               where gm.group_id = fs.campfire_id and gm.user_id = v_me))
                        or (fs.author_id <> v_me and exists (
                              select 1 from friend_requests fr
                               where fr.status = 'accepted'
                                 and ((fr.requester_id = v_me and fr.recipient_id = fs.author_id)
                                   or (fr.recipient_id = v_me and fr.requester_id = fs.author_id))))
                      then 0.4 else 0 end) as adj
        from feed_scores fs
        join agora_posts ap on ap.id = fs.post_id
        join profiles au on au.id = ap.user_id
       where fs.campus = v_campus
         and can_see_agora_post(ap.user_id, ap.visibility, ap.forest_id, ap.campfire_id, v_me)
         and not exists (
           select 1 from blocked_users bu
            where (bu.blocker_id = v_me and bu.blocked_id = ap.user_id)
               or (bu.blocker_id = ap.user_id and bu.blocked_id = v_me))
         and not coalesce(au.is_disabled, false)
         and (ap.visibility <> 'campus'
              or ap.user_id = v_me
              or (v_vcampus is not null and lower(nullif(btrim(au.university), '')) = v_vcampus))
         and not exists (
           select 1 from moderation_reports mr
            where mr.reporter_id = v_me and mr.reported_agora_post_id = ap.id)
       order by 5 desc, fs.post_created_at desc, fs.post_id desc
       limit 250
    ) c;

  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then
    return;
  end if;
  v_used := array_fill(false, array[v_n]);
  v_reach := least(v_reach, v_n);

  -- Greedy diversity: at each slot take the best remaining post after the author's per-page
  -- multiplier, skipping one that would make 3 in a row from the same circle/room unless nothing
  -- else is left.
  for v_step in 1 .. v_reach loop
    if (v_step - 1) % v_limit = 0 then
      v_page_authors := '{}';
    end if;
    v_best := null; v_best_val := null; v_fb := null; v_fb_val := null;
    for v_i in 1 .. v_n loop
      continue when v_used[v_i];
      v_cnt := coalesce(cardinality(array_positions(v_page_authors, v_author[v_i])), 0);
      v_val := v_adj[v_i] * (case when v_cnt = 0 then 1.0 when v_cnt = 1 then 0.5 else 0.2 end);
      if v_fb is null or v_val > v_fb_val then
        v_fb := v_i; v_fb_val := v_val;
      end if;
      -- IS NOT DISTINCT FROM, not =: at the top of the feed (or after a solo post) prev is null, and
      -- a null comparison here would silently push every circle post to the end.
      if not (v_circle[v_i] is not null
              and v_prev1 is not distinct from v_circle[v_i]
              and v_prev2 is not distinct from v_circle[v_i])
         and (v_best is null or v_val > v_best_val) then
        v_best := v_i; v_best_val := v_val;
      end if;
    end loop;
    if v_best is null then
      v_best := v_fb; v_best_val := v_fb_val;
    end if;
    v_used[v_best] := true;
    v_out_ids := v_out_ids || v_ids[v_best];
    v_out_score := v_out_score || v_best_val;
    v_page_authors := v_page_authors || v_author[v_best];
    v_prev2 := v_prev1;
    v_prev1 := v_circle[v_best];
  end loop;

  return query
  select 'post'::text,
         ap.id,
         ap.user_id,
         p.display_name,
         p.handle,
         p.avatar_url,
         p.university,
         rt.tier,
         rt.division,
         ap.visibility,
         nullif(btrim(ap.body), ''),
         ap.photo_path,
         ap.attach_kind,
         ap.attach_snapshot,
         agora_attachments_json(ap.attachments, ap.attach_kind, ap.attach_ref_id, ap.attach_key, ap.attach_snapshot),
         (select count(*) from agora_post_cheers apc where apc.post_id = ap.id),
         exists (select 1 from agora_post_cheers apc where apc.post_id = ap.id and apc.user_id = v_me),
         (select count(*) from agora_comments c where c.deleted_at is null and c.post_id = ap.id),
         ap.created_at,
         ap.audience,
         coalesce(ap.campfire_id, ap.forest_id),
         coalesce(g.name, fo.name),
         coalesce(g.emoji, fo.emoji),
         o.sc
    from unnest(v_out_ids[v_offset + 1 : v_reach], v_out_score[v_offset + 1 : v_reach])
         with ordinality as o(pid, sc, ord)
    join agora_posts ap on ap.id = o.pid
    join profiles p on p.id = ap.user_id
    left join rank_thresholds rt on rt.rank_index = rank_index_for_score(live_rank_xp(ap.user_id))
    left join groups g on g.id = ap.campfire_id
    left join forests fo on fo.id = ap.forest_id
   order by o.ord;
end;
$function$;

revoke all on function public.get_campus_feed(integer, integer) from public, anon;
grant execute on function public.get_campus_feed(integer, integer) to authenticated;

-- ─────────────────────────── get_campus_pulse ───────────────────────────
create or replace function public.get_campus_pulse()
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_campus text;
  v_vcampus text;
  v_active integer;
  v_topics jsonb;
  v_locked integer;
  v_raw jsonb;
begin
  if v_me is null then
    return jsonb_build_object('active_people_24h', null, 'locked_in_now', null, 'topics', '[]'::jsonb);
  end if;

  select coalesce(my_verified_campus(), lower(nullif(btrim(pm.university), ''))), my_verified_campus()
    into v_campus, v_vcampus
    from profiles pm where pm.id = v_me;
  if v_campus is null then
    return jsonb_build_object('active_people_24h', null, 'locked_in_now', null, 'topics', '[]'::jsonb);
  end if;

  select pc.active_people_24h, pc.topics into v_active, v_topics
    from campus_pulse_cache pc
   where pc.campus = v_campus and pc.computed_at > now() - interval '15 minutes';
  if not found then
    v_raw := campus_pulse_compute(v_campus);
    v_active := (v_raw ->> 'active_people_24h')::int;
    v_topics := v_raw -> 'topics';
  end if;

  select count(distinct ls.user_id)::int into v_locked
    from lock_in_sessions ls
    join profiles lp on lp.id = ls.user_id
   where ls.status = 'active'
     and not coalesce(ls.paused, false)
     and lower(nullif(btrim(lp.university), '')) = v_campus
     and coalesce(lp.show_live_status, true)
     and not coalesce(lp.is_disabled, false);

  return jsonb_build_object(
    -- The 25-person floor: a campus total is a number only when it can't point at anyone.
    'active_people_24h', case when v_active >= 25 then v_active end,
    'locked_in_now', case when v_locked >= 25 then v_locked end,
    'topics', case when v_vcampus is not null and v_vcampus = v_campus then coalesce(v_topics, '[]'::jsonb)
                   else '[]'::jsonb end
  );
end;
$function$;

revoke all on function public.get_campus_pulse() from public, anon;
grant execute on function public.get_campus_pulse() to authenticated;

-- ─────────────────────────── cron ───────────────────────────
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'philoi-feed-scores-refresh';
    perform cron.schedule('philoi-feed-scores-refresh', '*/10 * * * *', 'select public.refresh_feed_scores()');
  else
    raise warning '0346: pg_cron missing — feed_scores will not refresh on its own';
  end if;
end;
$cron$;

-- First fill, so For campus has a snapshot before the first tick.
select public.refresh_feed_scores();

-- ─────────────────────────── self-checks ───────────────────────────
do $assert$
begin
  if has_function_privilege('anon', 'public.get_campus_feed(integer, integer)', 'execute')
     or not has_function_privilege('authenticated', 'public.get_campus_feed(integer, integer)', 'execute')
     or has_function_privilege('anon', 'public.get_campus_pulse()', 'execute')
     or not has_function_privilege('authenticated', 'public.get_campus_pulse()', 'execute') then
    raise exception '0346: client RPC grants are wrong';
  end if;
  if has_function_privilege('authenticated', 'public.refresh_feed_scores()', 'execute')
     or has_function_privilege('anon', 'public.refresh_feed_scores()', 'execute')
     or has_function_privilege('authenticated', 'public.campus_pulse_compute(text)', 'execute')
     or has_function_privilege('anon', 'public.campus_pulse_compute(text)', 'execute') then
    raise exception '0346: internal functions must be closed to clients';
  end if;
  if has_table_privilege('authenticated', 'public.feed_scores', 'select')
     or has_table_privilege('anon', 'public.feed_scores', 'select')
     or has_table_privilege('authenticated', 'public.campus_pulse_cache', 'select') then
    raise exception '0346: feed_scores / campus_pulse_cache must be server-only';
  end if;
end;
$assert$;
