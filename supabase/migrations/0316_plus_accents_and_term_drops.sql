-- 0316 — Philoi+ name accents + Term drops + where you lock in + friends' patterns (PHILOI_PLUS_SPEC §5b, §5c, §3e, §3f)
--
-- Philoi+ never touches XP, rank, Board standing, challenges or rewards. Nothing here writes to any
-- of those: it adds one cosmetic profile column, one catalog table, two cosmetic grant paths, and one
-- own-rows table of where your sessions happened.
--
-- NAME ACCENT
--   profiles.name_accent — one of six allowlisted keys, or null. Clients NEVER read it for other
--   people: they call name_accents(ids), which returns an accent only where is_philoi_plus(id) is
--   true right now. A lapsed member's accent just stops coming back (no cleanup job) and returns if
--   they resubscribe. set_name_accent() is the only intended writer (Plus + allowlist checked); a
--   direct client UPDATE of the column is harmless, because the CHECK holds the allowlist and the
--   read path re-checks Plus.
--   Profile UPDATE triggers were checked: lock_profile_privilege_flags only raises on is_admin /
--   is_dev changes, lock_profile_moderation_fields only pins is_disabled / disabled_at, and the
--   ugc / verification / rank-visibility triggers are `update of <other columns>`. None fire on a
--   name_accent-only update.
--
-- TERM DROPS
--   term_drops(item_id → cosmetic_rarity) — three cosmetics per term, claimable by a Plus member
--   inside [starts_at, ends_at) via claim_term_drop(). A claim inserts into cosmetics_owned
--   (source 'earned', provenance 'term_drop:<term>'), so it is idempotent on the existing
--   (user_id, cosmetic_key) unique index. No randomness, no currency, no purchase.
--
--   DELIBERATELY NOT added to plus_cosmetics. 0313's equip_cosmetic lets a Plus member wear any
--   plus_cosmetics item WITHOUT owning it, and economy_v2_convert_legacy hands out unowned
--   plus_cosmetics by budget when the retire switch flips. Either would make an unclaimed drop
--   wearable / grantable after its term. Instead equip_cosmetic is restated to require owned AND
--   Plus for a term drop, and plus_revert_unowned_equips is restated to take a term drop off a
--   lapsed member (owned or not) — "yours forever, wearable while subscribed".
--
-- WHERE YOU LOCK IN (PHILOI_PLUS_SPEC §3e, mock 9)
--   check_in_places(check_in_id → check_ins, user_id, place_id → campus_places): the campus place you
--   were at when a session completed, copied from your LIVE presence row (fresh, < 30 min, place set)
--   by an AFTER INSERT trigger on check_ins. No place = no row: never home, never coordinates.
--
--   DELIBERATELY NOT a check_ins.place_id column, as the brief asked. check_ins' SELECT policy is
--   `user_id = auth.uid() OR is_circle_mate_of(user_id) OR is_admin()` (live, 2026-12-09), so a
--   column there would hand every circle-mate your place history. A side table with OWN-ROWS-only RLS
--   keeps the spec's promise ("readable only by you"). Deleted with the check-in and with the account.
--   Only `source = 'manual'` rows created just now get a place: a Strava/Health import or a backfill
--   must never be stamped with wherever you happen to be today. The trigger swallows its own errors:
--   a check-in is never blocked by this.
--
-- RESTATED FUNCTIONS: equip_cosmetic, plus_revert_unowned_equips. Each is guarded by the md5 of the
-- live body it was spliced from (2026-12-09); a mismatch means a sibling changed it — re-splice.
--
-- The W27 seed is commented out at the bottom: Noah approves the colourways first. With no rows the
-- Locker shelf hides and nothing is claimable.

-- ─────────────────────────────── 0. Splice guards ───────────────────────────────

do $guard$
declare
  v_md5 text;
begin
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.equip_cosmetic(text,text)'::regprocedure;
  if v_md5 is distinct from '5c3cf6a47a8a2bbdf984d20120982c96' then
    raise exception '0316: equip_cosmetic changed since 2026-12-09 (md5 %); re-splice from live', v_md5;
  end if;
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.plus_revert_unowned_equips(uuid)'::regprocedure;
  if v_md5 is distinct from '99cdfad307ef7a5b36b8d7d220c1c46e' then
    raise exception '0316: plus_revert_unowned_equips changed since 2026-12-09 (md5 %); re-splice from live', v_md5;
  end if;
end
$guard$;

-- ─────────────────────────────── 1. Name accent ───────────────────────────────

alter table public.profiles add column if not exists name_accent text null;

alter table public.profiles drop constraint if exists profiles_name_accent_allowed;
alter table public.profiles add constraint profiles_name_accent_allowed
  check (name_accent is null or name_accent in ('ember', 'gold', 'legend', 'sky', 'mint', 'rose'));

create or replace function public.set_name_accent(p_accent text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_accent text := nullif(btrim(coalesce(p_accent, '')), '');
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  -- Clearing is always allowed, Plus or not.
  if v_accent is not null then
    if not public.is_philoi_plus(v_user) then
      raise exception 'Name accents are part of Philoi+';
    end if;
    if v_accent not in ('ember', 'gold', 'legend', 'sky', 'mint', 'rose') then
      raise exception 'Unknown name accent %', v_accent;
    end if;
  end if;

  update profiles set name_accent = v_accent where id = v_user;
  return v_accent;
end;
$$;
revoke all on function public.set_name_accent(text) from public, anon;
grant execute on function public.set_name_accent(text) to authenticated;

-- SQL, not plpgsql: RETURNS TABLE(user_id, …) output names would shadow columns in a plpgsql body.
-- Only the first 200 ids are considered (a chat page batches well under that).
create or replace function public.name_accents(p_user_ids uuid[])
returns table (user_id uuid, accent text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.name_accent
  from profiles p
  where p.id = any ((p_user_ids)[1:200])
    and p.name_accent is not null
    and public.is_philoi_plus(p.id);
$$;
revoke all on function public.name_accents(uuid[]) from public, anon;
grant execute on function public.name_accents(uuid[]) to authenticated;

-- ─────────────────────────────── 2. Term drops ───────────────────────────────

create table if not exists public.term_drops (
  item_id    text primary key references public.cosmetic_rarity (cosmetic_key),
  slot       text not null check (slot in ('flame', 'flare', 'card')),
  term_key   text not null check (term_key ~ '^[FWS][0-9]{2}$'),
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  created_at timestamptz not null default now(),
  constraint term_drops_window check (ends_at > starts_at)
);
create index if not exists term_drops_term_idx on public.term_drops (term_key);
alter table public.term_drops enable row level security;
revoke all on public.term_drops from public, anon, authenticated;
drop policy if exists term_drops_read on public.term_drops;
create policy term_drops_read on public.term_drops for select to authenticated using (true);
grant select on public.term_drops to authenticated;

create or replace function public.claim_term_drop(p_item_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_drop term_drops%rowtype;
  v_n integer;
begin
  if v_user is null then raise exception 'Not signed in'; end if;

  select * into v_drop from term_drops where item_id = p_item_id;
  if not found then raise exception 'Unknown term drop %', p_item_id; end if;

  -- Ownership first: a re-call by an owner (even a lapsed one, even after the term) is a no-op.
  if exists (select 1 from cosmetics_owned o where o.user_id = v_user and o.cosmetic_key = p_item_id) then
    return jsonb_build_object('item_id', p_item_id, 'claimed', false, 'already_owned', true);
  end if;

  if not public.is_philoi_plus(v_user) then
    raise exception 'Term drops are part of Philoi+';
  end if;
  if now() < v_drop.starts_at or now() >= v_drop.ends_at then
    raise exception 'This drop is not claimable right now';
  end if;

  insert into cosmetics_owned (user_id, cosmetic_key, slot, source, provenance)
  values (v_user, v_drop.item_id, v_drop.slot, 'earned', 'term_drop:' || v_drop.term_key)
  on conflict (user_id, cosmetic_key) do nothing;
  get diagnostics v_n = row_count;

  return jsonb_build_object('item_id', p_item_id, 'claimed', v_n > 0, 'already_owned', v_n = 0);
end;
$$;
revoke all on function public.claim_term_drop(text) from public, anon;
grant execute on function public.claim_term_drop(text) to authenticated;

-- ─────────────────────────────── 2b. Where you lock in ───────────────────────────────

create table if not exists public.check_in_places (
  check_in_id uuid primary key references public.check_ins (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  place_id    uuid not null references public.campus_places (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists check_in_places_user_idx on public.check_in_places (user_id, created_at);
alter table public.check_in_places enable row level security;
revoke all on public.check_in_places from public, anon, authenticated;
drop policy if exists check_in_places_read_own on public.check_in_places;
create policy check_in_places_read_own on public.check_in_places
  for select to authenticated using (user_id = auth.uid());
grant select on public.check_in_places to authenticated;

create or replace function public.check_in_stamp_place()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.duration_seconds is null or new.duration_seconds <= 0
     or coalesce(new.source, 'manual') <> 'manual'
     or new.created_at < now() - interval '10 minutes' then
    return null;
  end if;
  insert into check_in_places (check_in_id, user_id, place_id)
  select new.id, new.user_id, pr.place_id
    from presence pr
   where pr.user_id = new.user_id
     and pr.place_id is not null
     and pr.updated_at > now() - interval '30 minutes'
  on conflict (check_in_id) do nothing;
  return null;
exception when others then
  -- Never block a check-in over a place stamp.
  raise warning '0316 check_in_stamp_place: % (%)', sqlerrm, sqlstate;
  return null;
end;
$$;
revoke all on function public.check_in_stamp_place() from public, anon, authenticated;

drop trigger if exists on_check_in_stamp_place on public.check_ins;
create trigger on_check_in_stamp_place
  after insert on public.check_ins
  for each row execute function public.check_in_stamp_place();

-- ─────────────────────────────── 2c. Friends' patterns (§3f, mocks F1–F3) ───────────────────────────────
-- Consent first. profiles.patterns_share is 'off' (default) or 'friends'. SHARING IS FREE; SEEING NEEDS
-- PLUS, and paying never gets past someone's setting:
--   friend_shares_patterns(friend)  true only for an accepted, unblocked friend whose setting is 'friends'.
--                                   The client uses it to tell "private" (false: plain line, no paywall)
--                                   from "locked" (true but not Plus: blurred preview + Philoi+).
--   friend_patterns(friend, from, to)  rows only when friend_shares_patterns AND is_philoi_plus(caller).
--                                   Per local day: total minutes and minutes by domain, plus the peak band
--                                   over the range (repeated on every row). UP TO YESTERDAY in the friend's
--                                   zone, never live. Excludes source='strava' (Strava's API terms) and
--                                   removed rows. Never places (check_in_places is not read), never Health
--                                   detail beyond the minutes, never calendar data.
-- NO VIEW LOGGING: neither function writes anything, and nothing records who looked.
-- Never on the Board: nothing here is read by any board, rank or challenge path.

alter table public.profiles add column if not exists patterns_share text not null default 'off';
alter table public.profiles drop constraint if exists profiles_patterns_share_allowed;
alter table public.profiles add constraint profiles_patterns_share_allowed check (patterns_share in ('off', 'friends'));

create or replace function public.set_patterns_share(p_share text)
returns text
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_share is null or p_share not in ('off', 'friends') then
    raise exception 'Unknown patterns setting.' using errcode = '22023';
  end if;
  update profiles set patterns_share = p_share where id = auth.uid();
  return p_share;
end;
$$;

revoke execute on function public.set_patterns_share(text) from public, anon;
grant execute on function public.set_patterns_share(text) to authenticated;

create or replace function public.friend_shares_patterns(p_friend uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and p_friend is not null
     and p_friend <> auth.uid()
     and is_friend_of(p_friend)
     and not is_blocked_either_way(p_friend)
     and exists (select 1 from profiles p where p.id = p_friend and p.patterns_share = 'friends'
                   and not coalesce(p.is_disabled, false));
$$;

revoke execute on function public.friend_shares_patterns(uuid) from public, anon;
grant execute on function public.friend_shares_patterns(uuid) to authenticated;

create or replace function public.friend_patterns(p_friend uuid, p_from date, p_to date)
returns table (
  day date,
  minutes integer,
  study_minutes integer,
  training_minutes integer,
  other_minutes integer,
  -- 0–5 into the client's BANDS (Early … Late); null below 5 sessions in the range.
  peak_band integer,
  -- 0 = Monday … 6 = Sunday, the strongest weekday inside peak_band.
  peak_weekday integer
)
language plpgsql
security definer
set search_path = public
stable
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_to date;
begin
  if not friend_shares_patterns(p_friend) or not is_philoi_plus(auth.uid()) then
    return;
  end if;

  select coalesce((select nullif(btrim(p.timezone), '') from profiles p where p.id = p_friend
                    and nullif(btrim(p.timezone), '') in (select name from pg_timezone_names)), 'America/Toronto')
    into v_tz;
  -- Up to YESTERDAY in their zone: today is never shared.
  v_to := least(p_to, (now() at time zone v_tz)::date - 1);
  if p_from is null or v_to is null or p_from > v_to or v_to - p_from > 400 then
    return;
  end if;

  return query
    with s as (
      select (ci.created_at - make_interval(secs => ci.duration_seconds)) at time zone v_tz as st,
             ci.duration_seconds / 60.0 as mins,
             case when ci.category in ('study', 'deep_work') then 'study'
                  when ci.category = 'fitness' then 'training'
                  when ci.goal_type in ('study', 'read') then 'study'
                  when ci.goal_type in ('gym', 'run') then 'training'
                  else 'other' end as dom
        from check_ins ci
       where ci.user_id = p_friend
         and ci.removed_at is null
         and ci.duration_seconds > 0
         and coalesce(ci.source, 'manual') <> 'strava'
         -- created_at is the END; a session is placed at its start, up to a day earlier.
         and ci.created_at >= (p_from::timestamp at time zone v_tz)
         and ci.created_at < ((v_to + 2)::timestamp at time zone v_tz)
    ),
    b as (
      select s.st, s.mins, s.dom,
             case when extract(hour from s.st) >= 6 and extract(hour from s.st) < 9 then 0
                  when extract(hour from s.st) >= 9 and extract(hour from s.st) < 12 then 1
                  when extract(hour from s.st) >= 12 and extract(hour from s.st) < 15 then 2
                  when extract(hour from s.st) >= 15 and extract(hour from s.st) < 18 then 3
                  when extract(hour from s.st) >= 18 and extract(hour from s.st) < 22 then 4
                  else 5 end as band,
             extract(isodow from s.st)::int - 1 as wd
        from s
       where s.st::date between p_from and v_to
    ),
    pk as (select b.band from b group by b.band order by sum(b.mins) desc, b.band limit 1),
    pw as (select b.wd from b where b.band = (select pk.band from pk) group by b.wd order by sum(b.mins) desc, b.wd limit 1),
    n as (select count(*) as c from b)
    select b.st::date,
           round(sum(b.mins))::int,
           coalesce(round(sum(b.mins) filter (where b.dom = 'study')), 0)::int,
           coalesce(round(sum(b.mins) filter (where b.dom = 'training')), 0)::int,
           coalesce(round(sum(b.mins) filter (where b.dom = 'other')), 0)::int,
           case when (select n.c from n) >= 5 then (select pk.band from pk) end,
           case when (select n.c from n) >= 5 then (select pw.wd from pw) end
      from b
     group by b.st::date
     order by b.st::date;
end;
$$;

revoke execute on function public.friend_patterns(uuid, date, date) from public, anon;
grant execute on function public.friend_patterns(uuid, date, date) to authenticated;

-- ─────────────────────────────── 3. Restated: equip_cosmetic ───────────────────────────────

CREATE OR REPLACE FUNCTION public.equip_cosmetic(p_key text, p_slot text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
  v_drop_slot text;
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if p_slot is null then raise exception 'This item is showcase-only and cannot be equipped'; end if;

  -- 0316: a term drop is wearable only if you claimed it AND you are Philoi+ now. It is never in
  -- plus_cosmetics, so the 0313 "wear unowned while Plus" branch below cannot reach it.
  select td.slot into v_drop_slot from term_drops td where td.item_id = p_key;
  if found then
    if v_drop_slot <> p_slot then raise exception 'This item does not go in that slot'; end if;
    if not exists (select 1 from cosmetics_owned where user_id = v_user and cosmetic_key = p_key) then
      raise exception 'You do not own this item';
    end if;
    if not public.is_philoi_plus(v_user) then
      raise exception 'Term drops are wearable with Philoi+';
    end if;
  elsif not exists (select 1 from cosmetics_owned where user_id = v_user and cosmetic_key = p_key)
     -- 0313: a Philoi+ item can be worn by a member who doesn't own it, in its own slot only.
     and not (exists (select 1 from plus_cosmetics pc where pc.cosmetic_key = p_key and pc.slot = p_slot)
              and public.is_philoi_plus(v_user)) then
    raise exception 'You do not own this item';
  end if;

  insert into equipped_loadout (user_id, slot, cosmetic_key, equipped_at)
  values (v_user, p_slot, p_key, now())
  on conflict (user_id, slot) do update
    set cosmetic_key = excluded.cosmetic_key, equipped_at = excluded.equipped_at;
end;
$function$;
revoke all on function public.equip_cosmetic(text, text) from public, anon;
grant execute on function public.equip_cosmetic(text, text) to authenticated;

-- ─────────────────────────────── 4. Restated: plus_revert_unowned_equips ───────────────────────────────

create or replace function public.plus_revert_unowned_equips(p_user uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer := 0;
  r record;
begin
  for r in
    select l.slot, l.cosmetic_key
    from equipped_loadout l
    join plus_cosmetics pc on pc.cosmetic_key = l.cosmetic_key
    where l.user_id = p_user
      and not exists (select 1 from cosmetics_owned o where o.user_id = p_user and o.cosmetic_key = l.cosmetic_key)
    union
    -- 0316: a term drop comes off a lapsed member whether or not they own it (owned = kept, not worn).
    select l.slot, l.cosmetic_key
    from equipped_loadout l
    join term_drops td on td.item_id = l.cosmetic_key
    where l.user_id = p_user
  loop
    if r.slot = 'flame' then
      update equipped_loadout set cosmetic_key = 'flame-base-ember', equipped_at = now()
       where user_id = p_user and slot = 'flame';
    elsif r.slot = 'card' then
      update equipped_loadout set cosmetic_key = 'card-base-hearth', equipped_at = now()
       where user_id = p_user and slot = 'card';
    else
      delete from equipped_loadout where user_id = p_user and slot = r.slot;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.plus_revert_unowned_equips(uuid) from public, anon, authenticated;

-- ─────────────────────────────── 5. W27 seed (NOT YET — Noah approves the colourways) ───────────────
--
-- Each key also needs a cosmetic_rarity row (term_drops.item_id references it) and a catalog.ts
-- entry with its art (recolours of existing FLAME / FLARE / CARD art) before it is seeded.
-- Window: 2027-01-01 00:00 to 2027-05-01 00:00 America/Toronto (the W27 term, src/lib/term.ts).
--
-- insert into public.cosmetic_rarity (cosmetic_key, rarity) values
--   ('flame-w27-TODO', 'epic'),
--   ('flare-w27-TODO', 'epic'),
--   ('card-w27-TODO',  'epic')
-- on conflict (cosmetic_key) do nothing;
--
-- insert into public.term_drops (item_id, slot, term_key, starts_at, ends_at) values
--   ('flame-w27-TODO', 'flame', 'W27', timestamp '2027-01-01 00:00' at time zone 'America/Toronto', timestamp '2027-05-01 00:00' at time zone 'America/Toronto'),
--   ('flare-w27-TODO', 'flare', 'W27', timestamp '2027-01-01 00:00' at time zone 'America/Toronto', timestamp '2027-05-01 00:00' at time zone 'America/Toronto'),
--   ('card-w27-TODO',  'card',  'W27', timestamp '2027-01-01 00:00' at time zone 'America/Toronto', timestamp '2027-05-01 00:00' at time zone 'America/Toronto')
-- on conflict (item_id) do nothing;

-- ─────────────────────────────── 6. Assertions ───────────────────────────────

do $assert$
declare
  v_fn text;
  v_md5 text;
begin
  foreach v_fn in array array[
    'public.set_name_accent(text)',
    'public.name_accents(uuid[])',
    'public.claim_term_drop(text)',
    'public.equip_cosmetic(text,text)'
  ] loop
    if has_function_privilege('anon', v_fn, 'execute') then
      raise exception '0316: % is executable by anon', v_fn;
    end if;
    if not has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception '0316: % is not executable by authenticated', v_fn;
    end if;
  end loop;

  if has_function_privilege('anon', 'public.plus_revert_unowned_equips(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.plus_revert_unowned_equips(uuid)', 'execute') then
    raise exception '0316: plus_revert_unowned_equips is client-callable';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.term_drops'::regclass) then
    raise exception '0316: term_drops has RLS off';
  end if;
  if has_table_privilege('anon', 'public.term_drops', 'select')
     or has_table_privilege('authenticated', 'public.term_drops', 'insert')
     or has_table_privilege('authenticated', 'public.term_drops', 'update')
     or has_table_privilege('authenticated', 'public.term_drops', 'delete') then
    raise exception '0316: term_drops is writable by a client or readable by anon';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.check_in_places'::regclass)
     or has_table_privilege('anon', 'public.check_in_places', 'select')
     or has_table_privilege('authenticated', 'public.check_in_places', 'insert')
     or has_table_privilege('authenticated', 'public.check_in_places', 'update')
     or has_table_privilege('authenticated', 'public.check_in_places', 'delete') then
    raise exception '0316: check_in_places is not own-read-only';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'check_in_places'
               and (cmd <> 'SELECT' or qual <> '(user_id = auth.uid())')) then
    raise exception '0316: check_in_places has a policy wider than own rows';
  end if;
  if has_function_privilege('anon', 'public.check_in_stamp_place()', 'execute')
     or has_function_privilege('authenticated', 'public.check_in_stamp_place()', 'execute') then
    raise exception '0316: check_in_stamp_place is client-callable';
  end if;

  if exists (select 1 from term_drops td join plus_cosmetics pc on pc.cosmetic_key = td.item_id) then
    raise exception '0316: a term drop is in plus_cosmetics (wearable unclaimed)';
  end if;

  -- Proof the restates landed (a guard that passed and a body that did not change is a no-op).
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.equip_cosmetic(text,text)'::regprocedure;
  if v_md5 = '5c3cf6a47a8a2bbdf984d20120982c96' or position('term_drops' in
       (select prosrc from pg_proc where oid = 'public.equip_cosmetic(text,text)'::regprocedure)) = 0 then
    raise exception '0316: equip_cosmetic restate did not land';
  end if;
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.plus_revert_unowned_equips(uuid)'::regprocedure;
  if v_md5 = '99cdfad307ef7a5b36b8d7d220c1c46e' or position('term_drops' in
       (select prosrc from pg_proc where oid = 'public.plus_revert_unowned_equips(uuid)'::regprocedure)) = 0 then
    raise exception '0316: plus_revert_unowned_equips restate did not land';
  end if;

  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('equip_cosmetic', 'plus_revert_unowned_equips')) <> 2 then
    raise exception '0316: stray overload of a restated function';
  end if;
  -- 2c · Friends' patterns: default off, the readers authenticated-only, nothing anon.
  if (select column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles' and column_name = 'patterns_share') <> '''off''::text' then
    raise exception '0316: patterns_share must default to off';
  end if;
  if exists (select 1 from profiles where patterns_share <> 'off') then
    raise exception '0316: nobody may be opted in to sharing patterns by a migration';
  end if;
  if has_function_privilege('anon', 'public.friend_patterns(uuid,date,date)', 'execute')
     or has_function_privilege('anon', 'public.friend_shares_patterns(uuid)', 'execute')
     or has_function_privilege('anon', 'public.set_patterns_share(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.friend_patterns(uuid,date,date)', 'execute') then
    raise exception '0316: friends-patterns grants drifted';
  end if;
  if (select prosrc from pg_proc where oid = 'public.friend_patterns(uuid,date,date)'::regprocedure) ~ 'check_in_places' then
    raise exception '0316: friend_patterns must never read places';
  end if;
end
$assert$;
