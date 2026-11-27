-- 0310 · Economy v2: retire the gacha (PHILOI_v2_DIRECTION.md §10, agent file 18).
--
-- WHAT THIS DOES
--   1. A server kill switch, economy_config 'gacha_retired' — shipped OFF. Flipping it is one UPDATE
--      and needs no release:
--        update economy_config set value = 'true', updated_at = now() where key = 'gacha_retired';
--   2. With the switch ON, two guards refuse the retired actions at the TABLE, not inside the RPCs:
--        • ember_ledger INSERT with reason 'shop_spend'  → buy_loot_box, buy_cosmetic, buy_meme_drop
--        • cosmetics_owned DELETE                          → forge_combine, salvage_cosmetic
--      Guarding the write tables instead of restating the RPC bodies is deliberate: restating a
--      function from an older base is how sibling branches have silently reverted each other
--      (parallel_agents_clobber_replaced_functions). No function body changes here.
--   3. A frozen snapshot of every holding at migration time — cosmetics, wallets, unopened boxes,
--      pass state — as recovery insurance for "PRESERVE users' already-owned cosmetics".
--
-- WHAT THIS DELIBERATELY DOES NOT DO
--   • It deletes nothing and moves no balance. Owned cosmetics, ember balances, unopened boxes and
--     owned Flame Pass premium all stay exactly as they are.
--   • 'iap' credits are NOT blocked. An old binary can still complete an ember-pack purchase until
--     the packs are pulled from the RevenueCat offering; refusing the webhook's credit would take
--     someone's money and grant nothing.
--   • Opening a box is NOT blocked. Every box someone already holds stays openable (earned crates
--     from rank-ups / challenges / goals still route through open_loot_box). Converting those
--     earned grants to deterministic flair is a follow-up that restates the reward RPCs.
--   • 'salvage' credits are NOT blocked: economy_grant_cosmetic auto-salvages a DUPE through the
--     same reason, so blocking it would break earned grants. salvage_cosmetic is stopped by the
--     cosmetics_owned delete guard instead.
--   • XP: nothing spends it today (no function decrements universal_score / pass_xp; rank is a
--     lifetime climb since 0230), so there is nothing to change to make XP lifetime-only.
--
-- Account deletion still works: the delete guard lets a row go when its profile no longer exists,
-- which is exactly the state an ON DELETE CASCADE from profiles is in when it reaches this table.
-- An operator who genuinely needs to delete a row sets `philoi.allow_cosmetic_delete = 'on'` in
-- the transaction.

-- ─────────────────────────────── 1. the kill switch ───────────────────────────────

insert into economy_config (key, value)
values ('gacha_retired', 'false'::jsonb)
on conflict (key) do nothing;

create or replace function public.economy_gacha_retired()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select value = 'true'::jsonb from economy_config where key = 'gacha_retired'), false);
$$;

revoke all on function public.economy_gacha_retired() from public, anon;
grant execute on function public.economy_gacha_retired() to authenticated;

-- ─────────────────────────────── 2. the guards ───────────────────────────────

create or replace function public.economy_v2_guard_shop_spend()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.reason = 'shop_spend' and public.economy_gacha_retired() then
    raise exception 'The shop is retired. Cosmetics are earned now, not bought with embers.'
      using errcode = 'P0001', hint = 'gacha_retired';
  end if;
  return new;
end;
$$;

create or replace function public.economy_v2_guard_cosmetic_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.economy_gacha_retired() then
    return old;
  end if;
  if coalesce(current_setting('philoi.allow_cosmetic_delete', true), '') = 'on' then
    return old;
  end if;
  -- An account deletion cascading from profiles: the parent row is already gone.
  if not exists (select 1 from profiles p where p.id = old.user_id) then
    return old;
  end if;
  raise exception 'Owned cosmetics are kept for good. The Forge and salvage are retired.'
    using errcode = 'P0001', hint = 'gacha_retired';
end;
$$;

revoke all on function public.economy_v2_guard_shop_spend() from public, anon, authenticated;
revoke all on function public.economy_v2_guard_cosmetic_delete() from public, anon, authenticated;

drop trigger if exists economy_v2_guard_shop_spend on ember_ledger;
create trigger economy_v2_guard_shop_spend
  before insert on ember_ledger
  for each row execute function public.economy_v2_guard_shop_spend();

drop trigger if exists economy_v2_guard_cosmetic_delete on cosmetics_owned;
create trigger economy_v2_guard_cosmetic_delete
  before delete on cosmetics_owned
  for each row execute function public.economy_v2_guard_cosmetic_delete();

-- ─────────────────────────────── 3. the snapshot ───────────────────────────────
-- Frozen copies, never read by the app. RLS on with no policy + no grants = invisible to PostgREST.

create table if not exists economy_v2_snapshot_cosmetics as
  select now() as snapshot_at, c.* from cosmetics_owned c;
create table if not exists economy_v2_snapshot_wallets as
  select now() as snapshot_at, w.* from ember_wallet w;
create table if not exists economy_v2_snapshot_boxes as
  select now() as snapshot_at, b.* from loot_boxes b where not b.opened;
create table if not exists economy_v2_snapshot_pass as
  select now() as snapshot_at, s.* from forge_pass_state s;

alter table economy_v2_snapshot_cosmetics enable row level security;
alter table economy_v2_snapshot_wallets enable row level security;
alter table economy_v2_snapshot_boxes enable row level security;
alter table economy_v2_snapshot_pass enable row level security;
revoke all on economy_v2_snapshot_cosmetics, economy_v2_snapshot_wallets,
              economy_v2_snapshot_boxes, economy_v2_snapshot_pass from public, anon, authenticated;

-- ─────────────────────────────── assertions ───────────────────────────────

do $assert$
begin
  if public.economy_gacha_retired() then
    raise exception '0310: the kill switch must ship OFF';
  end if;
  if (select count(*) from economy_v2_snapshot_cosmetics) <> (select count(*) from cosmetics_owned) then
    raise exception '0310: cosmetics snapshot does not match cosmetics_owned';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'economy_v2_guard_shop_spend')
     or not exists (select 1 from pg_trigger where tgname = 'economy_v2_guard_cosmetic_delete') then
    raise exception '0310: guards missing';
  end if;
end
$assert$;
