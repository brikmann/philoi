-- 0329 — The daily fire goal retires with the economy.
--
-- Noah, 2026-12-15: "retire everything with the economy, including the daily fire goal".
-- economy_v2_set_retired(true) already ran (embers converted, boxes opened, season crons parked), and
-- the daily fire's ember trigger (economy_on_flame_meter_complete) goes through economy_move_embers,
-- which mints nothing while retired. Two paths were left:
--
--   · get_or_create_daily_fire paid its own completion bonus — 50 bonus XP (bonus_xp_awards) and 5
--     embers straight onto profiles.embers — and returned just_completed = true, which makes the old
--     App Store build draw the "You're on fire" payout. While retired it pays nothing and never
--     reports a fresh completion. It still returns the same row shape (installed builds read it).
--   · publish_flame_completion posted the completion to every campfire. While retired: a no-op.
--
-- Both read economy_gacha_retired(), so economy_v2_set_retired(false) brings the daily fire back.
-- Spliced from the LIVE bodies (2026-12-15); the pre-check refuses if either changed since.
-- Signatures and return types unchanged (create or replace is safe). The v2 app stops calling the
-- daily fire and drops its Settings section in the same release.

begin;

do $pre$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public.get_or_create_daily_fire(date,timestamptz,timestamptz)'::regprocedure)
     <> 'ed660d5bf4351783c80c2dd37d5f64a3' then
    raise exception '0329: get_or_create_daily_fire changed since 2026-12-15; re-splice from live';
  end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.publish_flame_completion(date)'::regprocedure)
     <> '3e0de9e1d0bd714072c40b5eebd04936' then
    raise exception '0329: publish_flame_completion changed since 2026-12-15; re-splice from live';
  end if;
end;
$pre$;

CREATE OR REPLACE FUNCTION public.get_or_create_daily_fire(p_day date, p_day_start timestamp with time zone, p_day_end timestamp with time zone)
 RETURNS TABLE(day date, goal_xp numeric, progress_xp numeric, completed boolean, just_completed boolean, bonus_xp numeric, bonus_embers integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c_floor constant numeric := 1;
  c_cap constant numeric := 5;
  c_stretch_streak constant int := 3;
  c_stretch_factor constant numeric := 1.15;
  c_smoothing_alpha constant numeric := 0.3;
  c_new_user_days constant int := 7;
  c_default_xp_per_lockin constant numeric := 50;
  -- Roughly one real lock-in's worth (a genuine session commonly earns ~90-200+ XP) — the
  -- daily goal must never read as achievable by something less than a real session.
  c_min_goal_xp constant numeric := 90;
  c_completion_bonus_xp constant numeric := 50;
  c_completion_bonus_embers constant int := 5;

  v_row daily_fire;
  v_mode text;
  v_manual_target int;
  v_account_created_at timestamptz;
  v_avg_xp_per_lockin numeric;
  v_avg14 numeric;
  v_prev_goal numeric;
  v_streak int;
  v_raw_lockins numeric;
  v_goal_lockins numeric;
  v_goal_xp numeric;
  v_progress numeric;
  v_just_completed boolean := false;
  v_bonus_xp numeric := 0;
  v_bonus_embers int := 0;
begin
  select * into v_row from daily_fire df where df.user_id = auth.uid() and df.day = p_day;

  if v_row.day is null then
    select daily_goal_mode, daily_goal_manual_target, created_at
    into v_mode, v_manual_target, v_account_created_at
    from profiles where id = auth.uid();

    select coalesce(avg(xp_earned), c_default_xp_per_lockin) into v_avg_xp_per_lockin
    from (
      select xp_earned from check_ins
      where user_id = auth.uid() and duration_seconds is not null and removed_at is null
      order by created_at desc limit 30
    ) recent;

    -- Never let a thin or corrupted history drag the per-lockin average below the no-history
    -- default — this is the input to the goal_xp calc below, not a guarantee on its own.
    v_avg_xp_per_lockin := greatest(v_avg_xp_per_lockin, c_default_xp_per_lockin);

    if v_mode = 'manual' then
      v_goal_lockins := greatest(1, coalesce(v_manual_target, 1));
    elsif v_account_created_at > p_day_start - (c_new_user_days || ' days')::interval then
      v_goal_lockins := c_floor;
    else
      select coalesce(count(*)::numeric, 0) / 14.0 into v_avg14
      from check_ins
      where user_id = auth.uid()
        and duration_seconds is not null and removed_at is null
        and created_at >= p_day_start - interval '14 days'
        and created_at < p_day_start;

      select df.goal_lockins into v_prev_goal from daily_fire df
      where df.user_id = auth.uid() and df.day = p_day - 1;

      with recursive streak_days as (
        select (p_day - 1) as d
        where exists (
          select 1 from daily_fire df where df.user_id = auth.uid() and df.day = p_day - 1 and df.completed = true
        )
        union all
        select streak_days.d - 1 from streak_days
        where exists (
          select 1 from daily_fire df where df.user_id = auth.uid() and df.day = streak_days.d - 1 and df.completed = true
        )
      )
      select count(*) into v_streak from streak_days;

      v_raw_lockins := greatest(c_floor, coalesce(v_avg14, c_floor));
      if v_streak >= c_stretch_streak then
        v_raw_lockins := v_raw_lockins * c_stretch_factor;
      end if;
      v_raw_lockins := least(c_cap, v_raw_lockins);

      if v_prev_goal is not null then
        v_goal_lockins := c_smoothing_alpha * v_raw_lockins + (1 - c_smoothing_alpha) * v_prev_goal;
      else
        v_goal_lockins := v_raw_lockins;
      end if;
    end if;

    -- Hard floor: whatever the mode/history produced, the goal is never below one real session.
    v_goal_xp := greatest(round(v_goal_lockins * v_avg_xp_per_lockin), c_min_goal_xp);

    insert into daily_fire (user_id, day, goal_lockins, goal_xp, progress_xp, completed)
    values (auth.uid(), p_day, v_goal_lockins, v_goal_xp, 0, false)
    returning * into v_row;
  end if;

  select coalesce(sum(xp_earned), 0) into v_progress
  from check_ins
  where user_id = auth.uid() and duration_seconds is not null and removed_at is null
    and created_at >= p_day_start and created_at < p_day_end;

  -- 0329: a retired economy pays nothing for the daily fire (no bonus XP, no embers) and never
  -- reports a fresh completion, so no installed build draws its payout screen. Progress and
  -- `completed` are still recorded below.
  if v_progress >= v_row.goal_xp and not v_row.completed and not public.economy_gacha_retired() then
    v_just_completed := true;
    v_bonus_xp := c_completion_bonus_xp;
    v_bonus_embers := c_completion_bonus_embers;

    insert into bonus_xp_awards (user_id, amount, reason)
    values (auth.uid(), v_bonus_xp, 'daily_fire:' || p_day);

    update profiles set embers = embers + v_bonus_embers where id = auth.uid();
  end if;

  update daily_fire df
  set progress_xp = v_progress,
      completed = df.completed or (v_progress >= v_row.goal_xp),
      completed_at = case when v_just_completed then now() else df.completed_at end
  where df.user_id = auth.uid() and df.day = p_day
  returning * into v_row;

  return query select v_row.day, v_row.goal_xp, v_row.progress_xp, v_row.completed, v_just_completed, v_bonus_xp, v_bonus_embers;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_flame_completion(p_day date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_completed boolean;
  v_post_id uuid;
begin
  -- 0329: retired with the economy. A silent no-op, so an installed build that still calls it is fine.
  if public.economy_gacha_retired() then
    return;
  end if;

  select completed into v_completed from daily_fire where user_id = auth.uid() and day = p_day;
  if not coalesce(v_completed, false) then
    raise exception 'Today''s fire is not complete yet.';
  end if;

  insert into flame_completion_posts (user_id, day)
  values (auth.uid(), p_day)
  on conflict (user_id, day) do update set user_id = excluded.user_id
  returning id into v_post_id;

  insert into flame_completion_circles (post_id, circle_id)
  select v_post_id, gm.group_id from group_members gm where gm.user_id = auth.uid()
  on conflict do nothing;
end;
$function$;

-- Both use auth.uid(): signed-in callers only.
revoke execute on function public.get_or_create_daily_fire(date, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_or_create_daily_fire(date, timestamptz, timestamptz) to authenticated;
revoke execute on function public.publish_flame_completion(date) from public, anon;
grant execute on function public.publish_flame_completion(date) to authenticated;

do $post$
begin
  if (select prosrc !~ 'not public\.economy_gacha_retired\(\) then' from pg_proc
       where oid = 'public.get_or_create_daily_fire(date,timestamptz,timestamptz)'::regprocedure) then
    raise exception '0329: daily fire payout is not gated';
  end if;
  if (select prosrc !~ 'if public\.economy_gacha_retired\(\) then' from pg_proc
       where oid = 'public.publish_flame_completion(date)'::regprocedure) then
    raise exception '0329: publish_flame_completion is not gated';
  end if;
  if has_function_privilege('anon', 'public.get_or_create_daily_fire(date,timestamptz,timestamptz)', 'execute') then
    raise exception '0329: anon can execute get_or_create_daily_fire';
  end if;
end;
$post$;

commit;
