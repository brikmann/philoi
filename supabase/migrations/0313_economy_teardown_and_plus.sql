-- 0313 · Economy teardown (launch FIX-H) + the Philoi+ server record (FIX-I) + Plus cosmetics (FIX-J).
--
-- Builds on 0310 (the 'gacha_retired' kill switch, the shop_spend / cosmetic-delete guards and the
-- frozen snapshots). 0310 MUST be applied first; the pre-checks below refuse otherwise.
--
-- THE DECISION (Philoi+ is the only monetization): ranks, divisions, seasons, the Flame Pass, loot
-- boxes, the Forge and embers-as-currency are retired. Progression is lifetime XP only. Cosmetics
-- are earned flair or Philoi+, never random.
--
-- NOTHING CHANGES WHEN THIS FILE IS APPLIED. Every new rule reads economy_gacha_retired(), which
-- 0310 ships OFF. The teardown happens in ONE operator call, after a build with ECONOMY_V2 ships:
--
--     select public.economy_v2_set_retired(true);      -- as postgres; returns a jsonb summary
--
-- and is reversible (except the conversion, which is recorded row by row):
--
--     select public.economy_v2_set_retired(false);
--
-- WHAT "RETIRED" DOES (all server-side, so every installed binary obeys it too)
--   • Minting stops at the single choke point: economy_move_embers credits nothing while retired,
--     except 'iap' (an old binary's pack purchase must never take money and grant nothing; pull the
--     packs from the RevenueCat offering) and 'admin' (operator corrections). Lock-in, goal,
--     challenge, season, salvage, stipend and box embers all go through here, and their callers
--     carry on unharmed: the call returns the unchanged balance instead of raising.
--   • Rank crates stop (economy_grant_rank_crates returns 0 — no box, embers, rank-set flame or
--     'ranked_up' push). The ladder itself is a display; the client hides it under ECONOMY_V2.
--   • Loot boxes: a box minted by any remaining path is born OPENED (the row still exists so every
--     caller's `returning id` stays valid, but there is nothing to reveal). Opening a box is
--     refused. Spending is already refused by 0310 (shop_spend); Forge + salvage by 0310's guard.
--   • Flame Pass claims (level, tier, prestige) are refused at the claim tables.
--   • Seasons: the two season crons are unscheduled and parked in economy_v2_parked_crons; turning
--     retirement off reschedules them verbatim.
--
-- EMBER BALANCES — CONVERTED, NOT DELETED (the documented choice)
--   On the first retire, each account's ember balance PLUS the list price (box_price) of every box
--   it still holds unopened becomes a budget. The budget buys, at the old direct_buy_price for each
--   item's rarity, the Philoi+ cosmetics (plus_cosmetics) that account does not own yet, cheapest
--   rarity first, then by key — deterministic, no randomness. Those items become OWNED for good
--   (source 'paid', provenance 'Converted from embers'), so they stay usable without Philoi+.
--   Then the wallet is set to 0 with an 'admin' ledger row for the full amount, unopened boxes are
--   marked opened, and economy_v2_legacy records the before/after per account (balance, boxes,
--   budget, items granted, budget left over). 0310's snapshot tables hold the raw pre-state.
--   Accounts with any 'iap' history (real money) additionally get a complimentary Philoi+ grant of
--   p_comp_months (default 6) in plus_memberships, source 'comp'.
--   Owned cosmetics are never touched; equipped items stay equipped.
--
-- PHILOI+ SERVER RECORD
--   plus_memberships (user, source 'store'|'comp') — written ONLY by plus_set_membership, which the
--   revenuecat-webhook calls for the philoi_plus products and which this file's conversion calls
--   for comps. is_philoi_plus(uuid) / my_philoi_plus() read it.
--   plus_cosmetics — the 28 flame / flare / card items that used to come from boxes or meme drops
--   (the forge-pass-S1 set stays exclusive to its owners: "never re-issued"). equip_cosmetic now
--   accepts one of these for a member who doesn't own it. When membership lapses, any equipped
--   Plus item the user doesn't OWN reverts to the starter loadout (flare simply comes off).
--
-- RESTATED FUNCTIONS: economy_move_embers, equip_cosmetic, economy_grant_rank_crates. Each is
-- spliced from its LIVE body (dumped 2026-11-27) with only the 0313-marked lines added, and the
-- pre-check refuses to run if the live body has changed since (md5 of prosrc), so this file cannot
-- silently revert a sibling branch. Signatures, return types and ACLs are unchanged.

-- ─────────────────────────────── pre-checks ───────────────────────────────

do $pre$
declare
  v_md5 text;
begin
  if to_regprocedure('public.economy_gacha_retired()') is null then
    raise exception '0313: apply 0310_economy_v2_retire_gacha first';
  end if;
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.economy_move_embers(uuid,integer,ember_reason,uuid)'::regprocedure;
  if v_md5 <> '306b34f19143c44cda6e430e73b9bf41' then
    raise exception '0313: economy_move_embers changed since 2026-11-27 (md5 %); re-splice from live', v_md5;
  end if;
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.equip_cosmetic(text,text)'::regprocedure;
  if v_md5 <> '5e86f20b6b11138dbc0ba3538ef09b0a' then
    raise exception '0313: equip_cosmetic changed since 2026-11-27 (md5 %); re-splice from live', v_md5;
  end if;
  select md5(prosrc) into v_md5 from pg_proc where oid = 'public.economy_grant_rank_crates(uuid,integer)'::regprocedure;
  if v_md5 <> '237859424c42a1789f8fef53c44727cb' then
    raise exception '0313: economy_grant_rank_crates changed since 2026-11-27 (md5 %); re-splice from live', v_md5;
  end if;
end
$pre$;

-- ─────────────────────────────── 1. Philoi+ record ───────────────────────────────

create table if not exists public.plus_memberships (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  source      text not null check (source in ('store', 'comp')),
  active      boolean not null default true,
  product_id  text,
  expires_at  timestamptz,
  updated_at  timestamptz not null default now(),
  primary key (user_id, source)
);
alter table public.plus_memberships enable row level security;
revoke all on public.plus_memberships from public, anon, authenticated;
-- Members can read their own rows (the client also asks RevenueCat; this is the server's view).
drop policy if exists plus_memberships_read_own on public.plus_memberships;
create policy plus_memberships_read_own on public.plus_memberships
  for select to authenticated using (user_id = auth.uid());
grant select on public.plus_memberships to authenticated;

create table if not exists public.plus_cosmetics (
  cosmetic_key text primary key,
  slot         text not null check (slot in ('flame', 'flare', 'card'))
);
alter table public.plus_cosmetics enable row level security;
revoke all on public.plus_cosmetics from public, anon, authenticated;
drop policy if exists plus_cosmetics_read on public.plus_cosmetics;
create policy plus_cosmetics_read on public.plus_cosmetics for select to authenticated using (true);
grant select on public.plus_cosmetics to authenticated;

insert into public.plus_cosmetics (cosmetic_key, slot) values
  ('flame-molten-copper', 'flame'),
  ('flame-lime-volt', 'flame'),
  ('flame-electric-cyan', 'flame'),
  ('flame-toxic-green', 'flame'),
  ('flame-solar-flare', 'flame'),
  ('flame-cosmic-purple', 'flame'),
  ('flame-neutron-starfire', 'flame'),
  ('flame-stormforge', 'flame'),
  ('flare-zeus-wrath', 'flare'),
  ('flare-void-purple-aura', 'flare'),
  ('flare-void-plasma', 'flare'),
  ('flare-white-incandescence', 'flare'),
  ('flare-asgardian-valor', 'flare'),
  ('flare-acid-rain', 'flare'),
  ('flare-inferno', 'flare'),
  ('flare-solar', 'flare'),
  ('card-forged-bronze', 'card'),
  ('card-brushed-steel', 'card'),
  ('card-carbon-fiber', 'card'),
  ('card-obsidian-mesh', 'card'),
  ('card-cracked-magma', 'card'),
  ('card-plasma-grid', 'card'),
  ('card-marble-of-olympus', 'card'),
  ('card-golden-anvil', 'card'),
  ('flame-meme-locked-in', 'flame'),
  ('flame-meme-main-character', 'flame'),
  ('flare-meme-aura-1000', 'flare'),
  ('card-meme-demon-time', 'card')
on conflict (cosmetic_key) do update set slot = excluded.slot;

create or replace function public.is_philoi_plus(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from plus_memberships m
    where m.user_id = p_user and m.active and (m.expires_at is null or m.expires_at > now())
  );
$$;
revoke all on function public.is_philoi_plus(uuid) from public, anon, authenticated;

create or replace function public.my_philoi_plus()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_philoi_plus(auth.uid());
$$;
revoke all on function public.my_philoi_plus() from public, anon;
grant execute on function public.my_philoi_plus() to authenticated;

-- Writes a membership row and, if the user is no longer a member afterwards, takes off every
-- equipped Plus item they don't OWN (converted / earned copies stay on).
create or replace function public.plus_set_membership(
  p_user uuid,
  p_source text,
  p_active boolean,
  p_product_id text default null,
  p_expires_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member boolean;
begin
  if p_user is null or not exists (select 1 from profiles where id = p_user) then
    return false;
  end if;

  insert into plus_memberships (user_id, source, active, product_id, expires_at, updated_at)
  values (p_user, p_source, p_active, p_product_id, p_expires_at, now())
  on conflict (user_id, source) do update
    set active = excluded.active,
        product_id = coalesce(excluded.product_id, plus_memberships.product_id),
        expires_at = excluded.expires_at,
        updated_at = now();

  v_member := public.is_philoi_plus(p_user);
  if not v_member then
    perform public.plus_revert_unowned_equips(p_user);
  end if;
  return v_member;
end;
$$;
revoke all on function public.plus_set_membership(uuid, text, boolean, text, timestamptz) from public, anon, authenticated;
grant execute on function public.plus_set_membership(uuid, text, boolean, text, timestamptz) to service_role;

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

-- A comp that has passed its expiry is just an inactive row; nothing needs to sweep it for gating,
-- but its equips should come off. Cheap daily pass over the (tiny) comp set.
create or replace function public.plus_expire_lapsed()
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
    select distinct m.user_id from plus_memberships m
    where m.expires_at is not null and m.expires_at <= now() and m.active
  loop
    update plus_memberships set active = false, updated_at = now()
     where user_id = r.user_id and expires_at is not null and expires_at <= now();
    if not public.is_philoi_plus(r.user_id) then
      v_n := v_n + public.plus_revert_unowned_equips(r.user_id);
    end if;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.plus_expire_lapsed() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from cron.job where jobname = 'philoi-plus-expire') then
    perform cron.unschedule('philoi-plus-expire');
  end if;
  perform cron.schedule('philoi-plus-expire', '20 4 * * *', 'select public.plus_expire_lapsed();');
end
$cron$;

-- ─────────────────────────────── 2. restated functions ───────────────────────────────

CREATE OR REPLACE FUNCTION public.economy_move_embers(p_user uuid, p_delta integer, p_reason ember_reason, p_ref uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_balance int;
begin
  -- 0313: a retired economy mints nothing. 'iap' (money already taken) and 'admin' still land.
  if p_delta > 0 and p_reason not in ('iap', 'admin') and public.economy_gacha_retired() then
    return coalesce((select balance from ember_wallet where user_id = p_user), 0);
  end if;

  insert into ember_wallet (user_id, balance) values (p_user, 0)
    on conflict (user_id) do nothing;

  update ember_wallet
     set balance = balance + p_delta, updated_at = now()
   where user_id = p_user
  returning balance into v_balance;

  -- The check constraint would already have aborted an overdraw, but naming it turns a raw
  -- constraint violation into something the client can actually show the user.
  if v_balance is null then
    raise exception 'No wallet for user %', p_user;
  end if;

  insert into ember_ledger (user_id, delta, reason, ref_id) values (p_user, p_delta, p_reason, p_ref);
  return v_balance;
end;
$function$;

CREATE OR REPLACE FUNCTION public.equip_cosmetic(p_key text, p_slot text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not signed in'; end if;
  if p_slot is null then raise exception 'This item is showcase-only and cannot be equipped'; end if;
  if not exists (select 1 from cosmetics_owned where user_id = v_user and cosmetic_key = p_key)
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

CREATE OR REPLACE FUNCTION public.economy_grant_rank_crates(p_user uuid, p_index integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_live boolean := season_phase() = 'live';
  v_season text := season_config() ->> 'id';
  v_label text;
  v_legacy text;
  v_kind text;
  v_pass int;
  v_box uuid;
  v_n int := 0;
begin
  if p_user is null or coalesce(p_index, 0) < 1 then return 0; end if;
  -- 0313: ranks are retired; no crate, embers, rank-set flame or ranked_up push.
  if public.economy_gacha_retired() then return 0; end if;

  for r in
    select c.rank_index, c.embers, c.pass_xp, c.box_key, c.exclusive_item_key, t.tier, t.division
    from rank_rung_crates c
    join rank_thresholds t on t.rank_index = c.rank_index
    where c.rank_index <= p_index
      and not exists (select 1 from rank_crate_grants g
                      where g.user_id = p_user and g.rank_index = c.rank_index)
    order by c.rank_index
  loop
    -- Claim the rung. Only the insert that lands pays — a concurrent check-in that loses the race
    -- skips it.
    insert into rank_crate_grants (user_id, rank_index) values (p_user, r.rank_index)
    on conflict (user_id, rank_index) do nothing;
    if not found then continue; end if;

    v_label := rank_display_label(r.rank_index);

    if r.embers > 0 then
      perform economy_move_embers(p_user, r.embers, 'season_reward'::ember_reason, null);
    end if;

    -- Season-gated inside economy_credit_pass_xp_for; record what actually landed.
    v_pass := case when v_live then r.pass_xp else 0 end;
    if v_pass > 0 then
      perform economy_credit_pass_xp_for(p_user, 'rank_reward:' || r.rank_index, v_pass, v_season);
    end if;

    insert into loot_boxes (user_id, box_key, obtained_via, provenance)
    values (p_user, r.box_key, 'season'::box_obtained_via, v_label || ' Box')
    returning id into v_box;

    if r.exclusive_item_key is not null then
      perform economy_grant_cosmetic(
        p_user, r.exclusive_item_key, 'flame',
        coalesce((select cr.rarity from cosmetic_rarity cr where cr.cosmetic_key = r.exclusive_item_key), 'rare'),
        'earned'::item_source, 'Rank set · ' || v_label
      );
    end if;

    update rank_crate_grants
    set embers = r.embers, pass_xp = v_pass, box_key = r.box_key, box_id = v_box,
        exclusive_item_key = r.exclusive_item_key
    where user_id = p_user and rank_index = r.rank_index;

    v_kind := case when r.tier = 'primordial' then 'primordial'
                   when r.exclusive_item_key is not null then 'tier'
                   else 'division' end;
    -- 0121's format, which notifications.tsx parses as the STORED division ("Gold III" = stored 3).
    -- Kept byte-compatible so the bell badge on installed builds still draws the right rung.
    v_legacy := initcap(r.tier) || case when r.tier = 'primordial' then ''
                  else ' ' || (array['', 'I', 'II', 'III'])[r.division + 1] end;

    -- actor null: notify_event drops a recipient equal to the actor (0120).
    perform notify_event(
      array[p_user], 'ranked_up',
      '⚔️ You reached ' || v_label,
      case v_kind
        when 'primordial' then 'You reached Primordial. The ' || v_label || ' Box, +' || r.embers
                               || ' embers and The First Fire are yours.'
        when 'tier'       then 'A new tier. The ' || v_label || ' Box, +' || r.embers
                               || ' embers and a flame you earned.'
        else                   'A new division. The ' || v_label || ' Box and +' || r.embers || ' embers.'
      end,
      null, null,
      '/inventory', '{}'::jsonb,
      null, 'hexagon',
      jsonb_build_object('embers', r.embers, 'box', r.box_key, 'box_id', v_box,
                         'pass_xp', v_pass, 'exclusive', r.exclusive_item_key,
                         'rank', v_legacy, 'label', v_label, 'kind', v_kind,
                         'to_rank_index', r.rank_index)
    );

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

-- ─────────────────────────────── 3. box + pass guards ───────────────────────────────
-- `philoi.economy_v2_converting = 'on'` is set only by economy_v2_set_retired's own transaction.

create or replace function public.economy_v2_guard_loot_box_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.economy_gacha_retired() and not new.opened then
    new.opened := true;
    new.opened_at := now();
    new.provenance := coalesce(new.provenance, 'Box') || ' · retired';
  end if;
  return new;
end;
$$;

create or replace function public.economy_v2_guard_loot_box_open()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.economy_gacha_retired()
     and not old.opened and new.opened
     and coalesce(current_setting('philoi.economy_v2_converting', true), '') <> 'on' then
    raise exception 'Boxes are retired. Anything you held was converted into cosmetics you own.'
      using errcode = 'P0001', hint = 'gacha_retired';
  end if;
  return new;
end;
$$;

create or replace function public.economy_v2_guard_pass_claim()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.economy_gacha_retired() then
    raise exception 'The Flame Pass is retired. XP still counts toward your standing.'
      using errcode = 'P0001', hint = 'gacha_retired';
  end if;
  return new;
end;
$$;

revoke all on function public.economy_v2_guard_loot_box_insert() from public, anon, authenticated;
revoke all on function public.economy_v2_guard_loot_box_open() from public, anon, authenticated;
revoke all on function public.economy_v2_guard_pass_claim() from public, anon, authenticated;

drop trigger if exists economy_v2_guard_loot_box_insert on loot_boxes;
create trigger economy_v2_guard_loot_box_insert
  before insert on loot_boxes
  for each row execute function public.economy_v2_guard_loot_box_insert();

drop trigger if exists economy_v2_guard_loot_box_open on loot_boxes;
create trigger economy_v2_guard_loot_box_open
  before update of opened on loot_boxes
  for each row execute function public.economy_v2_guard_loot_box_open();

drop trigger if exists economy_v2_guard_pass_claim on pass_claims;
create trigger economy_v2_guard_pass_claim
  before insert on pass_claims
  for each row execute function public.economy_v2_guard_pass_claim();

drop trigger if exists economy_v2_guard_pass_prestige_claim on pass_prestige_claims;
create trigger economy_v2_guard_pass_prestige_claim
  before insert on pass_prestige_claims
  for each row execute function public.economy_v2_guard_pass_claim();

-- ─────────────────────────────── 4. legacy record + parked crons ───────────────────────────────

create table if not exists public.economy_v2_legacy (
  user_id          uuid primary key references public.profiles(id) on delete cascade,
  embers_before    integer not null,
  boxes_before     integer not null,
  box_value        integer not null,
  budget           integer not null,
  items_granted    text[] not null default '{}',
  budget_spent     integer not null default 0,
  budget_left      integer not null default 0,
  iap_embers       integer not null default 0,
  comp_plus_until  timestamptz,
  converted_at     timestamptz not null default now()
);
alter table public.economy_v2_legacy enable row level security;
revoke all on public.economy_v2_legacy from public, anon, authenticated;
-- Each account can read its own conversion (the Locker shows "your embers became these").
drop policy if exists economy_v2_legacy_read_own on public.economy_v2_legacy;
create policy economy_v2_legacy_read_own on public.economy_v2_legacy
  for select to authenticated using (user_id = auth.uid());
grant select on public.economy_v2_legacy to authenticated;

create table if not exists public.economy_v2_parked_crons (
  jobname   text primary key,
  schedule  text not null,
  command   text not null,
  parked_at timestamptz not null default now()
);
alter table public.economy_v2_parked_crons enable row level security;
revoke all on public.economy_v2_parked_crons from public, anon, authenticated;

-- ─────────────────────────────── 5. the conversion ───────────────────────────────

create or replace function public.economy_v2_convert_legacy(p_comp_months integer default 6)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prices jsonb := (select value from economy_config where key = 'direct_buy_price');
  v_box_prices jsonb := (select value from economy_config where key = 'box_price');
  u record;
  it record;
  v_embers integer;
  v_boxes integer;
  v_box_value integer;
  v_budget integer;
  v_spent integer;
  v_items text[];
  v_price integer;
  v_iap integer;
  v_comp timestamptz;
  v_users integer := 0;
  v_granted integer := 0;
  v_comped integer := 0;
begin
  perform set_config('philoi.economy_v2_converting', 'on', true);

  for u in
    select p.id as user_id
    from profiles p
    where not exists (select 1 from economy_v2_legacy l where l.user_id = p.id)
      and (exists (select 1 from ember_wallet w where w.user_id = p.id and w.balance > 0)
           or exists (select 1 from loot_boxes b where b.user_id = p.id and not b.opened)
           or exists (select 1 from ember_ledger e where e.user_id = p.id and e.reason = 'iap'))
    order by p.id
  loop
    select coalesce((select balance from ember_wallet where user_id = u.user_id), 0) into v_embers;
    select count(*), coalesce(sum(coalesce((v_box_prices ->> b.box_key)::int, 0)), 0)
      into v_boxes, v_box_value
      from loot_boxes b where b.user_id = u.user_id and not b.opened;
    select coalesce(sum(delta), 0) into v_iap from ember_ledger where user_id = u.user_id and reason = 'iap';

    v_budget := v_embers + v_box_value;
    v_spent := 0;
    v_items := '{}';

    for it in
      select pc.cosmetic_key, pc.slot, cr.rarity
      from plus_cosmetics pc
      join cosmetic_rarity cr on cr.cosmetic_key = pc.cosmetic_key
      where not exists (select 1 from cosmetics_owned o where o.user_id = u.user_id and o.cosmetic_key = pc.cosmetic_key)
      order by coalesce((v_prices ->> cr.rarity)::int, 2147483647), pc.cosmetic_key
    loop
      v_price := (v_prices ->> it.rarity)::int;
      exit when v_price is null or v_budget - v_spent < v_price;
      insert into cosmetics_owned (user_id, cosmetic_key, slot, source, provenance)
      values (u.user_id, it.cosmetic_key, null, 'paid'::item_source, 'Converted from embers')
      on conflict (user_id, cosmetic_key) do nothing;
      if found then
        v_spent := v_spent + v_price;
        v_items := v_items || it.cosmetic_key;
      end if;
    end loop;

    -- The balance is consumed by the conversion: one 'admin' row for the full amount, so the
    -- ledger still sums to the wallet.
    if v_embers > 0 then
      update ember_wallet set balance = 0, updated_at = now() where user_id = u.user_id;
      insert into ember_ledger (user_id, delta, reason, ref_id) values (u.user_id, -v_embers, 'admin', null);
    end if;

    update loot_boxes set opened = true, opened_at = now(),
           provenance = coalesce(provenance, 'Box') || ' · converted'
     where user_id = u.user_id and not opened;

    v_comp := null;
    if v_iap > 0 and coalesce(p_comp_months, 0) > 0 then
      v_comp := now() + make_interval(months => p_comp_months);
      perform public.plus_set_membership(u.user_id, 'comp', true, 'comp:embers_buyer', v_comp);
      v_comped := v_comped + 1;
    end if;

    insert into economy_v2_legacy (user_id, embers_before, boxes_before, box_value, budget,
                                   items_granted, budget_spent, budget_left, iap_embers, comp_plus_until)
    values (u.user_id, v_embers, v_boxes, v_box_value, v_budget,
            v_items, v_spent, v_budget - v_spent, v_iap, v_comp);

    v_users := v_users + 1;
    v_granted := v_granted + coalesce(array_length(v_items, 1), 0);
  end loop;

  perform set_config('philoi.economy_v2_converting', 'off', true);
  return jsonb_build_object('accounts', v_users, 'items_granted', v_granted, 'comped', v_comped);
end;
$$;
revoke all on function public.economy_v2_convert_legacy(integer) from public, anon, authenticated;

-- ─────────────────────────────── 6. the operator switch ───────────────────────────────

create or replace function public.economy_v2_set_retired(p_on boolean, p_comp_months integer default 6)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_parked integer := 0;
  v_restored integer := 0;
  v_conv jsonb := '{}'::jsonb;
begin
  if p_on then
    update economy_config set value = 'true'::jsonb, updated_at = now() where key = 'gacha_retired';

    for r in select jobname, schedule, command from cron.job
             where jobname in ('philoi-season-close', 'philoi-season-placement-close')
    loop
      insert into economy_v2_parked_crons (jobname, schedule, command)
      values (r.jobname, r.schedule, r.command)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command, parked_at = now();
      perform cron.unschedule(r.jobname);
      v_parked := v_parked + 1;
    end loop;

    v_conv := public.economy_v2_convert_legacy(p_comp_months);
  else
    update economy_config set value = 'false'::jsonb, updated_at = now() where key = 'gacha_retired';

    for r in select jobname, schedule, command from economy_v2_parked_crons loop
      if not exists (select 1 from cron.job j where j.jobname = r.jobname) then
        perform cron.schedule(r.jobname, r.schedule, r.command);
      end if;
      delete from economy_v2_parked_crons where jobname = r.jobname;
      v_restored := v_restored + 1;
    end loop;
  end if;

  return jsonb_build_object('retired', public.economy_gacha_retired(),
                            'crons_parked', v_parked, 'crons_restored', v_restored,
                            'conversion', v_conv);
end;
$$;
revoke all on function public.economy_v2_set_retired(boolean, integer) from public, anon, authenticated;

-- ─────────────────────────────── assertions ───────────────────────────────

do $assert$
declare
  v_n integer;
begin
  if public.economy_gacha_retired() then
    raise exception '0313: must apply with the kill switch OFF (it is ON)';
  end if;
  select count(*) into v_n from plus_cosmetics;
  if v_n <> 28 then
    raise exception '0313: expected 28 plus_cosmetics, got %', v_n;
  end if;
  if exists (select 1 from plus_cosmetics pc where not exists (select 1 from cosmetic_rarity r where r.cosmetic_key = pc.cosmetic_key)) then
    raise exception '0313: a plus cosmetic has no rarity (conversion could not price it)';
  end if;
  -- One signature each, no stray overloads from the restates.
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('economy_move_embers', 'equip_cosmetic', 'economy_grant_rank_crates');
  if v_n <> 3 then
    raise exception '0313: expected 3 restated functions, found % signatures', v_n;
  end if;
  if has_function_privilege('anon', 'public.economy_v2_set_retired(boolean,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.economy_v2_set_retired(boolean,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.plus_set_membership(uuid,text,boolean,text,timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.plus_set_membership(uuid,text,boolean,text,timestamptz)', 'execute') then
    raise exception '0313: operator / webhook functions are client-callable';
  end if;
  if not has_function_privilege('authenticated', 'public.equip_cosmetic(text,text)', 'execute') then
    raise exception '0313: equip_cosmetic lost its authenticated grant';
  end if;
end
$assert$;
