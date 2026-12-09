-- 0319 — Strava data is owner-only (CORE-1 §B, Strava API Agreement; INTEGRATIONS_CHECK.md §2)
--
-- RULE: a check_ins row with source = 'strava' is shown to its owner and to nobody else. It still
-- counts for the owner's own history, Patterns, streak, XP and rank. Enforced here, in RLS and in
-- the SECURITY DEFINER functions that serve other people — not in the UI.
--
-- Prod state when written (read-only, 2026-12-09): 21 strava rows from 2 users (all with
-- distance_m), 448 manual rows. Zero strava rows in check_in_circles, agora_posts or messages, and
-- no live social challenge with a strava user in it — so nothing already shared has to be pulled.
--
-- ─────────────────────────────── DECISIONS ───────────────────────────────
-- "Shared" = a number or row another person sees. Two patterns are used:
--   (a) OWNER-CONDITIONAL — one person's profile surfaces. `(source <> 'strava' or subject = auth.uid())`:
--       you still see your own Strava, everyone else sees you without it.
--   (b) ALWAYS EXCLUDE — comparative / pooled outputs (boards, challenges, campfire + campus
--       aggregates). Excluded for every row INCLUDING the viewer's own, so a board reads the same to
--       everyone and the owner's row is not ranked on numbers the others' rows can't include.
--
-- RLS
--   check_ins "check_ins: read if circle-mate" — owner keeps every own row; circle-mates AND admins
--     no longer get source='strava' rows. (Admins excluded too: the agreement has no moderation
--     carve-out, and a Strava row can no longer reach anything reportable.) The policies on
--     reactions / check_in_photos / check_in_workout_sets read check_ins through an EXISTS that
--     runs under this policy, so they follow automatically.
--
-- CAMPFIRE
--   accrue_campfire_xp (trigger)   (b) a Strava session adds nothing to the shared campfire level.
--   notify_group_of_check_in (trg) a Strava import no longer pushes "X locked in" to circle-mates.
--   get_campfire_preview           (b) never one of the 4 recent photos.
--   get_campfire_stats             (b) "locked in today" + avg hours/day exclude Strava.
--   get_my_campfire_heat           (b) same "locked in today" definition as get_campfire_stats.
-- AGORA / SHARING (stickers, feed cards, chat)
--   agora_attachment_snapshot      'lockin' branch returns null for a Strava row -> create_agora_post
--                                  refuses it. No feed card can carry one.
--   post_session_to_agora          refuses a Strava session with a readable message.
--   get_agora_lockins              the share picker (Agora composer + chat "from log") never offers one.
--   messages trigger (NEW)         messages_refuse_strava_lockin: a chat message cannot point at one.
-- CHALLENGES (always shared: every score is shown to other racers)
--   challenge_metric_value (3-arg + 4-arg)   (b) lockin_time / distance / xp exclude Strava.
--   social_challenge_score (4-arg + 5-arg)   (b) same.
--   challenge_racer_score                    (b) collective count excludes Strava; metric races go
--                                            through challenge_metric_value.
--   get_group_challenge_watch                (b) its plain count branch.
--   NOTE: a baseline captured BEFORE 0319 may include Strava; progress floors at 0. No live race has
--   a Strava user today, so no running race is affected.
-- BOARDS
--   season_score                   (b) it IS the board score (global / group / university / program /
--                                  search boards, placements, daily placement push, board position,
--                                  university totals, user_metric 'season_xp'). Nothing owner-only
--                                  reads it: the season card and XP displays read check_ins directly.
--   user_metric                    (b) every check_ins metric (feeds get_metric_leaderboard + versus).
--   get_global/university/group_leaderboard, get_my_circle_ranks
--                                  (b) check_ins_this_week excludes Strava.
--   get_gym_board                  (b) the 'week' XP window excludes Strava.
-- CAMPUS / DISCOVERY
--   get_campus_week_log            (b) campus hours/moments and "most active club" exclude Strava.
--   lockin_window_count            (b) "N people locking in X" excludes Strava.
--   grind_alike_rows               (a) on c.user_id = p_viewer: candidates' mixes exclude Strava, the
--                                  viewer's own mix keeps it (shown only to the viewer).
--   milestone_effort               (b) the effort numbers are frozen into a posted milestone (and the
--                                  owner's preview of it), so they exclude Strava.
-- PROFILE (one person, viewed by anyone)
--   get_profile_stats, get_user_lockin_stats, get_user_lock_in_photos, get_discipline_mix,
--   get_profile_identity (week XP trend), get_trophy_hall (lock-in count / time),
--   live_status ("last active")    (a) owner-conditional.
--   get_user_lock_in_photos ALSO FIXED: its non-owner branch read `where id = p_user_id`, which
--     collides with the RETURNS TABLE `id` column -> 42702 for every viewer but the owner (reproduced
--     read-only against prod 2026-12-09). Qualified as pr.id, so other people's photo grids now work
--     as designed (photo_visibility-gated) — minus Strava rows.
--   get_my_friends                 (b) a friend's last_lockin_at excludes Strava.
--
-- CHECKED AND LEFT ALONE
--   Already manual-only: get_my_week_vs_last, get_friends_recent_effort, people_week_stats,
--     get_group_week_hours, gym_board_sessions, notify_session_complete, friend_patterns (0316),
--     check_in_stamp_place (0316).
--   Owner-only reads (auth.uid() / own trigger): get_my_lockin_stats, get_my_ranks, get_my_season_card,
--     get_my_ladder_status, get_coach_context, get_weekly_recap, get_or_create_daily_fire,
--     get_pass_achievement_progress, start/stop_lock_in_session, credit_* goal crediting,
--     recompute_*streak*, handle_check_in_insert, set_my_check_in_caption, post_check_in_to_circle
--     (posting is the owner's act; the row is then invisible to the circle anyway), delete_my_account,
--     dev_*, economy_* (relics, pass, rank tracking), evaluate_pass_achievements.
--   RANK (lifetime belt, deliberately unchanged — "rank is a lifetime climb", live_rank_xp must equal
--     universal_score): universal_score, domain_score, live_rank_xp, ladder_week_xp, ladder_active_days,
--     run_rank_consistency_sweep. Consequence: the TIER badge others see (boards, friends, profile)
--     and the gym board's 'all' window (live_rank_xp) still reflect lifetime XP that includes
--     Strava-earned XP. It is a coarse derivative, not distance/time; flagged for Noah.
--   Moderation/internal: admin_resolve_report, snapshot_reported_content, notify_reaction (to the
--     owner), notify_stale_lock_ins, notify_streaks_at_risk, check_in_qualifies_for_challenge (also
--     feeds the owner's own goal sync, so the Strava exclusion lives in the challenge scorers instead),
--     economy_locked_in_with_friend + snapshot_check_in_circles (lock_in_sessions / link rows only).
--   Not Strava-fed: place_busy_* / take_place_busy_snapshot (presence counts), check_in_places
--     (manual rows only, own-rows RLS), synced_activity_details (own-rows RLS).
--
-- SPLICING: every restated function is the LIVE body (pg_get_functiondef, read 2026-12-09) with only
-- the lines marked `0319` added; CRLF line endings some bodies were stored with are normalised to LF.
-- Each is guarded by the md5 of the live prosrc it was spliced from — a mismatch means a sibling
-- changed it since, so re-splice instead of reverting them. Signatures are identical, so CREATE OR
-- REPLACE keeps each function's ACL; the assertion block proves no ACL changed.

-- ─────────────────────────────── 0. Splice guards ───────────────────────────────

do $guard$
declare
  r record;
  v_md5 text;
  v_qual text;
begin
  for r in select * from (values
    ('public.accrue_campfire_xp()', '4ae8b2492dc86f1e3e9c5ff7ec8cf68a'),
    ('public.get_campfire_preview(uuid)', '2f22e7b6b505f8a1fd52d2fe9c5611b1'),
    ('public.get_campfire_stats(uuid)', '23151c883320aabd8963f986f34fcb07'),
    ('public.get_my_campfire_heat()', '40e13aac4a1fb26533293a2a67b09aea'),
    ('public.notify_group_of_check_in()', 'ebd85c4b104f2b22a7c914802f15ffdc'),
    ('public.agora_attachment_snapshot(uuid,text,uuid,text)', 'd91037702a8c7c0f764f984c8e81d79a'),
    ('public.post_session_to_agora(uuid,text,text[],text,uuid,uuid)', '1bafbedc9737900a24e0c976a9be9ff1'),
    ('public.get_agora_lockins(integer)', '84bfd990b4f41c8d74f79a0a9f7f3820'),
    ('public.challenge_metric_value(text,uuid,timestamp with time zone)', '891df4e8361d1322f323eb33df2dec50'),
    ('public.challenge_metric_value(text,uuid,timestamp with time zone,text)', '6087f85e799d01cc945708074318be50'),
    ('public.social_challenge_score(uuid,text,timestamp with time zone,timestamp with time zone)', '15e39a1e1f1ba956742c441e7977abd1'),
    ('public.social_challenge_score(uuid,text,timestamp with time zone,timestamp with time zone,text)', 'b28c2034c2ef636a6a11b5bc2064074e'),
    ('public.challenge_racer_score(uuid,uuid)', '536fcf397f50171a5cbef78455ab138c'),
    ('public.get_group_challenge_watch(uuid)', '45b722f604aed4706518a62151ae7f15'),
    ('public.season_score(uuid)', '625a7e4645b7f87b39661dfcb0367707'),
    ('public.user_metric(uuid,text,text)', 'c7d8963b022820f65e231d3ffafd1d9f'),
    ('public.get_global_leaderboard(integer)', 'e85a256446f5f94ae5de733bd681d950'),
    ('public.get_university_leaderboard(text,integer)', '4d15a9a9193bf19f9e439e763bef1a6d'),
    ('public.get_group_leaderboard(uuid)', '5bf7fae4ef5cabfbcde061c1f4432efa'),
    ('public.get_my_circle_ranks()', 'a59bb305ec883df36e8af022de9a3e64'),
    ('public.get_gym_board(text,text)', 'ec6a9a9d54e268820fd0f0a3efcfafcf'),
    ('public.get_campus_week_log(integer)', '6fc350e313805e60926e9bfd4aaa2431'),
    ('public.lockin_window_count(text,text,timestamp with time zone,integer)', '199d43cb1f32708720f11e6b98c8c70b'),
    ('public.milestone_effort(uuid)', '5d551c4a657e4197f8b5578004d9983a'),
    ('public.get_my_friends()', '478866366ab3e153c2a387d15d3c420c'),
    ('public.get_profile_stats(uuid)', 'ebe084b85ffdf7d8e7033243dde7e44d'),
    ('public.get_user_lockin_stats(uuid)', 'acbe4de617c115741ead509be1f6cbc2'),
    ('public.get_user_lock_in_photos(uuid,integer)', '8e9e9728fa6d9293b711ccaf41784ec7'),
    ('public.get_discipline_mix(uuid,text)', '7b1e9d9caf69772d6d3b1f93e5554ce3'),
    ('public.get_profile_identity(uuid)', 'aad955c747cb24a20c5e5a63b6d114fa'),
    ('public.get_trophy_hall(uuid)', 'd4aeadc809896adb2b21d9ce48f0e877'),
    ('public.grind_alike_rows(uuid,uuid,text)', '96a81f47d5a0273b6bd06ce608dfd282'),
    ('public.live_status(uuid)', 'd9f5bf977b7cee7dc5103e85e93d5e51')
  ) t(sig, md5) loop
    select md5(p.prosrc) into v_md5 from pg_proc p where p.oid = to_regprocedure(r.sig);
    if v_md5 is null then
      raise exception '0319: % does not exist; re-splice from live', r.sig;
    end if;
    if v_md5 is distinct from r.md5 then
      raise exception '0319: % changed since 2026-12-09 (md5 %, expected %); re-splice from live', r.sig, v_md5, r.md5;
    end if;
  end loop;

  select pol.qual into v_qual from pg_policies pol
   where pol.schemaname = 'public' and pol.tablename = 'check_ins'
     and pol.policyname = 'check_ins: read if circle-mate' and pol.cmd = 'SELECT';
  if v_qual is distinct from '((user_id = auth.uid()) OR is_circle_mate_of(user_id) OR is_admin())' then
    raise exception '0319: check_ins select policy changed since 2026-12-09 (now %); re-read it first', v_qual;
  end if;
  if (select count(*) from pg_policies pol
       where pol.schemaname = 'public' and pol.tablename = 'check_ins' and pol.cmd in ('SELECT', 'ALL')) <> 1 then
    raise exception '0319: expected exactly one SELECT policy on check_ins; another would OR past this one';
  end if;
end
$guard$;

-- ─────────────────────────────── 1. check_ins RLS ───────────────────────────────
-- Same name (client comments and earlier notes refer to it). Owner: every own row. Everyone the old
-- policy admitted (circle-mates, admins): only non-Strava rows.

drop policy "check_ins: read if circle-mate" on public.check_ins;
create policy "check_ins: read if circle-mate" on public.check_ins
  for select
  using (
    user_id = auth.uid()
    or ((is_circle_mate_of(user_id) or is_admin()) and source <> 'strava')
  );

-- ─────────────────────────────── 2. Chat can't point at a Strava session ───────────────────────────────
-- A lock-in shared into a campfire chat travels as attach_ref_id only; the card is fetched under
-- check_ins RLS, so a Strava one would render to everyone else as "that lock-in isn't around any
-- more". Refuse it at the door instead of mislabelling it.

create or replace function public.messages_refuse_strava_lockin()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if new.attach_kind = 'lockin' and new.attach_ref_id is not null
     and exists (select 1 from check_ins c where c.id = new.attach_ref_id and c.source = 'strava') then
    raise exception 'Strava sessions stay private to you.' using errcode = '42501';
  end if;
  return new;
end;
$fn$;

revoke all on function public.messages_refuse_strava_lockin() from public, anon, authenticated;

drop trigger if exists messages_refuse_strava_lockin on public.messages;
create trigger messages_refuse_strava_lockin
  before insert or update of attach_kind, attach_ref_id on public.messages
  for each row execute function public.messages_refuse_strava_lockin();

-- ─────────────────────────────── 3. Restated functions (live body + 0319 lines) ───────────────────────────────

-- accrue_campfire_xp()  (live md5 4ae8b2492dc86f1e3e9c5ff7ec8cf68a)
CREATE OR REPLACE FUNCTION public.accrue_campfire_xp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_duration integer;
  v_xp numeric;
begin
  select duration_seconds, xp_earned into v_duration, v_xp
  from check_ins where id = new.check_in_id
    and source <> 'strava';  -- 0319 · Strava is owner-only: a Strava session never feeds a shared campfire level.

  -- Lock-ins only (per spec: "each lock-in feeds the campfire's shared level"), not old
  -- plain photo check-ins.
  if v_duration is null then
    return new;
  end if;

  insert into campfire_levels (group_id, xp)
  values (new.circle_id, v_xp)
  on conflict (group_id) do update
    set xp = campfire_levels.xp + excluded.xp, updated_at = now();

  return new;
end;
$function$;

-- get_campfire_preview(uuid)  (live md5 2f22e7b6b505f8a1fd52d2fe9c5611b1)
CREATE OR REPLACE FUNCTION public.get_campfire_preview(p_group_id uuid)
 RETURNS TABLE(group_id uuid, name text, emoji text, privacy text, is_member boolean, member_count bigint, active_lock_in_count bigint, campfire_level integer, member_names text[], recent_photo_urls text[], has_pending_request boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_group groups;
  v_is_member boolean;
begin
  select * into v_group from groups where id = p_group_id;
  if v_group.id is null then
    raise exception 'Campfire not found.';
  end if;

  v_is_member := is_group_member(p_group_id);
  if not v_is_member and v_group.privacy = 'private' then
    raise exception 'That campfire is private.';
  end if;

  return query
  select
    v_group.id,
    v_group.name,
    v_group.emoji,
    v_group.privacy,
    v_is_member,
    (select count(*) from group_members gm where gm.group_id = v_group.id),
    (select count(*) from lock_in_sessions ls where ls.circle_id = v_group.id and ls.status = 'active'),
    campfire_level_for_xp(coalesce((select cl.xp from campfire_levels cl where cl.group_id = v_group.id), 0)),
    (select coalesce(array_agg(p.display_name), '{}') from (
      select gm.user_id from group_members gm where gm.group_id = v_group.id limit 6
    ) m join profiles p on p.id = m.user_id),
    (select coalesce(array_agg(ci.photo_url), '{}') from (
      select cic.check_in_id, cic.posted_at from check_in_circles cic where cic.circle_id = v_group.id
      order by cic.posted_at desc limit 4
    ) recent
    join check_ins ci on ci.id = recent.check_in_id
    join profiles poster on poster.id = ci.user_id
    where ci.photo_url is not null and (v_is_member or poster.photo_visibility = 'everyone')
      and ci.source <> 'strava'),  -- 0319 · Strava is owner-only
    exists (
      select 1 from group_join_requests r
      where r.group_id = v_group.id and r.user_id = auth.uid() and r.status = 'pending'
    );
end;
$function$;

-- get_campfire_stats(uuid)  (live md5 23151c883320aabd8963f986f34fcb07)
CREATE OR REPLACE FUNCTION public.get_campfire_stats(p_group_id uuid)
 RETURNS TABLE(member_count integer, locked_in_today integer, avg_streak numeric, avg_hours_per_day numeric, live_challenges integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    (select count(*)::int from group_members gm where gm.group_id = p_group_id),
    -- Same "locked in today" definition as get_my_campfire_heat(): a member with any surviving
    -- check-in dated today. The heat gauge and this counter must never disagree on screen.
    (select count(distinct gm.user_id)::int
       from group_members gm
       join check_ins ci on ci.user_id = gm.user_id
      where gm.group_id = p_group_id
        and (ci.created_at at time zone 'utc')::date = current_date
        and ci.removed_at is null
        and ci.source <> 'strava'),  -- 0319 · Strava is owner-only
    (select coalesce(round(avg(p.current_streak), 0), 0)
       from group_members gm
       join profiles p on p.id = gm.user_id
      where gm.group_id = p_group_id),
    -- Hours locked in per member per day, averaged over the trailing week. Divided by the CURRENT
    -- member count, so a fire that just doubled in size honestly reads as less locked-in per head.
    (select round(
              coalesce(sum(ci.duration_seconds), 0)::numeric
              / greatest((select count(*) from group_members gm2 where gm2.group_id = p_group_id), 1)
              / 7.0 / 3600.0, 1)
       from group_members gm
       join check_ins ci on ci.user_id = gm.user_id
      where gm.group_id = p_group_id
        and ci.created_at >= now() - interval '7 days'
        and ci.removed_at is null
        and ci.source <> 'strava'),  -- 0319 · Strava is owner-only
    -- Was `sc.status = 'active'`. Same result today, one place to change tomorrow.
    (select count(*)::int
       from social_challenges sc
      where sc.circle_id = p_group_id and challenge_is_live(sc.status))
  where is_group_member(p_group_id);
$function$;

-- get_my_campfire_heat()  (live md5 40e13aac4a1fb26533293a2a67b09aea)
CREATE OR REPLACE FUNCTION public.get_my_campfire_heat()
 RETURNS TABLE(group_id uuid, heat numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    gm.group_id,
    least(
      1.0,
      (coalesce(today.today_count, 0)::numeric / greatest(mem.member_count, 1)) * 0.7
      + least(coalesce(streak.avg_streak, 0) / 14.0, 1.0) * 0.3
    ) as heat
  from group_members gm
  join (
    select group_id, count(*) as member_count from group_members group by group_id
  ) mem on mem.group_id = gm.group_id
  left join (
    select gm2.group_id, count(distinct gm2.user_id) as today_count
    from group_members gm2
    join check_ins ci on ci.user_id = gm2.user_id
    where (ci.created_at at time zone 'utc')::date = current_date and ci.removed_at is null
      and ci.source <> 'strava'  -- 0319 · Strava is owner-only
    group by gm2.group_id
  ) today on today.group_id = gm.group_id
  left join (
    select gm3.group_id, avg(p.current_streak) as avg_streak
    from group_members gm3
    join profiles p on p.id = gm3.user_id
    group by gm3.group_id
  ) streak on streak.group_id = gm.group_id
  where gm.user_id = auth.uid();
$function$;

-- notify_group_of_check_in()  (live md5 ebd85c4b104f2b22a7c914802f15ffdc)
CREATE OR REPLACE FUNCTION public.notify_group_of_check_in()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_poster_name text;
  v_recipient_ids uuid[];
begin
  -- 0319 · Strava is owner-only: a Strava import never announces itself to anyone else.
  if new.source = 'strava' then
    return new;
  end if;
  select display_name into v_poster_name from profiles where id = new.user_id;

  select coalesce(array_agg(distinct gm2.user_id), '{}')
  into v_recipient_ids
  from group_members gm1
  join group_members gm2 on gm1.group_id = gm2.group_id
  where gm1.user_id = new.user_id and gm2.user_id <> new.user_id;

  if array_length(v_recipient_ids, 1) > 0 then
    perform notify_push(
      v_recipient_ids,
      coalesce(v_poster_name, 'Someone') || ' locked in 🔥',
      coalesce(new.goal_detail, new.goal_label, initcap(new.goal_type)),
      jsonb_build_object('type', 'check_in', 'goal_type', new.goal_type)
    );
  end if;

  return new;
end;
$function$;

-- agora_attachment_snapshot(uuid,text,uuid,text)  (live md5 d91037702a8c7c0f764f984c8e81d79a)
CREATE OR REPLACE FUNCTION public.agora_attachment_snapshot(p_user uuid, p_kind text, p_ref_id uuid, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
  v_url text;
  v_host text;
begin
  if p_kind is null then return null; end if;

  case p_kind

    when 'milestone' then
      -- Someone else's milestone is not yours to re-post as your own achievement. Sharing one
      -- with a caption is the same row appearing in the feed on its own; this branch is the
      -- author quoting their own.
      select jsonb_build_object(
        'milestone_id', m.id, 'kind', m.kind, 'headline', m.headline,
        'note', m.note, 'effort', m.effort
      ) into v
      from milestones m where m.id = p_ref_id and m.user_id = p_user;

    when 'lockin' then
      select jsonb_build_object(
        'check_in_id', c.id, 'goal_type', c.goal_type, 'goal_label', c.goal_label,
        'goal_detail', c.goal_detail, 'duration_seconds', c.duration_seconds,
        'distance_m', c.distance_m, 'completed_at', c.created_at
      ) || coalesce(agora_lockin_strength_snapshot(c.id), '{}'::jsonb) into v
      from check_ins c
      where c.id = p_ref_id and c.user_id = p_user
        and c.duration_seconds is not null and c.removed_at is null
        -- 0319 · Strava is owner-only: a Strava session can never become a card anyone else sees.
        and c.source <> 'strava';

    when 'rank' then
      -- No ref id: your standing is a single row of live state. tier/division come from
      -- rank_thresholds so the numeral on the card is the server's, not a client guess at the
      -- ladder's shape.
      select jsonb_build_object('rank_index', urs.rank_index, 'tier', rt.tier, 'division', rt.division)
      into v
      from user_rank_state urs
      join rank_thresholds rt on rt.rank_index = urs.rank_index
      where urs.user_id = p_user;

    when 'streak' then
      select jsonb_build_object('days', p.current_streak, 'longest', p.longest_streak) into v
      from profiles p where p.id = p_user and p.current_streak > 0;

    when 'pass' then
      -- pass_xp, not a level: the level curve is client-side (levelFromXp). Same number, one
      -- definition.
      select jsonb_build_object('season_id', fps.season_id, 'pass_xp', fps.pass_xp,
                                'owns_premium', fps.owns_premium)
      into v
      from forge_pass_state fps
      where fps.user_id = p_user
      order by fps.season_id desc
      limit 1;

    when 'cosmetic' then
      select jsonb_build_object(
        'cosmetic_key', co.cosmetic_key, 'slot', co.slot, 'source', co.source,
        'provenance', co.provenance, 'rarity_override', co.rarity_override,
        'season_stamp', co.season_stamp, 'acquired_at', co.acquired_at
      ) into v
      from cosmetics_owned co where co.user_id = p_user and co.cosmetic_key = p_key;

    when 'pr' then
      select jsonb_build_object(
        'exercise', e.name, 'weight', pr.weight, 'reps', pr.reps,
        'e1rm', pr.e1rm, 'achieved_at', pr.achieved_at
      ) into v
      from personal_records pr
      join exercises e on e.id = pr.exercise_id
      where pr.id = p_ref_id and pr.user_id = p_user;

    when 'video' then
      -- 0279 · only a clip the ledger issued to THIS user, and only one no post has claimed. The
      -- facts come from the ledger row the edge function wrote, never from the client's payload.
      -- The keys are frozen so an old card still knows what to ask the playback function for.
      select jsonb_build_object(
        'video_key', u.video_key, 'poster_key', u.poster_key,
        'duration_s', u.duration_s, 'width', u.width, 'height', u.height
      ) into v
      from agora_video_uploads u
      where u.video_key = p_key and u.user_id = p_user and u.post_id is null;

    when 'link' then
      -- 0294 · a link shared in from another app — an Instagram Reel, a TikTok, a YouTube clip.
      -- Instagram hands third parties the Reel's URL, never its video, so the URL IS the
      -- attachment. There is nothing to own, so the check is SHAPE, not ownership: https only, no
      -- whitespace, a real dotted host, at most 2048 characters. Anything else is null, which the
      -- caller already turns into a refusal. The provider is frozen beside it so the card names
      -- "Instagram Reel" without re-parsing, and so a stale card keeps its label.
      v_url := btrim(coalesce(p_key, ''));
      if char_length(v_url) between 12 and 2048
         and v_url ~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$' then
        v_host := regexp_replace(lower(substring(v_url from '^https://([^/:?#]+)')), '^(www|m)\.', '');
        v := jsonb_build_object(
          'url', v_url,
          'host', v_host,
          'provider', case
            when v_host in ('instagram.com', 'instagr.am') or v_host like '%.instagram.com' then 'instagram'
            when v_host = 'tiktok.com' or v_host like '%.tiktok.com' then 'tiktok'
            when v_host in ('youtube.com', 'youtu.be', 'music.youtube.com') then 'youtube'
            when v_host in ('x.com', 'twitter.com') then 'x'
            when v_host = 'spotify.com' or v_host like '%.spotify.com' then 'spotify'
            else 'web'
          end
        );
      end if;

    when 'art' then
      -- 0298 · a tagged thing with its real artwork — a game, a song, a film, a show, a book. The
      -- key is a canonical id the resolve-art edge function wrote into art_entities (service role
      -- only), so the title and the image on the card are ones that function fetched from the
      -- source's own API, never anything the client typed. Nothing to own: anyone may tag Minecraft.
      -- An id art_entities doesn't hold is null, which the caller already turns into a refusal.
      select jsonb_build_object(
        'canonical_id', a.canonical_id, 'entity_kind', a.kind, 'title', a.title,
        'subtitle', a.subtitle, 'art_url', a.art_url, 'source', a.source, 'url', a.external_url
      ) into v
      from art_entities a where a.canonical_id = p_key;

    else
      v := null;
  end case;

  return v;
end;
$function$;

-- post_session_to_agora(uuid,text,text[],text,uuid,uuid)  (live md5 1bafbedc9737900a24e0c976a9be9ff1)
CREATE OR REPLACE FUNCTION public.post_session_to_agora(p_check_in_id uuid, p_caption text DEFAULT NULL::text, p_photo_paths text[] DEFAULT NULL::text[], p_visibility text DEFAULT 'friends'::text, p_forest_id uuid DEFAULT NULL::uuid, p_campfire_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid := auth.uid();
  v_ci check_ins;
  v_paths text[] := '{}';
  v_path text;
  v_id uuid;
  v_snap jsonb;
begin
  if v_me is null then raise exception 'Not signed in.'; end if;

  select * into v_ci from check_ins c
   where c.id = p_check_in_id and c.user_id = v_me and c.removed_at is null;
  if v_ci.id is null then raise exception 'That session is not yours to post.'; end if;
  -- 0319 · Strava is owner-only (Strava API Agreement): only you see your Strava sessions.
  if v_ci.source = 'strava' then raise exception 'Strava sessions stay private to you.'; end if;
  if v_ci.created_at < now() - interval '24 hours' then
    raise exception 'That session is too old to auto-post.';
  end if;

  foreach v_path in array coalesce(p_photo_paths, '{}') loop
    continue when nullif(btrim(v_path), '') is null;
    if split_part(v_path, '/', 1) <> v_me::text then raise exception 'That photo is not yours.'; end if;
    v_paths := v_paths || v_path;
  end loop;
  if cardinality(v_paths) > 4 then raise exception 'Up to 4 photos.'; end if;

  -- 0277 · the target, checked the same way create_forest_post / create_campfire_post check it.
  if p_forest_id is not null and p_campfire_id is not null then
    raise exception 'Post to one place at a time.';
  end if;
  if p_forest_id is not null and (
       forest_status_of(p_forest_id, v_me) is distinct from 'active'
       or not exists (select 1 from forests f where f.id = p_forest_id and f.removed_at is null)) then
    raise exception 'Join this forest to post in it.';
  end if;
  if p_campfire_id is not null
     and not exists (select 1 from group_members gm where gm.group_id = p_campfire_id and gm.user_id = v_me) then
    raise exception 'Join this campfire to post in it.';
  end if;

  -- Once per session. A second tap (or a retry after a flaky network) returns the first post.
  select ap.id into v_id
    from agora_posts ap
   where ap.user_id = v_me and ap.attach_kind = 'lockin' and ap.attach_ref_id = p_check_in_id
     and coalesce((ap.attach_snapshot->>'auto')::boolean, false)
   limit 1;
  if v_id is not null then return v_id; end if;

  -- 0277 · a targeted post is stamped through the same transaction-local settings the two
  -- stamp triggers read, and its audience is the channel, so its own dial is 'public' (as 0274's
  -- forest posts are).
  if p_forest_id is not null then perform set_config('philoi.agora_forest_id', p_forest_id::text, true); end if;
  if p_campfire_id is not null then perform set_config('philoi.agora_campfire_id', p_campfire_id::text, true); end if;
  v_id := create_agora_post(
    p_caption,
    v_paths[1],
    case when p_forest_id is not null or p_campfire_id is not null then 'public'
         when p_visibility in ('friends', 'campus', 'public') then p_visibility else 'friends' end,
    null, null, null,
    jsonb_build_array(jsonb_build_object('kind', 'lockin', 'ref_id', p_check_in_id))
  );
  perform set_config('philoi.agora_forest_id', '', true);
  perform set_config('philoi.agora_campfire_id', '', true);

  -- Mark it auto (the feed's ⚡ tag), carry XP + the extra photos. The snapshot is server-built by
  -- create_agora_post; this only adds keys to it, and mirrors element [0] like 0140 does.
  select ap.attachments->0->'snapshot' into v_snap from agora_posts ap where ap.id = v_id;
  v_snap := coalesce(v_snap, '{}'::jsonb) || jsonb_build_object(
    'auto', true,
    'xp_earned', coalesce(v_ci.xp_earned, 0),
    'photos', to_jsonb(coalesce(v_paths[2:], '{}'::text[]))
  );
  update agora_posts ap
     set attachments = jsonb_set(ap.attachments, '{0,snapshot}', v_snap),
         attach_snapshot = v_snap
   where ap.id = v_id;

  return v_id;
end;
$function$;

-- get_agora_lockins(integer)  (live md5 84bfd990b4f41c8d74f79a0a9f7f3820)
CREATE OR REPLACE FUNCTION public.get_agora_lockins(p_limit integer DEFAULT 40)
 RETURNS TABLE(id uuid, goal_type text, goal_label text, goal_detail text, duration_seconds integer, distance_m numeric, completed_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select c.id, c.goal_type, c.goal_label, c.goal_detail, c.duration_seconds, c.distance_m, c.created_at
  from check_ins c
  where c.user_id = auth.uid()
    and c.duration_seconds is not null
    and c.removed_at is null
    and c.source <> 'strava'  -- 0319 · Strava is owner-only: the share picker never offers one.
  order by c.created_at desc
  limit least(greatest(p_limit, 1), 100);
$function$;

-- challenge_metric_value(text,uuid,timestamp with time zone)  (live md5 891df4e8361d1322f323eb33df2dec50)
CREATE OR REPLACE FUNCTION public.challenge_metric_value(p_metric text, p_user uuid, p_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    case p_metric
      -- THE REPAIR. Was lock_in_sessions.(last_confirmed_at - started_at), which is ~0 per row.
      -- Now the same expression social_challenge_score uses, run cumulatively: a lock-in's length
      -- is check_ins.duration_seconds and nowhere else, and a session that does not qualify under
      -- 0033 must not count toward a race here either — otherwise the baseline and the live score
      -- disagree about which check-ins are real, which is a quieter version of this same bug.
      when 'lockin_time' then (
        select sum(ci.duration_seconds)
        from check_ins ci
        where ci.user_id = p_user
          and ci.source <> 'strava'  -- 0319 · Strava is owner-only
          and ci.removed_at is null
          and check_in_qualifies_for_challenge(ci.id)
          and ci.created_at <= p_at
      )
      -- Total weight moved: sum(weight x reps) across every set. Bodyweight sets carry a NULL
      -- weight (0037's own note), and they contribute 0 rather than dropping the row — a session
      -- of pull-ups should not silently vanish from a volume race, it genuinely moved no external
      -- load.
      when 'volume' then (
        select sum(coalesce(ws.weight, 0) * ws.reps)
        from workout_sets ws
        join workout_exercises we on we.id = ws.workout_exercise_id
        join workouts w on w.id = we.workout_id
        where w.user_id = p_user and ws.created_at <= p_at
      )
      -- Metres, straight off the check-in the fitness sync writes (0038). `removed_at is null`
      -- added: a deleted check-in should not keep scoring, and every other reader already excluded
      -- it. See the header for why the qualification gate is deliberately NOT applied here.
      when 'distance' then (
        select sum(c.distance_m)
        from check_ins c
        where c.user_id = p_user and c.removed_at is null and c.created_at <= p_at
          and c.source <> 'strava'  -- 0319 · Strava is owner-only
      )
      -- XP is no longer offered at creation but is still measurable for races already running on
      -- it — and those races must be scored the same way the card shows them, so it takes the
      -- same two filters as lockin_time.
      when 'xp' then (
        select sum(c.xp_earned)
        from check_ins c
        where c.user_id = p_user
          and c.source <> 'strava'  -- 0319 · Strava is owner-only
          and c.removed_at is null
          and check_in_qualifies_for_challenge(c.id)
          and c.created_at <= p_at
      )
      -- An AI-parsed goal is settled from its own checkpoints, not from a running total, so there
      -- is deliberately no cumulative expression for it.
      else 0
    end, 0);
$function$;

-- challenge_metric_value(text,uuid,timestamp with time zone,text)  (live md5 6087f85e799d01cc945708074318be50)
CREATE OR REPLACE FUNCTION public.challenge_metric_value(p_metric text, p_user uuid, p_at timestamp with time zone, p_lockin_goal_type text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when p_metric = 'lockin_time' and p_lockin_goal_type is not null then coalesce((
      select sum(ci.duration_seconds)
      from check_ins ci
      where ci.user_id = p_user
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only
        and ci.removed_at is null
        and ci.goal_type = p_lockin_goal_type
        and check_in_qualifies_for_challenge(ci.id)
        and ci.created_at <= p_at
    ), 0)
    else challenge_metric_value(p_metric, p_user, p_at)
  end;
$function$;

-- social_challenge_score(uuid,text,timestamp with time zone,timestamp with time zone)  (live md5 15e39a1e1f1ba956742c441e7977abd1)
CREATE OR REPLACE FUNCTION public.social_challenge_score(p_user_id uuid, p_metric text, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when p_metric in ('volume', 'distance') then
      -- greatest(..., 0): both sources are cumulative and can only grow, but a deleted workout
      -- can make the later reading the smaller one, and a negative score would sort a racer below
      -- somebody who did nothing at all.
      greatest(
        challenge_metric_value(p_metric, p_user_id, p_ends_at)
          - challenge_metric_value(p_metric, p_user_id, coalesce(p_starts_at, p_ends_at)),
        0)
    else (
      select coalesce(sum(case when p_metric = 'lockin_time' then ci.duration_seconds else ci.xp_earned end), 0)
      from check_ins ci
      where ci.user_id = p_user_id
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only
        and ci.removed_at is null
        and check_in_qualifies_for_challenge(ci.id)
        and ci.created_at >= p_starts_at
        and ci.created_at <= p_ends_at
    )
  end;
$function$;

-- social_challenge_score(uuid,text,timestamp with time zone,timestamp with time zone,text)  (live md5 b28c2034c2ef636a6a11b5bc2064074e)
CREATE OR REPLACE FUNCTION public.social_challenge_score(p_user_id uuid, p_metric text, p_starts_at timestamp with time zone, p_ends_at timestamp with time zone, p_lockin_goal_type text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when p_metric = 'lockin_time' and p_lockin_goal_type is not null then (
      select coalesce(sum(ci.duration_seconds), 0)
      from check_ins ci
      where ci.user_id = p_user_id
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only
        and ci.removed_at is null
        and ci.goal_type = p_lockin_goal_type
        and check_in_qualifies_for_challenge(ci.id)
        and ci.created_at >= p_starts_at
        and ci.created_at <= p_ends_at
    )
    else social_challenge_score(p_user_id, p_metric, p_starts_at, p_ends_at)
  end;
$function$;

-- challenge_racer_score(uuid,uuid)  (live md5 536fcf397f50171a5cbef78455ab138c)
CREATE OR REPLACE FUNCTION public.challenge_racer_score(p_challenge_id uuid, p_user uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when c.race_metric = 'verified_lift' then
      -- 0282 · the clip's owner holds the frozen target; the challenger scores only a verified set
      -- that beats it. Not net of a baseline: a lift is the number you hit, not how far you moved.
      case
        when p_user = c.opponent_id then c.lift_weight + least(c.lift_reps, 999) / 1000.0
        when p_user = c.created_by then verified_lift_beat_score(c.id, p_user)
        else 0
      end
    when c.race_metric = 'grade' then
      -- Absolute, and NOT net of the baseline. A grade is the number you got, not the number you
      -- improved by; subtracting a baseline here would score a 70 as 0.
      coalesce((select p.reported_value from challenge_participants p
                 where p.challenge_id = c.id and p.user_id = p_user), 0)
    when c.race_metric = 'count' then
      -- 0162 — the racer's own mirror goal is the counter. The baseline matters here because
      -- campfire_challenge_goals may point at a goal the racer already had.
      greatest(
        coalesce((select g.progress
                    from campfire_challenge_goals m
                    join challenges g on g.id = m.goal_id
                   where m.challenge_id = c.id and m.user_id = p_user), 0)
          - coalesce((select p.baseline from challenge_participants p
                       where p.challenge_id = c.id and p.user_id = p_user), 0),
        0)
    when c.race_metric is null then
      -- A collective goal has no metric race (0098 leaves it null). What it measures is how many
      -- qualifying lock-ins the racer put in during the window — the same count the completion
      -- test below uses, exposed as a score so the standings can be ranked by it.
      (select count(*) from check_ins ci
        where ci.user_id = p_user and ci.removed_at is null
          and ci.source <> 'strava'  -- 0319 · Strava is owner-only
          and ci.created_at >= c.starts_at and ci.created_at <= coalesce(c.ends_at, now())
          and check_in_qualifies_for_challenge(ci.id))
    else
      -- Progress since the gun, floored at zero: every accumulating source can shrink when
      -- something is deleted, and a negative score would sort a racer below somebody who did
      -- nothing at all.
      greatest(
        challenge_metric_value(c.race_metric, p_user, coalesce(c.ends_at, now()), c.lockin_goal_type)
          - coalesce((select p.baseline from challenge_participants p
                       where p.challenge_id = c.id and p.user_id = p_user), 0),
        0)
  end
  from social_challenges c
  where c.id = p_challenge_id;
$function$;

-- get_group_challenge_watch(uuid)  (live md5 45b722f604aed4706518a62151ae7f15)
CREATE OR REPLACE FUNCTION public.get_group_challenge_watch(p_challenge_id uuid)
 RETURNS TABLE(challenge_id uuid, target_count integer, window_hours integer, starts_at timestamp with time zone, ends_at timestamp with time zone, status text, circle_id uuid, circle_name text, public_name text, shape text, race_metric text, member_id uuid, member_name text, member_progress numeric, member_live_status text, member_cheers integer, cheered_by_me boolean, is_anonymous boolean, target_value numeric, pooled boolean, reward_top_contributor boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_challenge social_challenges;
begin
  -- sc.status, not status: `status` is an OUT column of this function. Same trap as 0099.
  select * into v_challenge from social_challenges sc
  where sc.id = p_challenge_id
    and sc.mode = 'group'
    and (challenge_is_live(sc.status) or challenge_is_settled(sc.status));
  if v_challenge.id is null then
    raise exception 'Group challenge not found or not active.';
  end if;
  if not is_group_member(v_challenge.circle_id) then
    raise exception 'Not a member of that campfire.';
  end if;

  return query
  select
    v_challenge.id,
    v_challenge.target_count,
    v_challenge.window_hours,
    v_challenge.starts_at,
    v_challenge.ends_at,
    v_challenge.status,
    v_challenge.circle_id,
    g.name,
    v_challenge.public_name,
    v_challenge.shape,
    v_challenge.race_metric,
    f.user_id,
    -- 0170 · name, progress and live status are the three things anonymity hides. Everything else
    -- on the row is about the CHALLENGE, not about who is running it.
    case when vis.ok then p.display_name else 'Anonymous' end,
    case when vis.ok then
      case
        when v_challenge.shape = 'placement' then
          -- Net of the baseline, evaluated at the end of the window once it has passed — the same
          -- expression settlement uses (0127), so the live board and the final board cannot disagree.
          greatest(
            challenge_metric_value(v_challenge.race_metric, f.user_id,
              least(now(), coalesce(v_challenge.ends_at, now())), v_challenge.lockin_goal_type) - f.baseline,
            0)
        -- 0241 · a measured collective (0169 bar or 0240 pool) is metered, not counted: the
        -- same challenge_racer_score settlement reads, so the live board and the final standings
        -- cannot disagree. Was a count of check-ins, which is why a pooled 500 km read "0/1".
        when v_challenge.shape = 'collective' and v_challenge.target_value is not null then
          greatest(challenge_racer_score(v_challenge.id, f.user_id), 0)
        else (
          select count(*) from check_ins ci
          where ci.user_id = f.user_id and ci.removed_at is null
            and ci.source <> 'strava'  -- 0319 · Strava is owner-only
            and ci.created_at >= v_challenge.starts_at and ci.created_at <= coalesce(v_challenge.ends_at, now())
            and check_in_qualifies_for_challenge(ci.id)
        )::numeric
      end
    else null end,
    case when vis.ok then live_status(f.user_id) else null end,
    (select count(*)::int from challenge_cheers cc
      where cc.challenge_id = p_challenge_id and cc.for_user_id = f.user_id),
    exists (select 1 from challenge_cheers cc
      where cc.challenge_id = p_challenge_id and cc.spectator_id = auth.uid() and cc.for_user_id = f.user_id),
    not vis.ok,
    v_challenge.target_value,
    v_challenge.pooled,
    v_challenge.reward_top_contributor
  from challenge_field(p_challenge_id, v_challenge.circle_id) f
  join profiles p on p.id = f.user_id
  join groups g on g.id = v_challenge.circle_id
  cross join lateral (select can_see_rank(auth.uid(), f.user_id) as ok) vis;
end;
$function$;

-- season_score(uuid)  (live md5 625a7e4645b7f87b39661dfcb0367707)
CREATE OR REPLACE FUNCTION public.season_score(p_user_id uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with s as (select current_season_start() as since)
  select
    coalesce((
      select sum(ci.xp_earned) from check_ins ci, s
      where ci.user_id = p_user_id and ci.removed_at is null and ci.created_at >= s.since
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only: this is the shared board score
    ), 0)
    + coalesce((
      select sum(b.amount) from bonus_xp_awards b, s
      where b.user_id = p_user_id and b.created_at >= s.since
    ), 0);
$function$;

-- user_metric(uuid,text,text)  (live md5 c7d8963b022820f65e231d3ffafd1d9f)
CREATE OR REPLACE FUNCTION public.user_metric(p_user_id uuid, p_metric text, p_window text)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with w as (select metric_window_start(p_window) as since)
  select case
    when p_metric like 'ex:%' then
      user_exercise_metric(p_user_id, split_part(p_metric, ':', 2), split_part(p_metric, ':', 3), p_window)
    when p_metric like 'lift:%' then
      user_lift_metric(p_user_id, split_part(p_metric, ':', 2), split_part(p_metric, ':', 3), p_window)
    when p_metric = 'xp' then
      coalesce((select sum(ci.xp_earned) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.created_at >= w.since), 0)
      + coalesce((select sum(b.amount) from bonus_xp_awards b, w
                where b.user_id = p_user_id and b.created_at >= w.since), 0)
    when p_metric = 'season_xp'   then season_score(p_user_id)
    when p_metric = 'lifetime_xp' then universal_score(p_user_id)
    -- The client's rankOrdinal (lib/rank-tiers.ts): tier position × 3 + (3 − stored division), from
    -- the same rank_tier_for_score the boards show. NOT user_rank_state.rank_index (another ladder).
    when p_metric = 'rank_ordinal' then coalesce((
      select (array_position(array['bronze','silver','gold','platinum','diamond','hero','titan','olympian','immortal','primordial'], t.tier) - 1) * 3
             + (3 - t.division)
      from rank_tier_for_score(universal_score(p_user_id)) t), 0)
    when p_metric = 'day_streak'  then coalesce((select p.current_streak from profiles p where p.id = p_user_id), 0)
    when p_metric = 'lockin_time' then
      coalesce((select sum(ci.duration_seconds) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.duration_seconds is not null
                  and ci.created_at >= w.since), 0)
    when p_metric = 'lockin_sessions' then
      coalesce((select count(*) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.duration_seconds is not null
                  and ci.created_at >= w.since), 0)
    when p_metric = 'longest_session' then
      coalesce((select max(ci.duration_seconds) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.created_at >= w.since), 0)
    when p_metric = 'gym_time' then
      coalesce((select sum(ci.duration_seconds) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'gym'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'run_time' then
      coalesce((select sum(ci.duration_seconds) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'run'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'study_time' then
      coalesce((select sum(ci.duration_seconds) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'study'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'deep_work_time' then
      coalesce((select sum(ci.duration_seconds) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.category = 'deep_work'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'run_distance' then
      coalesce((select sum(ci.distance_m) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'run'
                  and ci.distance_m is not null and ci.created_at >= w.since), 0)
    when p_metric = 'longest_run' then
      coalesce((select max(ci.distance_m) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'run'
                  and ci.created_at >= w.since), 0)
    when p_metric = 'gym_sessions' then
      coalesce((select count(*) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'gym'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'run_sessions' then
      coalesce((select count(*) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'run'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'study_sessions' then
      coalesce((select count(*) from check_ins ci, w
                where ci.user_id = p_user_id and ci.removed_at is null and ci.source <> 'strava' and ci.goal_type = 'study'
                  and ci.duration_seconds is not null and ci.created_at >= w.since), 0)
    when p_metric = 'gym_volume' then
      coalesce((select sum(coalesce(ws.weight, 0) * ws.reps)
                from workout_sets ws join workouts wo on wo.id = ws.workout_id, w
                where wo.user_id = p_user_id and ws.pr_status <> 'pulled' and ws.created_at >= w.since), 0)
    when p_metric = 'course_challenges_won' then
      coalesce((select count(*) from challenges c, w
                where c.user_id = p_user_id and c.course_id is not null and c.completed_at >= w.since), 0)
    when p_metric = 'challenges_won' then
      coalesce((select count(*) from social_challenges sc, w
                where sc.winner_id = p_user_id and sc.ends_at >= w.since), 0)
    when p_metric = 'h2h_won' then
      coalesce((select count(*) from social_challenges sc, w
                where sc.winner_id = p_user_id and sc.mode = 'h2h' and sc.ends_at >= w.since), 0)
    when p_metric = 'embers_earned' then
      coalesce((select sum(el.delta) from ember_ledger el, w
                where el.user_id = p_user_id and el.delta > 0 and el.reason::text <> 'iap'
                  and el.created_at >= w.since), 0)
    when p_metric = 'pass_xp' then
      coalesce((select fp.pass_xp from forge_pass_state fp where fp.user_id = p_user_id
                order by fp.season_id desc limit 1), 0)
    when p_metric = 'relics_unlocked' then
      coalesce((select count(*) from relic_progress rp where rp.user_id = p_user_id and rp.tier > 0), 0)
    else 0
  end;
$function$;

-- get_global_leaderboard(integer)  (live md5 e85a256446f5f94ae5de733bd681d950)
CREATE OR REPLACE FUNCTION public.get_global_leaderboard(p_limit integer DEFAULT 50)
 RETURNS TABLE(user_id uuid, handle text, display_name text, avatar_url text, is_pro boolean, score numeric, tier text, division integer, university text, check_ins_this_week bigint, rank integer, is_me boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  with ranked as (
    select
      p.id as user_id, p.handle, p.display_name, p.avatar_url, p.is_pro,
      s.season as score, t.tier, t.division, p.university,
      coalesce((
        select count(*) from check_ins ci
        where ci.user_id = p.id and ci.created_at >= date_trunc('week', now())
          and ci.source <> 'strava'  -- 0319 · Strava is owner-only
      ), 0) as check_ins_this_week,
      row_number() over (order by s.season desc, p.display_name asc)::int as rank
    from profiles p
    cross join lateral (select season_score(p.id) as season, universal_score(p.id) as life) s
    cross join lateral rank_tier_for_score(s.life) t
    where p.university_email_verified          -- 0253 · Global is every verified student
      and not p.is_demo and not p.is_disabled
      and can_see_rank(auth.uid(), p.id)       -- 0170/0217, lost in 0246
  )
  select r.user_id, r.handle, r.display_name, r.avatar_url, r.is_pro,
         r.score, r.tier, r.division, r.university, r.check_ins_this_week, r.rank,
         (r.user_id = auth.uid()) as is_me
  from ranked r
  where p_limit is null or r.rank <= p_limit or r.user_id = auth.uid()
  order by r.rank;
end;
$function$;

-- get_university_leaderboard(text,integer)  (live md5 4d15a9a9193bf19f9e439e763bef1a6d)
CREATE OR REPLACE FUNCTION public.get_university_leaderboard(p_university text, p_limit integer DEFAULT 50)
 RETURNS TABLE(user_id uuid, handle text, display_name text, avatar_url text, is_pro boolean, score numeric, tier text, division integer, check_ins_this_week bigint, rank integer, is_me boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return query
  with ranked as (
    select
      p.id as user_id, p.handle, p.display_name, p.avatar_url, p.is_pro,
      s.season as score, t.tier, t.division,
      coalesce((
        select count(*) from check_ins ci
        where ci.user_id = p.id and ci.created_at >= date_trunc('week', now())
          and ci.source <> 'strava'  -- 0319 · Strava is owner-only
      ), 0) as check_ins_this_week,
      row_number() over (order by s.season desc, p.display_name asc)::int as rank
    from profiles p
    cross join lateral (select season_score(p.id) as season, universal_score(p.id) as life) s
    cross join lateral rank_tier_for_score(s.life) t
    where p.university = p_university
      and p.university_email_verified          -- 0062, lost in 0246
      and not p.is_demo and not p.is_disabled
      -- 0170/0217, lost in 0246. Inside the CTE so ranks recompute over the visible set.
      and can_see_rank(auth.uid(), p.id)
  )
  select r.user_id, r.handle, r.display_name, r.avatar_url, r.is_pro,
         r.score, r.tier, r.division, r.check_ins_this_week, r.rank,
         (r.user_id = auth.uid()) as is_me
  from ranked r
  where p_limit is null or r.rank <= p_limit or r.user_id = auth.uid()
  order by r.rank;
end;
$function$;

-- get_group_leaderboard(uuid)  (live md5 5bf7fae4ef5cabfbcde061c1f4432efa)
CREATE OR REPLACE FUNCTION public.get_group_leaderboard(p_group_id uuid)
 RETURNS TABLE(user_id uuid, handle text, display_name text, avatar_url text, is_pro boolean, score numeric, tier text, division integer, check_ins_this_week bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    gm.user_id, p.handle, p.display_name, p.avatar_url, p.is_pro,
    s.season as score, t.tier, t.division,
    coalesce((
      select count(*) from check_ins ci
      where ci.user_id = gm.user_id and ci.created_at >= date_trunc('week', now())
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only
    ), 0) as check_ins_this_week
  from group_members gm
  join profiles p on p.id = gm.user_id
  cross join lateral (select season_score(gm.user_id) as season, universal_score(gm.user_id) as life) s
  cross join lateral rank_tier_for_score(s.life) t
  where gm.group_id = p_group_id and is_group_member(p_group_id)
    and can_see_rank(auth.uid(), gm.user_id)   -- 0170, lost in 0246
  order by s.season desc, check_ins_this_week desc, p.display_name asc;
$function$;

-- get_my_circle_ranks()  (live md5 a59bb305ec883df36e8af022de9a3e64)
CREATE OR REPLACE FUNCTION public.get_my_circle_ranks()
 RETURNS TABLE(group_id uuid, group_name text, group_emoji text, my_rank bigint, member_count bigint, score numeric, tier text, division integer, check_ins_this_week bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with weekly as (
    select
      gm.group_id,
      gm.user_id,
      (select universal_score(gm.user_id)) as score,
      coalesce((
        select count(*) from check_ins ci
        where ci.user_id = gm.user_id and ci.created_at >= date_trunc('week', now())
          and ci.source <> 'strava'  -- 0319 · Strava is owner-only
      ), 0) as check_ins_this_week
    from group_members gm
    where is_group_member(gm.group_id)
      -- 0217 Â· the wall â€” ranked over the members get_group_leaderboard would show you.
      and can_see_rank(auth.uid(), gm.user_id)
  ),
  ranked as (
    select
      w.*,
      rank() over (partition by w.group_id order by w.score desc, w.check_ins_this_week desc) as rnk,
      count(*) over (partition by w.group_id) as member_count
    from weekly w
  )
  select
    g.id as group_id,
    g.name as group_name,
    g.emoji as group_emoji,
    r.rnk as my_rank,
    r.member_count,
    r.score,
    t.tier,
    t.division,
    r.check_ins_this_week
  from ranked r
  join groups g on g.id = r.group_id
  -- 0225 · the badge is the seasonal seat; order/score stay lifetime.
  cross join lateral rank_tier_for_score(live_rank_xp(r.user_id)) t
  where r.user_id = auth.uid()
  order by g.name;
$function$;

-- get_gym_board(text,text)  (live md5 ec6a9a9d54e268820fd0f0a3efcfafcf)
CREATE OR REPLACE FUNCTION public.get_gym_board(p_window text, p_scope text DEFAULT 'everyone'::text)
 RETURNS TABLE(rank integer, user_id uuid, display_name text, handle text, avatar_url text, xp integer, week_streak integer, is_me boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me  uuid := auth.uid();
  v_uni text := (select nullif(btrim(pr.university), '') from profiles pr where pr.id = auth.uid());
begin
  if v_me is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if p_window not in ('week', 'all') then
    raise exception 'Unknown gym board window: %', p_window using errcode = '22023';
  end if;
  if coalesce(p_scope, 'everyone') not in ('everyone', 'uni') then
    raise exception 'Unknown gym board scope: %', p_scope using errcode = '22023';
  end if;

  return query
  with metric as (
    select w.uid, w.value
      from (
        select ci.user_id as uid, round(sum(ci.xp_earned))::integer as value
          from check_ins ci
         where p_window = 'week'
           and ci.removed_at is null
           and ci.source <> 'strava'  -- 0319 · Strava is owner-only
           and ci.created_at >= week_start(now())
         group by ci.user_id
      ) w
    union all
    select a.uid, round(live_rank_xp(a.uid))::integer
      from (
        select distinct ci.user_id as uid from check_ins ci where p_window = 'all' and ci.removed_at is null
        union
        select b.user_id from bonus_xp_awards b where p_window = 'all'
      ) a
  ),
  people as (
    select x.uid, coalesce(max(x.value), 0) as value
      from (select mt.uid, mt.value from metric mt where mt.value >= 1
            union all
            select v_me, 0) x
     group by x.uid
  ),
  visible as (
    select pe.uid, pe.value, pr.display_name, pr.handle, pr.avatar_url
      from people pe
      join profiles pr on pr.id = pe.uid
     where pe.uid = v_me
        or (not pr.is_disabled
            and not pr.is_demo
            -- 'uni': only people at the caller's university (case/space-insensitive). A caller with
            -- no university set sees just their own row rather than everyone.
            and (coalesce(p_scope, 'everyone') = 'everyone'
                 or (v_uni is not null and lower(btrim(pr.university)) = lower(v_uni)))
            and not exists (
              select 1 from blocked_users bu
               where (bu.blocker_id = v_me and bu.blocked_id = pe.uid)
                  or (bu.blocker_id = pe.uid and bu.blocked_id = v_me)))
  ),
  weeks as (
    select distinct s.user_id as uid, week_start(s.at) as wk
      from gym_board_sessions(null) s
     where s.user_id in (select v.uid from visible v)
  ),
  anchored as (
    select w.uid, w.wk,
           row_number() over (partition by w.uid order by w.wk desc) - 1 as n,
           case when max(w.wk) over (partition by w.uid) >= week_start(now())
                then week_start(now())
                else week_start(now()) - interval '168 hours' end as anchor
      from weeks w
  ),
  streaks as (
    select an.uid, count(*)::integer as streak
      from anchored an
     where an.wk = an.anchor - an.n * interval '168 hours'
     group by an.uid
  )
  select
    (row_number() over (order by v.value desc, v.display_name, v.uid))::integer,
    v.uid,
    v.display_name,
    v.handle,
    v.avatar_url,
    v.value::integer,
    coalesce(st.streak, 0),
    v.uid = v_me
  from visible v
  left join streaks st on st.uid = v.uid
  order by v.value desc, v.display_name, v.uid;
end;
$function$;

-- get_campus_week_log(integer)  (live md5 6fc350e313805e60926e9bfd4aaa2431)
CREATE OR REPLACE FUNCTION public.get_campus_week_log(p_week_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  k constant integer := 5;
  v_uid uuid := auth.uid();
  v_school text;
  v_tz text;
  v_start timestamptz;
  v_end timestamptz;
  v_active integer;
  r record;
  v_club jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_week_offset is null or p_week_offset < 0 or p_week_offset > 12 then
    raise exception 'week offset must be between 0 and 12';
  end if;

  select p.university, coalesce(nullif(p.timezone, ''), 'America/Toronto')
    into v_school, v_tz
    from profiles p where p.id = v_uid;
  if v_school is null or btrim(v_school) = '' then
    return null;
  end if;

  -- Monday-to-Monday in the caller's local time; offset 0 is the current week to date.
  v_start := (date_trunc('week', now() at time zone v_tz) - make_interval(weeks => p_week_offset)) at time zone v_tz;
  v_end := v_start + interval '7 days';

  with campus as (
    select p.id
      from profiles p
     where p.university = v_school
       and not coalesce(p.is_test, false)
       and not coalesce(p.is_demo, false)
       and not coalesce(p.is_disabled, false)
  ),
  ci as (
    select c.user_id, c.duration_seconds, c.category, c.photo_url, c.circle_id, c.created_at
      from check_ins c
      join campus on campus.id = c.user_id
     where c.created_at >= v_start and c.created_at < v_end
       and c.removed_at is null
       and c.source <> 'strava'  -- 0319 · Strava is owner-only
  ),
  posts as (
    select a.user_id, a.created_at,
           (a.photo_path is not null
             or (jsonb_typeof(a.attachments) = 'array' and jsonb_array_length(a.attachments) > 0)) as has_photo
      from agora_posts a
      join campus on campus.id = a.user_id
     where a.created_at >= v_start and a.created_at < v_end
  ),
  moments as (
    select user_id, created_at, photo_url is not null as has_photo from ci
    union all
    select user_id, created_at, has_photo from posts
  ),
  nightlife as (
    -- Afterglow: Fri/Sat/Sun nights, 8pm–4am local.
    select m.user_id from moments m
     where m.has_photo
       and ((extract(isodow from m.created_at at time zone v_tz) in (5, 6, 7)
              and extract(hour from m.created_at at time zone v_tz) >= 20)
         or (extract(isodow from m.created_at at time zone v_tz) in (6, 7, 1)
              and extract(hour from m.created_at at time zone v_tz) < 4))
  )
  select
    (select count(distinct user_id) from moments) as active,
    (select count(*) from moments) as moments_n,
    (select count(distinct user_id) from moments) as moments_u,
    (select count(*) from moments where has_photo) as photos_n,
    (select count(distinct user_id) from moments where has_photo) as photos_u,
    (select coalesce(sum(duration_seconds), 0) / 3600.0 from ci where category = 'fitness') as gym_h,
    (select count(distinct user_id) from ci where category = 'fitness' and duration_seconds > 0) as gym_u,
    (select coalesce(sum(duration_seconds), 0) / 3600.0 from ci where category in ('study', 'deep_work')) as study_h,
    (select count(distinct user_id) from ci where category in ('study', 'deep_work') and duration_seconds > 0) as study_u,
    (select coalesce(sum(duration_seconds), 0) / 3600.0 from ci
      where coalesce(category, '') not in ('fitness', 'study', 'deep_work')) as other_h,
    (select count(distinct user_id) from ci
      where coalesce(category, '') not in ('fitness', 'study', 'deep_work') and duration_seconds > 0) as other_u,
    (select count(*) from nightlife) as night_n,
    (select count(distinct user_id) from nightlife) as night_u
  into r;

  v_active := r.active;

  -- Most active club: the campfire/group with the most logged hours, among groups with at least K
  -- distinct contributors on this campus this week.
  select jsonb_build_object('name', g.name, 'hours', round(sum(ci.duration_seconds) / 3600.0))
    into v_club
    from check_ins ci
    join profiles p on p.id = ci.user_id and p.university = v_school
    join groups g on g.id = ci.circle_id
   where ci.created_at >= v_start and ci.created_at < v_end
     and ci.removed_at is null
     and ci.source <> 'strava'  -- 0319 · Strava is owner-only
     and not coalesce(p.is_test, false)
     and not coalesce(p.is_demo, false)
     and not coalesce(p.is_disabled, false)
   group by g.id, g.name
  having count(distinct ci.user_id) >= k
   order by sum(ci.duration_seconds) desc
   limit 1;

  return jsonb_build_object(
    'school', v_school,
    'week_start', (v_start at time zone v_tz)::date,
    'week_end', ((v_end at time zone v_tz)::date - 1),
    'k', k,
    'quiet', v_active < k,
    'moments', case when v_active >= k and r.moments_u >= k then r.moments_n end,
    'photos', case when v_active >= k and r.photos_u >= k then r.photos_n end,
    'gym_hours', case when v_active >= k and r.gym_u >= k then round(r.gym_h) end,
    'study_hours', case when v_active >= k and r.study_u >= k then round(r.study_h) end,
    'other_hours', case when v_active >= k and r.other_u >= k then round(r.other_h) end,
    'top_club', case when v_active >= k then v_club end,
    'afterglow_moments', case when v_active >= k and r.night_u >= k then r.night_n end
  );
end;
$function$;

-- lockin_window_count(text,text,timestamp with time zone,integer)  (live md5 199d43cb1f32708720f11e6b98c8c70b)
CREATE OR REPLACE FUNCTION public.lockin_window_count(p_key text, p_campus text, p_since timestamp with time zone, p_stale_seconds integer)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(distinct u)::int from (
    select ci.user_id as u
    from check_ins ci
    join profiles p on p.id = ci.user_id
    cross join lateral lockin_pair_of(ci.category, ci.activity, ci.goal_type) pair
    where ci.created_at >= p_since
      and ci.removed_at is null
      and ci.source <> 'strava'  -- 0319 · Strava is owner-only
      and lockin_key_matches(p_key, pair.category, pair.activity)
      and (p_campus is null or p.university = p_campus)
    union
    select lp.user_id
    from lockin_presence lp
    where lp.last_beat_at > now() - make_interval(secs => p_stale_seconds)
      and lockin_key_matches(p_key, lp.category, lp.activity)
      and (p_campus is null or lp.university = p_campus)
  ) s;
$function$;

-- milestone_effort(uuid)  (live md5 5d551c4a657e4197f8b5578004d9983a)
CREATE OR REPLACE FUNCTION public.milestone_effort(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'hours', (
      select round(coalesce(sum(c.duration_seconds), 0) / 3600.0)
      from check_ins c
      where c.user_id = p_user and c.duration_seconds is not null and c.removed_at is null and c.source <> 'strava'
        and c.created_at >= now() - interval '30 days'
    ),
    'lockins', (
      select count(*)
      from check_ins c
      where c.user_id = p_user and c.duration_seconds is not null and c.removed_at is null and c.source <> 'strava'
        and c.created_at >= now() - interval '30 days'
    ),
    'streak', (select coalesce(p.current_streak, 0) from profiles p where p.id = p_user)
  );
$function$;

-- get_my_friends()  (live md5 478866366ab3e153c2a387d15d3c420c)
CREATE OR REPLACE FUNCTION public.get_my_friends()
 RETURNS TABLE(friend_id uuid, display_name text, avatar_url text, tier text, division integer, current_streak integer, last_lockin_at timestamp with time zone, shared_circle_id uuid, shared_circle_name text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with fr as (
    select case when requester_id = auth.uid() then recipient_id else requester_id end as uid
    from friend_requests
    where status = 'accepted' and (requester_id = auth.uid() or recipient_id = auth.uid())
  )
  select
    p.id as friend_id,
    p.display_name,
    p.avatar_url,
    -- 0217 Â· a friend on Private keeps their row; only the rank goes.
    case when vis.ok then r.tier end,
    case when vis.ok then r.division end,
    p.current_streak,
    (
      select max(ci.created_at)
      from check_ins ci
      where ci.user_id = p.id and ci.duration_seconds > 0 and ci.removed_at is null
        and ci.source <> 'strava'  -- 0319 · Strava is owner-only
    ) as last_lockin_at,
    shared.circle_id as shared_circle_id,
    shared.circle_name as shared_circle_name
  from fr
  join profiles p on p.id = fr.uid
  -- 0225 · the badge is the seasonal seat; order/score stay lifetime.
  cross join lateral rank_tier_for_score(live_rank_xp(p.id)) r
  cross join lateral (select can_see_rank(auth.uid(), p.id) as ok) vis
  left join lateral (
    select g.id as circle_id, g.name as circle_name
    from group_members gm1
    join group_members gm2 on gm2.group_id = gm1.group_id and gm2.user_id = p.id
    join groups g on g.id = gm1.group_id
    where gm1.user_id = auth.uid()
    limit 1
  ) shared on true
  order by p.display_name;
$function$;

-- get_profile_stats(uuid)  (live md5 ebe084b85ffdf7d8e7033243dde7e44d)
CREATE OR REPLACE FUNCTION public.get_profile_stats(p_user_id uuid)
 RETURNS TABLE(current_streak integer, lock_in_count bigint, hours_locked_in numeric, goal_types text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    p.current_streak,
    (select count(*) from check_ins ci where ci.user_id = p_user_id and (ci.source <> 'strava' or p_user_id = auth.uid()) and ci.duration_seconds is not null and ci.removed_at is null),
    round(coalesce((select sum(ci.duration_seconds) from check_ins ci where ci.user_id = p_user_id and (ci.source <> 'strava' or p_user_id = auth.uid()) and ci.removed_at is null), 0) / 3600.0, 1),
    coalesce((select array_agg(distinct ci.goal_type) from check_ins ci where ci.user_id = p_user_id and (ci.source <> 'strava' or p_user_id = auth.uid()) and ci.removed_at is null), '{}')
  from profiles p
  where p.id = p_user_id;
$function$;

-- get_user_lockin_stats(uuid)  (live md5 acbe4de617c115741ead509be1f6cbc2)
CREATE OR REPLACE FUNCTION public.get_user_lockin_stats(p_user_id uuid)
 RETURNS TABLE(lockin_count bigint, total_seconds numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    count(*) as lockin_count,
    coalesce(sum(duration_seconds), 0) as total_seconds
  from check_ins
  where user_id = p_user_id and duration_seconds is not null and removed_at is null
    and (source <> 'strava' or p_user_id = auth.uid());  -- 0319 · Strava is owner-only
$function$;

-- get_user_lock_in_photos(uuid,integer)  (live md5 8e9e9728fa6d9293b711ccaf41784ec7)
CREATE OR REPLACE FUNCTION public.get_user_lock_in_photos(p_user_id uuid, p_limit integer DEFAULT 6)
 RETURNS TABLE(id uuid, goal_type text, goal_detail text, duration_seconds integer, photo_url text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_visibility text;
  v_allowed boolean;
begin
  if p_user_id = auth.uid() then
    v_allowed := true;
  else
    -- 0319 · qualified: the bare `id` collided with the RETURNS TABLE column and raised 42702 for
    -- every non-owner viewer (verified live 2026-12-09), so this branch never returned anything.
    select pr.photo_visibility into v_visibility from profiles pr where pr.id = p_user_id;
    v_allowed := v_visibility = 'everyone' or (v_visibility = 'campfires' and is_circle_mate_of(p_user_id));
  end if;

  if not v_allowed then
    return;
  end if;

  return query
  select ci.id, ci.goal_type, ci.goal_detail, ci.duration_seconds, ci.photo_url
  from check_ins ci
  where ci.user_id = p_user_id and ci.duration_seconds is not null and ci.removed_at is null
    and (ci.source <> 'strava' or p_user_id = auth.uid())  -- 0319 · Strava is owner-only
  order by ci.created_at desc
  limit p_limit;
end;
$function$;

-- get_discipline_mix(uuid,text)  (live md5 7b1e9d9caf69772d6d3b1f93e5554ce3)
CREATE OR REPLACE FUNCTION public.get_discipline_mix(p_user uuid, p_window text DEFAULT 'season'::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with w as (
    select case p_window
      when 'all' then '-infinity'::timestamptz
      when '30d' then now() - interval '30 days'
      else current_season_start()
    end as since
  ),
  b as (
    select discipline_bucket(c.goal_type, c.category) as bucket,
           sum(greatest(coalesce(c.duration_seconds, 0), 0))::bigint as secs,
           count(*)::int as sessions
      from check_ins c, w
     where c.user_id = p_user
       and (c.source <> 'strava' or p_user = auth.uid())  -- 0319 · Strava is owner-only
       and c.removed_at is null
       and c.created_at >= w.since
     group by 1
  ),
  t as (select sum(secs) as total from b)
  select case when not identity_visible_to(p_user, auth.uid()) then '[]'::jsonb
    else coalesce((
      select jsonb_agg(jsonb_build_object(
               'bucket', b.bucket,
               'seconds', b.secs,
               'sessions', b.sessions,
               'pct', case when t.total > 0 then round(100.0 * b.secs / t.total)::int else 0 end
             ) order by b.secs desc, b.bucket)
        from b, t
       where b.secs > 0
    ), '[]'::jsonb)
  end;
$function$;

-- get_profile_identity(uuid)  (live md5 aad955c747cb24a20c5e5a63b6d114fa)
CREATE OR REPLACE FUNCTION public.get_profile_identity(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me uuid := auth.uid();
  v_visible boolean;
  v_row profile_identity;
  v_prof profiles;
  v_rank record;
  v_week numeric := 0;
  v_prev numeric := 0;
  v_win jsonb;
  v_out jsonb;
begin
  if v_me is null then raise exception 'not authenticated'; end if;

  select * into v_prof from profiles p where p.id = p_user;
  if v_prof.id is null or coalesce(v_prof.is_disabled, false) then return null; end if;
  if is_blocked_either_way(p_user) then return null; end if;

  v_visible := identity_visible_to(p_user, v_me);
  select * into v_row from profile_identity pi where pi.user_id = p_user;

  v_out := jsonb_build_object(
    'user_id', p_user,
    'is_self', p_user = v_me,
    'identity_visible', v_visible,
    -- Streak is already world-readable on profiles; nothing new.
    'streak', jsonb_build_object('current', coalesce(v_prof.current_streak, 0),
                                 'longest', coalesce(v_prof.longest_streak, 0))
  );

  if v_visible then
    v_out := v_out || jsonb_build_object(
      'career_goal', v_row.career_goal,
      'working_toward', v_row.working_toward,
      'working_on', v_row.working_on,
      'anthem', v_row.anthem,
      'interests', to_jsonb(coalesce(v_row.interests, '{}'::text[]))
    );
  end if;
  if p_user = v_me then
    v_out := v_out || jsonb_build_object('visibility', coalesce(v_row.visibility, 'friends'));
  end if;

  -- Rank + this-week trend: only through 0217's dial, the same gate get_user_rank applies.
  if can_see_rank(v_me, p_user) then
    select r.tier, r.division into v_rank from rank_tier_for_score(live_rank_xp(p_user)) r;

    select coalesce(sum(case when c.created_at >= now() - interval '7 days' then c.xp_earned end), 0),
           coalesce(sum(case when c.created_at < now() - interval '7 days' then c.xp_earned end), 0)
      into v_week, v_prev
      from check_ins c
     where c.user_id = p_user and c.removed_at is null
       and (c.source <> 'strava' or p_user = v_me)  -- 0319 · Strava is owner-only
       and c.created_at >= now() - interval '14 days';

    select v_week + coalesce(sum(case when a.created_at >= now() - interval '7 days' then a.amount end), 0),
           v_prev + coalesce(sum(case when a.created_at < now() - interval '7 days' then a.amount end), 0)
      into v_week, v_prev
      from bonus_xp_awards a
     where a.user_id = p_user and a.created_at >= now() - interval '14 days';

    v_out := v_out || jsonb_build_object('rank', jsonb_build_object(
      'tier', v_rank.tier,
      'division', v_rank.division,
      'week_xp', round(v_week),
      'prev_week_xp', round(v_prev),
      'trend', case when v_week > v_prev then 'up' when v_week < v_prev then 'down' else 'flat' end
    ));
  end if;

  -- Recent win: the newest of a ranked PR, a won challenge, a tier-up, a badge. Pure read over
  -- existing tables; nothing new is written on those events. Behind the identity dial.
  if v_visible then
    select w into v_win from (
      select jsonb_build_object(
               'kind', 'pr',
               'label', 'New ' || lower(e.name) || ' PR · ' ||
                        trim(trailing '.' from trim(trailing '0' from pr.weight::text)) ||
                        case when pr.reps > 1 then ' × ' || pr.reps else '' end,
               'at', pr.achieved_at) as w,
             pr.achieved_at as at
        from personal_records pr
        join exercises e on e.id = pr.exercise_id
        left join workout_sets ws on ws.id = pr.workout_set_id
       where pr.user_id = p_user
         and pr.weight is not null
         and not coalesce(ws.pr_private, false)
         and coalesce(ws.pr_status, 'ok') <> 'pulled'
      union all
      select jsonb_build_object(
               'kind', 'challenge',
               'label', 'Won ' || coalesce(nullif(btrim(sc.public_name), ''), 'a challenge'),
               'at', sc.ends_at),
             sc.ends_at
        from social_challenges sc
       where sc.winner_id = p_user and sc.status = 'completed' and sc.ends_at <= now()
      union all
      select jsonb_build_object(
               'kind', 'rank_up',
               'label', 'Reached ' || rank_display_label(ru.to_rank_index),
               'at', ru.created_at),
             ru.created_at
        from rank_up_events ru
       where ru.user_id = p_user
         and (p_user = v_me or can_see_rank(v_me, p_user))
      union all
      select jsonb_build_object(
               'kind', 'badge',
               'label', 'Earned ' || initcap(replace(replace(ob.badge_key, '-', ' '), '_', ' ')),
               'at', ob.earned_at),
             ob.earned_at
        from owned_badges ob
       where ob.user_id = p_user
    ) x
    order by x.at desc nulls last
    limit 1;

    v_out := v_out || jsonb_build_object('recent_win', v_win);
  end if;

  return v_out;
end;
$function$;

-- get_trophy_hall(uuid)  (live md5 d4aeadc809896adb2b21d9ce48f0e877)
CREATE OR REPLACE FUNCTION public.get_trophy_hall(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner boolean := (p_user = auth.uid());
  v_seasons jsonb;
  v_relics jsonb;
  v_badges jsonb;
  v_record jsonb;
  v_record_hidden boolean := false;
  v_stats jsonb;
  v_collection int := 0;
  v_hidden int := 0;
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  if p_user is null then raise exception 'Missing user.'; end if;

  -- Season placements. One row per (season, university, user) and a user belongs to one school, so
  -- this is one card per completed season. Presence in season_standings IS "completed" — the table
  -- is only ever written by the close job.
  --
  -- Title and medal come from season_reward_grants, which denormalises the display name at grant
  -- time on purpose (0080): a title's copy can be re-themed for a later season and this card has to
  -- keep saying what the person actually won.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'season_id', s.season_id,
             'placement', s.placement,
             'board_size', s.board_size,
             'title', s.title,
             'medal_key', s.medal_key,
             'hidden', s.hidden
           ) order by s.placement asc
         ), '[]'::jsonb) into v_seasons
  from (
    select
      st.season_id,
      st.rank as placement,
      st.board_size,
      (
        select g.name from season_reward_grants g
        where g.user_id = st.user_id and g.season_id = st.season_id and g.kind = 'title'
        order by g.permanent desc limit 1
      ) as title,
      (
        select g.item_key from season_reward_grants g
        where g.user_id = st.user_id and g.season_id = st.season_id and g.kind = 'medal'
        order by g.permanent desc limit 1
      ) as medal_key,
      exists (
        select 1 from profile_hidden_items h
        where h.user_id = st.user_id and h.kind = 'season' and h.item_key = st.season_id
      ) as hidden
    from season_standings st
    where st.user_id = p_user
  ) s
  where v_owner or not s.hidden;

  -- RELICS AND MEDALS. Branch one is 0092's query, left-joined onto the ladder tables so a relic
  -- that rides a ladder carries its standing; branch two is the relics that have progress but have
  -- not been granted yet, which is the population that was missing entirely.
  select coalesce(jsonb_agg(
           jsonb_build_object('key', r.key, 'acquired_at', r.acquired_at,
                              'provenance', r.provenance, 'hidden', r.hidden,
                              'family', r.family, 'unit', r.unit,
                              'value', r.value, 'tier', r.tier,
                              'max_tier', r.max_tier, 'next_threshold', r.next_threshold,
                              'in_progress', r.in_progress)
           order by r.acquired_at desc
         ), '[]'::jsonb) into v_relics
  from (
    select
      c.cosmetic_key as key,
      c.acquired_at,
      c.provenance,
      exists (
        select 1 from profile_hidden_items h
        where h.user_id = c.user_id and h.kind = 'cosmetic' and h.item_key = c.cosmetic_key
      ) as hidden,
      -- Null for every medal and every secret relic: they ride no ladder, and a null family is how
      -- the client tells "trophy" from "rung" without a second list of keys to keep in step.
      rl.family,
      rl.unit,
      rp.value,
      rp.tier,
      array_length(rl.thresholds, 1) as max_tier,
      case
        when rl.family is null then null
        when coalesce(rp.tier, 0) >= array_length(rl.thresholds, 1) then null
        else rl.thresholds[coalesce(rp.tier, 0) + 1]
      end as next_threshold,
      false as in_progress
    from cosmetics_owned c
    left join relic_ladders rl on rl.relic_key = c.cosmetic_key
    left join relic_progress rp on rp.relic_key = c.cosmetic_key and rp.user_id = c.user_id
    where c.user_id = p_user and (c.cosmetic_key like 'relic-%' or c.cosmetic_key like 'medal-%')

    union all

    -- Below rung one: economy_apply_relic_ladder has written progress but never called
    -- economy_grant_relic, so there is no cosmetics_owned row to find. `value > 0` is the filter
    -- that keeps a freshly-seeded 0-of-5 ladder from posing as something the user is working on.
    --
    -- acquired_at is relic_progress.updated_at so the aggregate's ORDER BY still has a real instant
    -- to sort on — it is "last moved", not "earned at", and in_progress says which one it is.
    select
      rl.relic_key,
      rp.updated_at,
      null::text,
      false,
      rl.family,
      rl.unit,
      rp.value,
      rp.tier,
      array_length(rl.thresholds, 1),
      case
        when rp.tier >= array_length(rl.thresholds, 1) then null
        else rl.thresholds[rp.tier + 1]
      end,
      true
    from relic_progress rp
    join relic_ladders rl on rl.relic_key = rp.relic_key
    where rp.user_id = p_user
      and rp.value > 0
      and not exists (
        select 1 from cosmetics_owned c
        where c.user_id = p_user and c.cosmetic_key = rl.relic_key
      )
  ) r
  where v_owner or not r.hidden;

  select coalesce(jsonb_agg(
           jsonb_build_object('key', b.key, 'earned_at', b.earned_at,
                              'provenance', b.provenance, 'hidden', b.hidden)
           order by b.earned_at desc
         ), '[]'::jsonb) into v_badges
  from (
    select
      ob.badge_key as key,
      ob.earned_at,
      ob.provenance,
      exists (
        select 1 from profile_hidden_items h
        where h.user_id = ob.user_id and h.kind = 'badge' and h.item_key = ob.badge_key
      ) as hidden
    from owned_badges ob
    where ob.user_id = p_user
  ) b
  where v_owner or not b.hidden;

  -- The record is hideable as ONE unit (§4 "hide individual items / the record"), so a visitor
  -- gets null rather than a zeroed row — 0-0 would read as "never duelled", which is a different
  -- and false claim.
  select exists (
    select 1 from profile_hidden_items h
    where h.user_id = p_user and h.kind = 'record' and h.item_key = 'record'
  ) into v_record_hidden;

  if v_owner then
    v_record := duel_record(p_user) || jsonb_build_object('hidden', v_record_hidden);
  elsif not v_record_hidden then
    v_record := duel_record(p_user) || jsonb_build_object('hidden', false);
  end if;

  -- What a visitor is NOT being shown, as a count only — "🔒 N hidden by owner" is honest about
  -- the gap without leaking which trophies fill it.
  if not v_owner then
    select count(*) into v_hidden
    from profile_hidden_items h
    where h.user_id = p_user
      and (
        (h.kind = 'season' and exists (select 1 from season_standings st where st.user_id = p_user and st.season_id = h.item_key))
        or (h.kind = 'cosmetic' and exists (select 1 from cosmetics_owned c where c.user_id = p_user and c.cosmetic_key = h.item_key
              and (c.cosmetic_key like 'relic-%' or c.cosmetic_key like 'medal-%')))
        or (h.kind = 'badge' and exists (select 1 from owned_badges ob where ob.user_id = p_user and ob.badge_key = h.item_key))
      );
  end if;

  -- The numbers behind the MILESTONE BADGE GRID (§4). The grid greys out what has not been reached
  -- yet — "a collection to complete" — so it needs the thresholds' inputs, not just the badges
  -- already granted. Streak/lock-in/hours milestones have no grant path and deliberately need one:
  -- they are a VIEW over facts the profile already stores, and minting rows for them would be a
  -- second source of truth that could disagree with the streak on the user's own home screen.
  select jsonb_build_object(
           'current_streak', coalesce(p.current_streak, 0),
           'longest_streak', coalesce(p.longest_streak, 0),
           'campus_verified', coalesce(p.university_email_verified, false),
           'lockin_count', coalesce(ci.lockin_count, 0),
           'total_seconds', coalesce(ci.total_seconds, 0)
         ) into v_stats
  from profiles p
  left join lateral (
    select count(*) as lockin_count, coalesce(sum(c.duration_seconds), 0) as total_seconds
    from check_ins c
    where c.user_id = p.id and c.duration_seconds is not null and c.removed_at is null
      and (c.source <> 'strava' or v_owner)  -- 0319 · Strava is owner-only
  ) ci on true
  where p.id = p_user;

  -- How many items the Collection entry on the profile advertises. Counted here rather than by
  -- calling get_public_collection from the profile screen: the profile needs the NUMBER, and
  -- fetching a whole closet to call .length on it is a round-trip for one integer. Counts only
  -- what this viewer would actually be shown.
  select count(*) into v_collection
  from cosmetics_owned c
  where c.user_id = p_user
    and (
      v_owner or not exists (
        select 1 from profile_hidden_items h
        where h.user_id = c.user_id and h.kind = 'cosmetic' and h.item_key = c.cosmetic_key
      )
    );

  return jsonb_build_object(
    'is_owner', v_owner,
    'seasons', coalesce(v_seasons, '[]'::jsonb),
    'relics', coalesce(v_relics, '[]'::jsonb),
    'badges', coalesce(v_badges, '[]'::jsonb),
    'record', v_record,
    'stats', coalesce(v_stats, '{}'::jsonb),
    'collection_count', coalesce(v_collection, 0),
    'hidden_count', v_hidden
  );
end;
$function$;

-- grind_alike_rows(uuid,uuid,text)  (live md5 96a81f47d5a0273b6bd06ce608dfd282)
CREATE OR REPLACE FUNCTION public.grind_alike_rows(p_viewer uuid, p_only uuid DEFAULT NULL::uuid, p_scope text DEFAULT NULL::text)
 RETURNS TABLE(o_user uuid, o_score integer, o_reasons jsonb, o_my_mix jsonb, o_their_mix jsonb, o_live boolean, o_is_friend boolean, o_identity_visible boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with v as (
    select p.id, p.university, p.program_id, resolved_patron(p.patron_key) as patron_key, coalesce(p.current_streak, 0) as streak,
           coalesce(nullif(p_scope, ''), (select ms.match_scope from match_settings ms where ms.user_id = p.id), 'uni') as scope
      from profiles p left join programs pr on pr.id = p.program_id
     where p.id = p_viewer
  ),
  cands as (
    select c.id, c.university, c.program_id, pa.key as patron_key, pr.abbrev, pa.name as patron_name,
           coalesce(c.current_streak, 0) as streak
      from v
      join match_settings ms on ms.discoverable and ms.user_id <> v.id
      join profiles c on c.id = ms.user_id
      left join programs pr on pr.id = c.program_id
      left join patrons pa on pa.key = resolved_patron(c.patron_key)
     where (p_only is null or c.id = p_only)
       -- The viewer's chosen scope narrows first (cheap prefilter), then match_pair_ok checks both
       -- people's full settings.
       and case v.scope
             when 'program' then v.program_id is not null and c.program_id = v.program_id
             when 'uni' then v.university is not null and c.university = v.university
             else true
           end
       and match_pair_ok(v.id, c.id)
     limit 300
  ),
  people as (select v.id from v union all select cands.id from cands),
  tz as (select name from pg_timezone_names),
  sess as (
    select c.user_id,
           discipline_bucket(c.goal_type, c.category) as bucket,
           greatest(coalesce(c.duration_seconds, 0), 60)::numeric as secs,
           extract(hour from (c.created_at - make_interval(secs => coalesce(c.duration_seconds, 0)))
                   at time zone coalesce(tz.name, 'America/Toronto'))::int as hr
      from check_ins c
      join profiles p on p.id = c.user_id
      left join tz on tz.name = p.timezone
     where c.user_id in (select id from people)
       and c.removed_at is null
       and (c.source <> 'strava' or c.user_id = p_viewer)  -- 0319 · Strava is owner-only
       and c.created_at > now() - interval '90 days'
  ),
  mix as (
    select s.user_id,
           sum(case when s.bucket = 'study' then s.secs else 0 end) as study,
           sum(case when s.bucket = 'deep_work' then s.secs else 0 end) as deep_work,
           sum(case when s.bucket = 'gym' then s.secs else 0 end) as gym,
           sum(case when s.bucket = 'run' then s.secs else 0 end) as run,
           sum(case when s.bucket = 'other' then s.secs else 0 end) as other,
           sum(case when s.hr between 4 and 8 then s.secs else 0 end) as h_early,
           sum(case when s.hr between 9 and 16 then s.secs else 0 end) as h_day,
           sum(case when s.hr between 17 and 20 then s.secs else 0 end) as h_eve,
           sum(case when s.hr >= 21 or s.hr <= 3 then s.secs else 0 end) as h_night,
           sum(s.secs) as total,
           count(*) as n
      from sess s group by s.user_id
  ),
  ident as (
    select pi.user_id,
           match_keywords(concat_ws(' ', pi.career_goal, pi.working_toward)) as kw,
           coalesce(pi.interests, '{}') as interests,
           pi.working_toward
      from profile_identity pi where pi.user_id in (select id from people)
  ),
  -- 0285: the declared signal per person. Disciplines as buckets — or, with none declared, the
  -- buckets they actually spend ≥ 15% of their time in. Tags = declared ∪ what their program implies.
  sig as (
    select pe.id as user_id,
           coalesce(
             (select array_agg(distinct iv.bucket) from interest_vocab iv
               where iv.kind = 'discipline' and iv.active and iv.key = any (ui.disciplines)),
             (select array_agg(x.b) from (values ('study', m.study), ('deep_work', m.deep_work), ('gym', m.gym),
                                                 ('run', m.run), ('other', m.other)) x(b, secs)
               where m.total > 0 and x.secs / m.total >= 0.15),
             '{}') as buckets,
           (select coalesce(array_agg(distinct t), '{}') from unnest(
              coalesce((select array_agg(k) from unnest(ui.interest_tags) k
                         where exists (select 1 from interest_vocab iv where iv.key = k and iv.active)), '{}')
              || program_interest_tags(pp.program_id)) t) as tags,
           coalesce((select array_agg(k) from unnest(ui.goals) k
                      where exists (select 1 from interest_vocab iv where iv.key = k and iv.active)), '{}') as goals,
           coalesce(m.n, 0) as n
      from people pe
      join profiles pp on pp.id = pe.id
      left join user_interests ui on ui.user_id = pe.id
      left join mix m on m.user_id = pe.id
  ),
  scored as (
    select c.id,
           c.abbrev, c.patron_name, c.streak,
           -- coalesce: a null on either side must read as "not shared", not as unknown — an
           -- unknown here silently drops the chip (`not null` is null, and the WHERE fails).
           coalesce(c.program_id = v.program_id, false) as same_program,
           coalesce(c.patron_key = v.patron_key, false) as same_patron,
           coalesce(c.university = v.university, false) as same_uni,
           identity_visible_to(c.id, v.id) as id_visible,
           -- cosine of the five-bucket mixes
           coalesce(
             (mv.study * mc.study + mv.deep_work * mc.deep_work + mv.gym * mc.gym + mv.run * mc.run + mv.other * mc.other)
             / nullif(sqrt(mv.study^2 + mv.deep_work^2 + mv.gym^2 + mv.run^2 + mv.other^2)
                    * sqrt(mc.study^2 + mc.deep_work^2 + mc.gym^2 + mc.run^2 + mc.other^2), 0), 0) as mix_cos,
           coalesce(
             (mv.h_early * mc.h_early + mv.h_day * mc.h_day + mv.h_eve * mc.h_eve + mv.h_night * mc.h_night)
             / nullif(sqrt(mv.h_early^2 + mv.h_day^2 + mv.h_eve^2 + mv.h_night^2)
                    * sqrt(mc.h_early^2 + mc.h_day^2 + mc.h_eve^2 + mc.h_night^2), 0), 0) as sched_cos,
           mv.study / nullif(mv.total, 0) as v_study, mc.study / nullif(mc.total, 0) as c_study,
           mv.deep_work / nullif(mv.total, 0) as v_deep, mc.deep_work / nullif(mc.total, 0) as c_deep,
           mv.gym / nullif(mv.total, 0) as v_gym, mc.gym / nullif(mc.total, 0) as c_gym,
           mv.run / nullif(mv.total, 0) as v_run, mc.run / nullif(mc.total, 0) as c_run,
           mv.h_early / nullif(mv.total, 0) as v_early, mc.h_early / nullif(mc.total, 0) as c_early,
           mv.h_night / nullif(mv.total, 0) as v_night, mc.h_night / nullif(mc.total, 0) as c_night,
           coalesce(iv.kw, '{}') && coalesce(ic.kw, '{}') as goal_overlap,
           (select coalesce(array_agg(t), '{}') from unnest(coalesce(ic.interests, '{}')) t
             where t = any (coalesce(iv.interests, '{}'))) as shared_interests,
           (v.streak >= 7 and c.streak >= 7 and abs(v.streak - c.streak) <= 7) as streak_band,
           least(v.streak, c.streak) as band_streak,
           -- 0285: how far the logged mix has taken over from the declared one, for this pair
           least(1.0, least(sv.n, sc.n) / 10.0) as w,
           match_ochiai(sv.buckets, sc.buckets) as decl_cos,
           match_ochiai(sv.tags, sc.tags) as tag_sim,
           match_ochiai(sv.goals, sc.goals) as goal_sim,
           (select coalesce(array_agg(b), '{}') from unnest(sc.buckets) b where b = any (sv.buckets)) as shared_buckets,
           (select coalesce(array_agg(t), '{}') from unnest(sc.tags) t where t = any (sv.tags)) as shared_tags,
           (select coalesce(array_agg(g), '{}') from unnest(sc.goals) g where g = any (sv.goals)) as shared_goals
      from cands c
      cross join v
      left join mix mv on mv.user_id = v.id
      left join mix mc on mc.user_id = c.id
      left join ident iv on iv.user_id = v.id
      left join ident ic on ic.user_id = c.id
      join sig sv on sv.user_id = v.id
      join sig sc on sc.user_id = c.id
  ),
  final as (
    select s.*,
           least(100, round(
               (40 + 12 * (1 - s.w)) * (s.w * s.mix_cos + (1 - s.w) * s.decl_cos)
             + 12 * s.w * s.sched_cos
             + greatest(case when s.same_program then 15 else 0 end,
                        case when s.same_uni then 8 else 0 end,
                        case when s.same_patron then 4 else 0 end)
             + 15 * s.tag_sim
             + 6 * s.goal_sim
             + case when s.id_visible and s.goal_overlap then 6 else 0 end
             + case when s.streak_band then 5 else 0 end
             + case when s.id_visible then least(cardinality(s.shared_interests), 3) * 2 else 0 end
           ))::int as score,
           -- Shared declared disciplines the activity chips below don't already say.
           (select string_agg(dv.label, ' + ' order by dv.sort) from interest_vocab dv
             where dv.kind = 'discipline' and dv.active and dv.bucket = any (s.shared_buckets)
               and not case dv.bucket
                         when 'study' then coalesce(s.v_study >= 0.3 and s.c_study >= 0.3, false)
                         when 'deep_work' then coalesce(s.v_deep >= 0.3 and s.c_deep >= 0.3, false)
                         when 'gym' then coalesce(s.v_gym >= 0.15 and s.c_gym >= 0.15, false)
                         when 'run' then coalesce(s.v_run >= 0.15 and s.c_run >= 0.15, false)
                         else false
                       end) as decl_label,
           (select dv.icon from interest_vocab dv
             where dv.kind = 'discipline' and dv.active and dv.bucket = any (s.shared_buckets)
             order by dv.sort limit 1) as decl_icon
      from scored s
  )
  select f.id,
         f.score,
         -- Reasons, strongest first; the client shows the top 2–4.
         (select coalesce(jsonb_agg(r.chip order by r.w desc), '[]'::jsonb) from (
            select 30::numeric as w, jsonb_build_object('key', 'deep', 'emoji', '🧠', 'icon', 'deep-work', 'label', 'Deep-work regular') as chip
             where f.v_deep >= 0.3 and f.c_deep >= 0.3
            union all select 29, jsonb_build_object('key', 'study', 'emoji', '📚', 'icon', 'study', 'label', 'Study-heavy')
             where f.v_study >= 0.3 and f.c_study >= 0.3
            union all select 28, jsonb_build_object('key', 'gym', 'emoji', '🏋️', 'icon', 'gym',
                              'label', case when f.v_gym >= 0.3 and f.c_gym >= 0.3 then 'Gym regular' else 'Gym too' end)
             where f.v_gym >= 0.15 and f.c_gym >= 0.15
            union all select 27, jsonb_build_object('key', 'run', 'emoji', '🏃', 'icon', 'run', 'label', 'Runner')
             where f.v_run >= 0.15 and f.c_run >= 0.15
            union all select 26.5, jsonb_build_object('key', 'disciplines', 'emoji', '', 'icon', coalesce(f.decl_icon, 'session'),
                              'label', f.decl_label)
             where f.decl_label is not null
            union all select 26, jsonb_build_object('key', 'house', 'emoji', '🎓', 'icon', 'campus',
                              'label', coalesce(f.abbrev, 'Same program') || ' · same house')
             where f.same_program
            union all select 25.5, jsonb_build_object('key', 'tag:' || tv.key, 'emoji', '', 'icon', tv.icon, 'label', tv.label)
              from interest_vocab tv
             where tv.key = any (f.shared_tags)
            union all select 25, jsonb_build_object('key', 'patron', 'emoji', '⬡', 'icon', 'shield', 'label', 'Both ' || f.patron_name)
             where not f.same_program and f.same_patron and f.patron_name is not null
            union all select 24, jsonb_build_object('key', 'uni', 'emoji', '📍', 'icon', 'campus', 'label', 'Same uni')
             where not f.same_program and not f.same_patron and f.same_uni
            union all select 23, jsonb_build_object('key', 'goal', 'emoji', '🎯', 'icon', 'target', 'label', 'Same goal')
             where f.id_visible and f.goal_overlap
            union all select 22, jsonb_build_object('key', 'early', 'emoji', '🌅', 'icon', 'clock', 'label', '6am')
             where f.v_early >= 0.35 and f.c_early >= 0.35
            union all select 21.5, jsonb_build_object('key', 'intent:' || gv.key, 'emoji', '', 'icon', gv.icon,
                              'label', coalesce(gv.match_label, gv.label))
              from interest_vocab gv
             where gv.kind = 'goal' and gv.key = any (f.shared_goals)
            union all select 21, jsonb_build_object('key', 'night', 'emoji', '🦉', 'icon', 'clock', 'label', 'Night owl')
             where f.v_night >= 0.35 and f.c_night >= 0.35
            union all select 20, jsonb_build_object('key', 'streak', 'emoji', '🔥', 'icon', 'streak',
                              'label', (f.band_streak / 7 * 7) || '-day streak club')
             where f.streak_band
            union all select 10, jsonb_build_object('key', 'interest:' || i, 'emoji', '✨', 'icon', 'sparkle', 'label', i)
              from unnest(f.shared_interests) i
             where f.id_visible
          ) r),
         -- Both mixes as percentages, for the detail screen's overlap bars.
         jsonb_build_object('study', round(100 * coalesce(f.v_study, 0)), 'deep_work', round(100 * coalesce(f.v_deep, 0)),
                            'gym', round(100 * coalesce(f.v_gym, 0)), 'run', round(100 * coalesce(f.v_run, 0))),
         jsonb_build_object('study', round(100 * coalesce(f.c_study, 0)), 'deep_work', round(100 * coalesce(f.c_deep, 0)),
                            'gym', round(100 * coalesce(f.c_gym, 0)), 'run', round(100 * coalesce(f.c_run, 0))),
         -- Live: only through the account's show_live_status, and to non-friends only if they opted in.
         exists (select 1 from lock_in_sessions s
                  where s.user_id = f.id and s.status = 'active' and not coalesce(s.paused, false))
           and coalesce((select p.show_live_status from profiles p where p.id = f.id), true)
           and (are_friends(p_viewer, f.id)
                or coalesce((select ms.show_live from match_settings ms where ms.user_id = f.id), false)),
         are_friends(p_viewer, f.id),
         f.id_visible
    from final f;
$function$;

-- live_status(uuid)  (live md5 d9f5bf977b7cee7dc5103e85e93d5e51)
CREATE OR REPLACE FUNCTION public.live_status(p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_session lock_in_sessions;
  v_last_check_in timestamptz;
  v_elapsed_minutes int;
begin
  select * into v_session from lock_in_sessions where user_id = p_user_id and status = 'active';
  if v_session.id is not null then
    -- 0218: credited minutes (frozen while paused), and say so when they are.
    v_elapsed_minutes := floor(lock_in_credited_seconds(v_session, now()) / 60)::int;
    return case when v_session.paused then 'paused Â· ' else 'locked in now Â· ' end
      || initcap(v_session.goal_type) || ' Â· ' || v_elapsed_minutes || 'm';
  end if;

  select max(created_at) into v_last_check_in from check_ins where user_id = p_user_id and removed_at is null
    and (source <> 'strava' or p_user_id = auth.uid());  -- 0319 · Strava is owner-only
  if v_last_check_in is null then
    return 'no activity yet';
  end if;

  return 'last active ' || case
    when now() - v_last_check_in < interval '1 hour' then extract(epoch from now() - v_last_check_in)::int / 60 || 'm ago'
    when now() - v_last_check_in < interval '24 hours' then extract(epoch from now() - v_last_check_in)::int / 3600 || 'h ago'
    else extract(epoch from now() - v_last_check_in)::int / 86400 || 'd ago'
  end;
end;
$function$;

-- ─────────────────────────────── 4. Assertions ───────────────────────────────

do $assert$
declare
  r record;
  v_acl text;
  v_src text;
  v_qual text;
begin
  -- Policy: present, the only SELECT policy, and actually carries the Strava clause.
  select pol.qual into v_qual from pg_policies pol
   where pol.schemaname = 'public' and pol.tablename = 'check_ins'
     and pol.policyname = 'check_ins: read if circle-mate' and pol.cmd = 'SELECT';
  if v_qual is null or v_qual !~ 'strava' then
    raise exception '0319 assert: check_ins select policy missing or without the strava clause (%)', v_qual;
  end if;
  if (select count(*) from pg_policies pol
       where pol.schemaname = 'public' and pol.tablename = 'check_ins' and pol.cmd in ('SELECT', 'ALL')) <> 1 then
    raise exception '0319 assert: check_ins has more than one SELECT policy';
  end if;

  -- Every restated function: still one signature, same ACL as live before 0319, body carries 0319.
  for r in select * from (values
    ('public.accrue_campfire_xp()', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.get_campfire_preview(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_campfire_stats(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_my_campfire_heat()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.notify_group_of_check_in()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.agora_attachment_snapshot(uuid,text,uuid,text)', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.post_session_to_agora(uuid,text,text[],text,uuid,uuid)', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_agora_lockins(integer)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.challenge_metric_value(text,uuid,timestamp with time zone)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.challenge_metric_value(text,uuid,timestamp with time zone,text)', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.social_challenge_score(uuid,text,timestamp with time zone,timestamp with time zone)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.social_challenge_score(uuid,text,timestamp with time zone,timestamp with time zone,text)', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.challenge_racer_score(uuid,uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_group_challenge_watch(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.season_score(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.user_metric(uuid,text,text)', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.get_global_leaderboard(integer)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_university_leaderboard(text,integer)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_group_leaderboard(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_my_circle_ranks()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_gym_board(text,text)', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('public.get_campus_week_log(integer)', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.lockin_window_count(text,text,timestamp with time zone,integer)', '{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.milestone_effort(uuid)', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.get_my_friends()', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_profile_stats(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_user_lockin_stats(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_user_lock_in_photos(uuid,integer)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_discipline_mix(uuid,text)', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_profile_identity(uuid)', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.get_trophy_hall(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('public.grind_alike_rows(uuid,uuid,text)', '{postgres=X/postgres,service_role=X/postgres}'),
    ('public.live_status(uuid)', '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}')
  ) t(sig, acl) loop
    select p.proacl::text, p.prosrc into v_acl, v_src from pg_proc p where p.oid = to_regprocedure(r.sig);
    if v_src is null then
      raise exception '0319 assert: % is gone', r.sig;
    end if;
    if v_acl is distinct from r.acl then
      raise exception '0319 assert: % ACL changed (% -> %)', r.sig, r.acl, v_acl;
    end if;
    if v_src !~ 'strava' then
      raise exception '0319 assert: % does not carry the 0319 strava filter', r.sig;
    end if;
  end loop;

  -- No overload was created on the way (same-signature replace only).
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('accrue_campfire_xp', 'agora_attachment_snapshot', 'challenge_metric_value', 'challenge_racer_score', 'get_agora_lockins', 'get_campfire_preview', 'get_campfire_stats', 'get_campus_week_log', 'get_discipline_mix', 'get_global_leaderboard', 'get_group_challenge_watch', 'get_group_leaderboard', 'get_gym_board', 'get_my_campfire_heat', 'get_my_circle_ranks', 'get_my_friends', 'get_profile_identity', 'get_profile_stats', 'get_trophy_hall', 'get_university_leaderboard', 'get_user_lock_in_photos', 'get_user_lockin_stats', 'grind_alike_rows', 'live_status', 'lockin_window_count', 'milestone_effort', 'notify_group_of_check_in', 'post_session_to_agora', 'season_score', 'social_challenge_score', 'user_metric')
     group by p.proname
    having count(*) > case when p.proname in ('challenge_metric_value', 'social_challenge_score') then 2 else 1 end
  ) then
    raise exception '0319 assert: an unexpected overload exists for a restated function';
  end if;

  -- The new trigger function: nobody may call it directly.
  if has_function_privilege('anon', 'public.messages_refuse_strava_lockin()', 'execute')
     or has_function_privilege('authenticated', 'public.messages_refuse_strava_lockin()', 'execute') then
    raise exception '0319 assert: messages_refuse_strava_lockin is executable by a client role';
  end if;
  if not exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.messages'::regclass and t.tgname = 'messages_refuse_strava_lockin') then
    raise exception '0319 assert: messages_refuse_strava_lockin trigger missing';
  end if;
end
$assert$;
