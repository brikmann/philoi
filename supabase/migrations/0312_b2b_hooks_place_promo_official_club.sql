-- 0312 · Campus Pulse (B2B) data-model hooks ONLY (agent file 21, direction §3 / §10).
--
-- Phase 2 is gated on density, so nothing here is consumer-facing: no RPC, no RLS policy, no grant
-- to anon/authenticated. These are the two hooks the direction asks to exist now:
--
--   • place.promo        — a place can carry a promo (local-business affiliate promos on the Map).
--                          A separate table rather than a column, because a place will hold several
--                          promos over time, each with its own window and status.
--   • group.official_club — a group can be an official club with ops tools (SU club-ops).
--                          Only an operator can set it: a group OWNER can already update their own
--                          groups row, so without the guard below any owner could self-certify.
--
-- When Phase 2 is built, every aggregate it shows must carry k-anonymity thresholds (as 0311 does).
--
-- Depends on 0308 (campus_places, owned by the presence/map session). If campus_places does not
-- exist when this runs, place_promos is created without its foreign key and a NOTICE says so;
-- add it afterwards with:
--   alter table place_promos add constraint place_promos_place_id_fkey
--     foreign key (place_id) references campus_places(id) on delete cascade;

-- ─────────────────────────────── place.promo ───────────────────────────────

create table if not exists place_promos (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null,
  business_name text not null check (char_length(business_name) between 1 and 120),
  title text not null check (char_length(title) between 1 and 80),
  body text check (body is null or char_length(body) <= 500),
  affiliate_url text check (affiliate_url is null or affiliate_url ~ '^https://'),
  status text not null default 'draft' check (status in ('draft', 'live', 'paused', 'ended')),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

create index if not exists place_promos_place_idx on place_promos (place_id, status);

do $fk$
begin
  if to_regclass('public.campus_places') is not null then
    if not exists (select 1 from pg_constraint where conname = 'place_promos_place_id_fkey') then
      alter table place_promos
        add constraint place_promos_place_id_fkey foreign key (place_id) references campus_places(id) on delete cascade;
    end if;
  else
    raise notice '0312: campus_places does not exist yet; place_promos has no FK. See the header.';
  end if;
end
$fk$;

alter table place_promos enable row level security;
revoke all on place_promos from anon, authenticated;

-- ─────────────────────────────── group.official_club ───────────────────────────────

alter table groups add column if not exists official_club boolean not null default false;
alter table groups add column if not exists official_club_org text;
alter table groups add column if not exists official_club_verified_at timestamptz;

create or replace function public.groups_guard_official_club()
returns trigger
language plpgsql
as $$
begin
  -- current_user is the API role for a client write; a security-definer function or the service
  -- role runs as something else, which is the only path allowed to certify a club.
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' and (new.official_club or new.official_club_org is not null or new.official_club_verified_at is not null) then
      raise exception 'Only Philoi can mark a group as an official club.' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and (
         new.official_club is distinct from old.official_club
      or new.official_club_org is distinct from old.official_club_org
      or new.official_club_verified_at is distinct from old.official_club_verified_at) then
      raise exception 'Only Philoi can mark a group as an official club.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.groups_guard_official_club() from public, anon, authenticated;

drop trigger if exists groups_guard_official_club on groups;
create trigger groups_guard_official_club
  before insert or update on groups
  for each row execute function public.groups_guard_official_club();

do $assert$
begin
  if exists (select 1 from groups where official_club) then
    raise exception '0312: no group may start out official';
  end if;
  if has_table_privilege('authenticated', 'public.place_promos', 'select') then
    raise exception '0312: place_promos must not be readable by clients yet';
  end if;
end
$assert$;
