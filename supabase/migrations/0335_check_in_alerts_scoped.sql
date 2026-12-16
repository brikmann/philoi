-- 0335 · spec 24 N1 — "X locked in" stops fanning out to rooms, and the Laurier Gym room stops
-- auto-joining every school.
--
-- Found by the 2026-12-16 sim QA run: notify_group_of_check_in pushed every lock-in to every member
-- of every group the poster was in, and join_gym_room_on_signup (0302) put EVERY new profile in the
-- 59-member Laurier Gym room. So every student's lock-in pinged ~58 strangers; the QA accounts alone
-- produced 395 bell rows in real feeds. The bell rows also routed to '/group/[groupId]' with empty
-- params (no single group to name), so tapping one did nothing.
--
-- 1. notify_group_of_check_in
--    - skips the Laurier Gym room and any group over 20 members (a room, not a circle);
--    - skips recipients who blocked the poster or whom the poster blocked;
--    - at most one "locked in" per poster → recipient per 4 hours (the Friends & social promise);
--    - goes through notify_event: one route for the bell row AND the push ('/friend-profile',
--      {userId}), the actor on the row, notification prefs + quiet hours honored, and
--      philoi.suppress_push honored for probes;
--    - title without the 🔥 decoration.
-- 2. join_gym_room_on_signup only joins Wilfrid Laurier University profiles. university is null at
--    INSERT (onboarding sets it later), so the trigger now also fires on UPDATE OF university.
-- 3. The QA accounts (qa.%@philoi.app) leave the gym room. group_members has no delete trigger, so
--    this posts nothing to the room. Real non-Laurier members are NOT removed here (Noah's call).

create or replace function public.notify_group_of_check_in()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_poster_name text;
  v_recipient_ids uuid[];
begin
  -- 0319 · Strava is owner-only: a Strava import never announces itself to anyone else.
  if new.source = 'strava' then
    return new;
  end if;
  -- 0324 · a Health import is a past workout, not a live session: no "X locked in" push.
  if new.source in ('healthkit', 'health_connect') then
    return new;
  end if;
  select display_name into v_poster_name from profiles where id = new.user_id;

  select coalesce(array_agg(distinct gm2.user_id), '{}')
  into v_recipient_ids
  from group_members gm1
  join group_members gm2 on gm1.group_id = gm2.group_id
  where gm1.user_id = new.user_id
    and gm2.user_id <> new.user_id
    -- 0335 · circles only: never the gym room, never a room-sized group.
    and gm1.group_id <> 'a11a0000-0000-4000-8000-000000000001'
    and (select count(*) from group_members x where x.group_id = gm1.group_id) <= 20
    -- 0335 · blocks, either way.
    and not exists (
      select 1 from blocked_users b
      where (b.blocker_id = gm2.user_id and b.blocked_id = new.user_id)
         or (b.blocker_id = new.user_id and b.blocked_id = gm2.user_id)
    )
    -- 0335 · one per poster → recipient per 4 h.
    and not exists (
      select 1 from notification_events ne
      where ne.user_id = gm2.user_id
        and ne.type = 'check_in'
        and ne.actor_id = new.user_id
        and ne.created_at > now() - interval '4 hours'
    );

  if array_length(v_recipient_ids, 1) > 0 then
    perform notify_event(
      v_recipient_ids,
      'check_in',
      coalesce(v_poster_name, 'Someone') || ' locked in',
      coalesce(new.goal_detail, new.goal_label, initcap(new.goal_type)),
      new.user_id,
      null,
      '/friend-profile',
      jsonb_build_object('userId', new.user_id),
      null,
      null,
      jsonb_build_object('goal_type', new.goal_type)
    );
  end if;

  return new;
end;
$function$;

create or replace function public.join_gym_room_on_signup()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  begin
    if new.is_disabled then
      return null;
    end if;
    -- 0335 · Laurier students only, and only when the school is newly set to Laurier.
    if new.university is distinct from 'Wilfrid Laurier University' then
      return null;
    end if;
    if tg_op = 'UPDATE' and old.university is not distinct from new.university then
      return null;
    end if;

    insert into group_members (group_id, user_id, role)
    select g.id, new.id, 'member'
    from groups g
    where g.id = 'a11a0000-0000-4000-8000-000000000001'
    on conflict (group_id, user_id) do nothing;
  exception when others then
    -- Signing up must never fail because the gym room did (room deleted, a future constraint…).
    raise warning '0302 — could not auto-join % to the Laurier Gym room: %', new.id, sqlerrm;
  end;
  return null;
end;
$function$;

drop trigger if exists profiles_join_gym_room on public.profiles;
create trigger profiles_join_gym_room
  after insert or update of university on public.profiles
  for each row execute function public.join_gym_room_on_signup();

delete from group_members
where group_id = 'a11a0000-0000-4000-8000-000000000001'
  and user_id in (select id from auth.users where email like 'qa.%@philoi.app');
