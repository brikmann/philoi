-- 0334 · Arrival alerts + "friends out tonight" (spec 23 §5, §6).
--
-- An AFTER trigger on presence. When a check-in LANDS (a new place, or the same place again after the
-- 30-min lapse), it tells the arriving user's friends:
--
--   friend_arrived       "Jordan just got to Library". Only friends the arriver SHARES WITH: an
--                        unexpired location_shares row to that friend, or live sharing set to all
--                        friends (location_sharing_prefs mode 'all'). Never while the arriver is in
--                        Ghost (visibility 'off'), never across a block, never if the recipient muted
--                        the arriver (friend_alert_mutes). Throttled: 1 per arriver per venue per 3 h
--                        per recipient, and at most 6 a day per recipient (campus day, Toronto).
--   friends_out_tonight  "3 friends are at Phil's". A 'night' venue, inside nightlife hours
--                        (nightlife_night_of, the SQL twin of src/lib/nightlife-hours.ts), when >= 3 of
--                        the recipient's friends who share with them are checked in there. Once per
--                        venue per night per recipient.
--
-- Both go through notify_event, so the per-type switches (type_friend_arrived, type_friends_out_tonight,
-- Settings → Notifications) and quiet hours gate the PUSH; the bell row always lands, as for every
-- other type. philoi.suppress_push is honoured by notify_event.
--
-- SAFETY: this runs inside set_presence. Any error here is caught and logged as a warning: a broken
-- alert must never make a check-in fail.

begin;

-- ── per-friend mute ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.friend_alert_mutes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  friend_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id)
);
alter table public.friend_alert_mutes enable row level security;

drop policy if exists friend_alert_mutes_own_select on public.friend_alert_mutes;
create policy friend_alert_mutes_own_select on public.friend_alert_mutes
  for select to authenticated using (user_id = auth.uid());
drop policy if exists friend_alert_mutes_own_insert on public.friend_alert_mutes;
create policy friend_alert_mutes_own_insert on public.friend_alert_mutes
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists friend_alert_mutes_own_delete on public.friend_alert_mutes;
create policy friend_alert_mutes_own_delete on public.friend_alert_mutes
  for delete to authenticated using (user_id = auth.uid());

revoke all on public.friend_alert_mutes from public, anon;
grant select, insert, delete on public.friend_alert_mutes to authenticated;

create or replace function public.set_friend_alert_muted(p_friend uuid, p_muted boolean)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then raise exception 'Not signed in.' using errcode = '42501'; end if;
  if p_friend is null or p_friend = v_me then raise exception 'Pick a friend.' using errcode = '22023'; end if;
  if p_muted then
    insert into friend_alert_mutes (user_id, friend_id) values (v_me, p_friend) on conflict do nothing;
  else
    delete from friend_alert_mutes m where m.user_id = v_me and m.friend_id = p_friend;
  end if;
  return p_muted;
end;
$function$;

revoke all on function public.set_friend_alert_muted(uuid, boolean) from public, anon;
grant execute on function public.set_friend_alert_muted(uuid, boolean) to authenticated;

-- ── nightlife hours (twin of src/lib/nightlife-hours.ts) ────────────────────────────────────────
--   Thu–Sat 20:00 → 03:00, Sun–Wed 21:00 → 02:00, campus time (America/Toronto). Returns the date
--   the NIGHT started on (after-midnight belongs to the previous evening), or NULL outside hours.
create or replace function public.nightlife_night_of(p_at timestamptz default now())
returns date
language plpgsql
stable
set search_path to 'public'
as $function$
declare
  v_local timestamp := p_at at time zone 'America/Toronto';
  v_min int := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;
  v_dow int := extract(dow from v_local)::int;        -- 0 Sun … 6 Sat
  v_prev int := (extract(dow from v_local)::int + 6) % 7;
begin
  if v_min >= (case when v_dow between 4 and 6 then 20 * 60 else 21 * 60 end) then
    return v_local::date;
  end if;
  if v_min < (case when v_prev between 4 and 6 then 3 * 60 else 2 * 60 end) then
    return v_local::date - 1;
  end if;
  return null;
end;
$function$;

revoke all on function public.nightlife_night_of(timestamptz) from public, anon;
grant execute on function public.nightlife_night_of(timestamptz) to authenticated;

-- ── does OWNER share their location with VIEWER right now (no auth.uid(): trigger-safe) ─────────
create or replace function public.shares_location_with(p_owner uuid, p_viewer uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (select 1 from location_shares s
                  where s.owner_id = p_owner and s.viewer_id = p_viewer
                    and (s.expires_at is null or s.expires_at > now()))
      or exists (select 1 from location_sharing_prefs lp
                  where lp.user_id = p_owner and lp.mode = 'all'
                    and (lp.all_expires_at is null or lp.all_expires_at > now()));
$function$;

-- Internal: called only by the trigger. Not granted to clients (it answers about any pair).
revoke all on function public.shares_location_with(uuid, uuid) from public, anon, authenticated;

-- ── the trigger ─────────────────────────────────────────────────────────────────────────────────
create or replace function public.presence_friend_alerts()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_place campus_places%rowtype;
  v_name text;
  v_lockin boolean;
  v_day_start timestamptz := (date_trunc('day', now() at time zone 'America/Toronto')) at time zone 'America/Toronto';
  v_night date;
  v_friends uuid[];
  v_recipients uuid[];
  r record;
begin
  if new.place_id is null or new.visibility = 'off' then return new; end if;
  if tg_op = 'UPDATE' and old.place_id is not distinct from new.place_id
     and old.updated_at > now() - interval '30 minutes' then
    return new; -- same venue, still live: not an arrival
  end if;

  begin
    select * into v_place from campus_places cp where cp.id = new.place_id;
    if not found then return new; end if;
    select coalesce(p.display_name, 'A friend') into v_name from profiles p
     where p.id = new.user_id and not coalesce(p.is_disabled, false);
    if v_name is null then return new; end if;

    v_lockin := exists (select 1 from lock_in_sessions ls
                         where ls.user_id = new.user_id and ls.status = 'active'
                           and ls.started_at > now() - interval '12 hours');

    -- friends of the arriver who can be told (shared with, not blocked, not muted, not disabled)
    select coalesce(array_agg(distinct x.friend_id), '{}') into v_friends
      from (
        select case when fr.requester_id = new.user_id then fr.recipient_id else fr.requester_id end as friend_id
          from friend_requests fr
         where fr.status = 'accepted'
           and (fr.requester_id = new.user_id or fr.recipient_id = new.user_id)
      ) x
     where shares_location_with(new.user_id, x.friend_id)
       and not exists (select 1 from blocked_users b
                        where (b.blocker_id = new.user_id and b.blocked_id = x.friend_id)
                           or (b.blocker_id = x.friend_id and b.blocked_id = new.user_id))
       and not exists (select 1 from friend_alert_mutes m where m.user_id = x.friend_id and m.friend_id = new.user_id)
       and not exists (select 1 from profiles p where p.id = x.friend_id and coalesce(p.is_disabled, false));
    if cardinality(v_friends) = 0 then return new; end if;

    -- §5 arrival
    select array_agg(f.friend_id) into v_recipients
      from unnest(v_friends) as f(friend_id)
     where not exists (
             select 1 from notification_events ne
              where ne.user_id = f.friend_id and ne.type = 'friend_arrived'
                and ne.actor_id = new.user_id and ne.target_id = new.place_id
                and ne.created_at > now() - interval '3 hours')
       and (select count(*) from notification_events ne
             where ne.user_id = f.friend_id and ne.type = 'friend_arrived'
               and ne.created_at >= v_day_start) < 6;

    if v_recipients is not null and cardinality(v_recipients) > 0 then
      perform notify_event(
        v_recipients,
        'friend_arrived',
        v_name || ' just got to ' || v_place.name,
        case when v_lockin then 'Tap to join their lock-in.' else 'Tap to see them on the map.' end,
        new.user_id, new.place_id,
        '/map', jsonb_build_object('friend', new.user_id::text),
        null, 'circle',
        jsonb_build_object('type', 'friend_arrived', 'place_id', new.place_id, 'from_user_id', new.user_id)
      );
    end if;

    -- §6 group (night venues, nightlife hours only)
    v_night := nightlife_night_of(now());
    if v_place.category = 'night' and v_night is not null then
      for r in
        select f.friend_id as viewer,
               (select count(*) from presence pr
                 where pr.place_id = new.place_id
                   and pr.user_id <> f.friend_id
                   and pr.visibility <> 'off'
                   and pr.updated_at > now() - interval '30 minutes'
                   and exists (select 1 from friend_requests fr
                                where fr.status = 'accepted'
                                  and ((fr.requester_id = pr.user_id and fr.recipient_id = f.friend_id)
                                    or (fr.requester_id = f.friend_id and fr.recipient_id = pr.user_id)))
                   and shares_location_with(pr.user_id, f.friend_id)
                   and not exists (select 1 from friend_alert_mutes m where m.user_id = f.friend_id and m.friend_id = pr.user_id)
                   and not exists (select 1 from blocked_users b
                                    where (b.blocker_id = pr.user_id and b.blocked_id = f.friend_id)
                                       or (b.blocker_id = f.friend_id and b.blocked_id = pr.user_id))
               )::int as n
          from unnest(v_friends) as f(friend_id)
         where not exists (select 1 from presence me
                            where me.user_id = f.friend_id and me.place_id = new.place_id
                              and me.updated_at > now() - interval '30 minutes')
           and not exists (select 1 from notification_events ne
                            where ne.user_id = f.friend_id and ne.type = 'friends_out_tonight'
                              and ne.target_id = new.place_id
                              and ne.payload ->> 'night' = v_night::text)
      loop
        if r.n >= 3 then
          perform notify_event(
            array[r.viewer],
            'friends_out_tonight',
            r.n || ' friends are at ' || v_place.name,
            'Tap to see who''s out.',
            new.user_id, new.place_id,
            '/map', jsonb_build_object('place', new.place_id::text),
            null, 'circle',
            jsonb_build_object('type', 'friends_out_tonight', 'place_id', new.place_id, 'night', v_night::text)
          );
        end if;
      end loop;
    end if;
  exception when others then
    raise warning 'presence_friend_alerts: % (%)', sqlerrm, sqlstate;
  end;
  return new;
end;
$function$;

revoke all on function public.presence_friend_alerts() from public, anon, authenticated;

drop trigger if exists presence_friend_alerts on public.presence;
create trigger presence_friend_alerts
  after insert or update of place_id on public.presence
  for each row execute function public.presence_friend_alerts();

do $verify$
begin
  -- nightlife twin: spot checks against the TS table (Toronto is UTC-5 in December)
  if nightlife_night_of('2026-12-18 21:30-05') is distinct from '2026-12-18'::date then  -- Fri 21:30
    raise exception '0334: Fri 21:30 should be Friday night';
  end if;
  if nightlife_night_of('2026-12-19 02:30-05') is distinct from '2026-12-18'::date then  -- Sat 02:30
    raise exception '0334: Sat 02:30 should be Friday night';
  end if;
  if nightlife_night_of('2026-12-21 02:30-05') is not null then                            -- Mon 02:30
    raise exception '0334: Mon 02:30 should be closed (Sunday night ends 02:00)';
  end if;
  if nightlife_night_of('2026-12-16 20:30-05') is not null then                            -- Wed 20:30
    raise exception '0334: Wed 20:30 should be closed (opens 21:00)';
  end if;
  if nightlife_night_of('2026-12-17 20:30-05') is distinct from '2026-12-17'::date then  -- Thu 20:30
    raise exception '0334: Thu 20:30 should be Thursday night';
  end if;
  if has_function_privilege('authenticated', 'public.shares_location_with(uuid,uuid)', 'execute')
     or has_function_privilege('anon', 'public.shares_location_with(uuid,uuid)', 'execute') then
    raise exception '0334: shares_location_with is client-callable';
  end if;
  if has_function_privilege('anon', 'public.set_friend_alert_muted(uuid,boolean)', 'execute')
     or not has_function_privilege('authenticated', 'public.set_friend_alert_muted(uuid,boolean)', 'execute') then
    raise exception '0334: set_friend_alert_muted grants are wrong';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'presence_friend_alerts'
                  and tgrelid = 'public.presence'::regclass) then
    raise exception '0334: trigger missing';
  end if;
end
$verify$;

commit;
