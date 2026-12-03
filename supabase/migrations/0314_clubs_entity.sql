-- 0314 · S2 Clubs (real student organizations) — the entity, the SU roster, admins, exec invites
--        and the onboarding RPCs. EVENTS_AND_CLUBS.md §2–§3 (S2 agent prompt 01).
--
-- NAMING: "Clubs" now means real orgs (Noah, 2026-12-02). The interest-group surface that used to be
-- called "Clubs" (forests: discover/clubs.tsx, profile-clubs.tsx) is renamed "Circles" in the UI only;
-- its tables (groups/forests) are untouched. This migration does not touch the 0312 hook
-- groups.official_club, which stays an operator-only flag on an interest group.
--
-- ACCOUNT MODEL (deliberate deviation from §2's "separate account", flagged in the build notes):
-- a club is its own entity (this table, with its own status, reach and admins), but it is OPERATED by
-- verified students acting in an in-app "club mode" from their own accounts. A separate club login
-- cannot work while a university email may be verified on only one account (0136 `email_taken`):
-- every exec already has their @mylaurier.ca on their student account, so Gate 1 would refuse them.
--
-- Campus key everywhere = my_verified_campus() (0308) = lower(btrim(profiles.university)).
--
-- What this does NOT do (later prompts): Gate 2 token + email (02 — `club_verify_tokens`), events /
-- broadcast (03 — `club_events`), feed surfaces (04). Status 'verified' can only be set by a
-- security-definer path (02's edge function) or an operator; no RPC here grants it.
--
-- 🔌 SU SEAM: Gate 1 (any verified student can start a club) is the temporary "vouched for by a
-- student exec" step. When an SU partnership lands it becomes an SU-issued authority and
-- club_create's eligibility check is the one place to swap. club_directory is the SU roster,
-- ingested by an operator (service role); it is empty until that ingest runs.

do $guard$
begin
  if to_regprocedure('public.my_verified_campus()') is null then
    raise exception '0314 needs my_verified_campus() — see 0308';
  end if;
  if to_regclass('public.clubs') is not null or to_regclass('public.club_admins') is not null then
    raise exception '0314: a clubs table already exists — reconcile before applying';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · the SU roster ───────────────────────────
-- Operator-ingested. official_email is the Gate 2 destination and must NEVER reach a client in full
-- (a requester who could read or edit it could self-approve). No client grant at all; the picker
-- goes through club_directory_search, which masks it.
create table club_directory (
  id uuid primary key default gen_random_uuid(),
  campus text not null check (campus = lower(btrim(campus)) and campus <> ''),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  category text check (category is null or char_length(category) <= 32),
  official_email text check (official_email is null or official_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  su_ref text check (su_ref is null or char_length(su_ref) <= 80),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index club_directory_campus_name_key on club_directory (campus, lower(btrim(name)));

alter table club_directory enable row level security;
revoke all on club_directory from anon, authenticated;

-- ─────────────────────────── 2 · clubs ───────────────────────────
create table clubs (
  id uuid primary key default gen_random_uuid(),
  campus text not null check (campus = lower(btrim(campus)) and campus <> ''),
  -- Null = "request to add": not on the roster, so Gate 2 has no on-file address and it needs a
  -- manual touch from the Philoi team.
  directory_id uuid references club_directory(id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  category text check (category is null or category in
    ('academic', 'athletics', 'arts', 'culture', 'faith', 'greek', 'professional', 'service', 'social', 'other')),
  logo_url text check (logo_url is null or logo_url ~ '^https://'),
  bio text check (bio is null or char_length(bio) <= 300),
  -- [{label, url}] — prefill future event CTAs (§3 step 5). Validated in club_create/club_update.
  default_links jsonb not null default '[]'::jsonb check (jsonb_typeof(default_links) = 'array' and jsonb_array_length(default_links) <= 6),
  -- pending = draft only, zero reach · verified = campus-wide · revoked = pulled (false claim / misbehaviour).
  status text not null default 'pending' check (status in ('pending', 'verified', 'revoked')),
  verified_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index clubs_campus_slug_key on clubs (campus, slug);
-- Several people may have a PENDING claim on the same roster club (so a squatter can't block the
-- real exec); only one can ever be verified.
create unique index clubs_directory_verified_key on clubs (directory_id) where status = 'verified';
create index clubs_campus_status_idx on clubs (campus, status);

create table club_admins (
  club_id uuid not null references clubs(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null default 'admin' check (role in ('owner', 'admin')),
  invited_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

create index club_admins_user_idx on club_admins (user_id);

-- Co-admin invites by student email (§3 step 6). The invitee accepts from their own account once
-- that account's VERIFIED university email equals the invited address.
create table club_exec_invites (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references clubs(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  invited_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_by uuid references profiles(id) on delete set null,
  accepted_at timestamptz,
  unique (club_id, email)
);

-- ─────────────────────────── 3 · helpers ───────────────────────────
create or replace function is_club_admin(p_club_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from club_admins a where a.club_id = p_club_id and a.user_id = auth.uid());
$$;

revoke execute on function is_club_admin(uuid) from public, anon;
-- Used inside RLS policies, which run as the querying role (memory: rls_policy_functions_need_authenticated_grant).
grant execute on function is_club_admin(uuid) to authenticated;

-- 'p.s.club@gmail.com' → 'p•••@gmail.com'. Enough for an exec to recognise the inbox, not enough to
-- learn or phish it.
create or replace function club_mask_email(p_email text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_email is null or position('@' in p_email) < 2 then null
    else left(p_email, 1) || '•••' || substr(p_email, position('@' in p_email))
  end;
$$;

revoke execute on function club_mask_email(text) from public, anon, authenticated;

create or replace function club_slugify(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select coalesce(nullif(left(btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), '-'), 50), ''), 'club');
$$;

revoke execute on function club_slugify(text) from public, anon, authenticated;

-- Raises on a malformed links array; returns it normalised (trimmed labels/urls).
create or replace function club_clean_links(p_links jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v_item jsonb;
  v_label text;
  v_url text;
  v_out jsonb := '[]'::jsonb;
begin
  if p_links is null then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_links) <> 'array' then
    raise exception 'Links must be a list.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_links) > 6 then
    raise exception 'Up to 6 links.' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_links) loop
    v_label := btrim(coalesce(v_item->>'label', ''));
    v_url := btrim(coalesce(v_item->>'url', ''));
    if char_length(v_label) not between 1 and 24 then
      raise exception 'Each link needs a label of 1–24 characters.' using errcode = '22023';
    end if;
    if v_url !~ '^https://[^\s]+$' or char_length(v_url) > 500 then
      raise exception 'Links must start with https://' using errcode = '22023';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('label', v_label, 'url', v_url));
  end loop;
  return v_out;
end;
$$;

revoke execute on function club_clean_links(jsonb) from public, anon, authenticated;

-- A club logo must be an image the CALLER uploaded to the public club-logos bucket (section 7),
-- never an arbitrary https URL (hotlinking, tracking pixels, swapped-out images). Null/'' = no logo.
create or replace function club_logo_ok(p_url text)
returns boolean
language sql
stable
set search_path = public
as $$
  select p_url is null or btrim(p_url) = ''
      or (p_url ~ '^https://[^\s]+$'
          and position('/storage/v1/object/public/club-logos/' || auth.uid()::text || '/' in p_url) > 0);
$$;

revoke execute on function club_logo_ok(text) from public, anon, authenticated;

-- ─────────────────────────── 4 · RLS ───────────────────────────
alter table clubs enable row level security;
alter table club_admins enable row level security;
alter table club_exec_invites enable row level security;

-- Verified clubs are visible campus-wide; a pending/revoked club only to its own admins.
create policy clubs_read on clubs
  for select to authenticated
  using ((status = 'verified' and campus = my_verified_campus()) or is_club_admin(id));

create policy club_admins_read on club_admins
  for select to authenticated
  using (user_id = auth.uid() or is_club_admin(club_id));

create policy club_exec_invites_read on club_exec_invites
  for select to authenticated
  using (is_club_admin(club_id));

-- No insert/update/delete policies: every write goes through the RPCs below.
revoke all on clubs, club_admins, club_exec_invites from anon;
revoke all on clubs, club_admins, club_exec_invites from authenticated;
grant select on clubs, club_admins, club_exec_invites to authenticated;

-- ─────────────────────────── 5 · RPCs ───────────────────────────

-- §3 step 4 picker. Only the caller's verified campus. `claimed` = a verified club already owns it.
create or replace function club_directory_search(p_query text default null)
returns table (id uuid, name text, category text, contact_hint text, claimed boolean)
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_campus text := my_verified_campus();
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if v_campus is null then
    raise exception 'Verify your student email first.' using errcode = '42501';
  end if;
  return query
    select d.id, d.name, d.category, club_mask_email(d.official_email),
           exists (select 1 from clubs c where c.directory_id = d.id and c.status = 'verified')
      from club_directory d
     where d.campus = v_campus
       and d.active
       and (v_q is null or d.name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
     order by d.name
     limit 50;
end;
$$;

revoke execute on function club_directory_search(text) from public, anon;
grant execute on function club_directory_search(text) to authenticated;

-- §3 step 5. p_directory_id null = "request to add" (manual review path).
create or replace function club_create(
  p_directory_id uuid,
  p_name text,
  p_category text default null,
  p_bio text default null,
  p_logo_url text default null,
  p_default_links jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  -- 🔌 SU SEAM: today any verified student may start a club (vouched for by a student exec).
  v_campus text := my_verified_campus();
  v_dir club_directory%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_base text;
  v_slug text;
  v_n int := 1;
  v_id uuid;
begin
  if v_uid is null or v_campus is null then
    raise exception 'Verify your student email first.' using errcode = '42501';
  end if;

  if (select count(*) from clubs c where c.created_by = v_uid and c.status = 'pending') >= 3 then
    raise exception 'You already have 3 clubs waiting on confirmation.' using errcode = '54000';
  end if;

  if p_directory_id is not null then
    select * into v_dir from club_directory d where d.id = p_directory_id and d.active;
    if not found or v_dir.campus <> v_campus then
      raise exception 'That club isn''t on your campus directory.' using errcode = '22023';
    end if;
    if exists (select 1 from clubs c where c.directory_id = p_directory_id and c.status = 'verified') then
      raise exception 'That club is already on Philoi. Ask one of its execs to add you.' using errcode = '23505';
    end if;
    if exists (select 1 from clubs c join club_admins a on a.club_id = c.id
                where c.directory_id = p_directory_id and a.user_id = v_uid and c.status = 'pending') then
      raise exception 'You''ve already started setting up this club.' using errcode = '23505';
    end if;
    if v_name = '' then
      v_name := v_dir.name;
    end if;
  end if;

  if char_length(v_name) not between 1 and 80 then
    raise exception 'Club name must be 1–80 characters.' using errcode = '22023';
  end if;
  if not club_logo_ok(p_logo_url) then
    raise exception 'Upload the logo from the app.' using errcode = '22023';
  end if;

  v_base := club_slugify(v_name);
  v_slug := v_base;
  while exists (select 1 from clubs c where c.campus = v_campus and c.slug = v_slug) loop
    v_n := v_n + 1;
    v_slug := left(v_base, 50) || '-' || v_n;
  end loop;

  insert into clubs (campus, directory_id, name, slug, category, logo_url, bio, default_links, created_by)
  values (v_campus, p_directory_id, v_name, v_slug, nullif(btrim(coalesce(p_category, '')), ''),
          nullif(btrim(coalesce(p_logo_url, '')), ''), nullif(btrim(coalesce(p_bio, '')), ''),
          club_clean_links(p_default_links), v_uid)
  returning id into v_id;

  insert into club_admins (club_id, user_id, role, invited_by) values (v_id, v_uid, 'owner', null);
  return v_id;
end;
$$;

revoke execute on function club_create(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function club_create(uuid, text, text, text, text, jsonb) to authenticated;

-- Profile edits by any admin. A null argument leaves that field alone; '' clears an optional one.
-- The name is locked once verified (the roster is the source of truth for a verified club's name).
create or replace function club_update(
  p_club_id uuid,
  p_name text default null,
  p_category text default null,
  p_bio text default null,
  p_logo_url text default null,
  p_default_links jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_club clubs%rowtype;
begin
  if not is_club_admin(p_club_id) then
    raise exception 'Only this club''s execs can edit it.' using errcode = '42501';
  end if;
  select * into v_club from clubs where id = p_club_id for update;
  if v_club.status = 'revoked' then
    raise exception 'This club''s page has been turned off.' using errcode = '42501';
  end if;
  if p_name is not null and btrim(p_name) <> v_club.name then
    if v_club.status = 'verified' then
      raise exception 'A verified club''s name can''t be changed here.' using errcode = '42501';
    end if;
    if char_length(btrim(p_name)) not between 1 and 80 then
      raise exception 'Club name must be 1–80 characters.' using errcode = '22023';
    end if;
  end if;

  if p_logo_url is not null and p_logo_url is distinct from v_club.logo_url and not club_logo_ok(p_logo_url) then
    raise exception 'Upload the logo from the app.' using errcode = '22023';
  end if;

  update clubs set
    name = case when p_name is null then name else btrim(p_name) end,
    category = case when p_category is null then category else nullif(btrim(p_category), '') end,
    bio = case when p_bio is null then bio else nullif(btrim(p_bio), '') end,
    logo_url = case when p_logo_url is null then logo_url else nullif(btrim(p_logo_url), '') end,
    default_links = case when p_default_links is null then default_links else club_clean_links(p_default_links) end,
    updated_at = now()
  where id = p_club_id;
end;
$$;

revoke execute on function club_update(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function club_update(uuid, text, text, text, text, jsonb) to authenticated;

-- The clubs the caller runs, for the club-mode switcher and dashboard.
-- `contact_hint` = masked on-file address that Gate 2 will email (§3 step 7); null = request-to-add.
create or replace function my_clubs()
returns table (
  id uuid, name text, slug text, category text, logo_url text, bio text, default_links jsonb,
  status text, verified_at timestamptz, role text, on_roster boolean, contact_hint text, admin_count int
)
language sql
security definer
set search_path = public
stable
as $$
  select c.id, c.name, c.slug, c.category, c.logo_url, c.bio, c.default_links,
         c.status, c.verified_at, a.role, c.directory_id is not null,
         club_mask_email(d.official_email),
         (select count(*)::int from club_admins x where x.club_id = c.id)
    from club_admins a
    join clubs c on c.id = a.club_id
    left join club_directory d on d.id = c.directory_id
   where a.user_id = auth.uid()
   order by c.created_at;
$$;

revoke execute on function my_clubs() from public, anon;
grant execute on function my_clubs() to authenticated;

create or replace function club_invite_exec(p_club_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if not is_club_admin(p_club_id) then
    raise exception 'Only this club''s execs can invite.' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That doesn''t look like an email.' using errcode = '22023';
  end if;
  if (select count(*) from club_exec_invites i where i.club_id = p_club_id and i.accepted_at is null) >= 20 then
    raise exception 'Up to 20 open invites at a time.' using errcode = '54000';
  end if;
  insert into club_exec_invites (club_id, email, invited_by)
  values (p_club_id, v_email, auth.uid())
  on conflict (club_id, email) do nothing;
end;
$$;

revoke execute on function club_invite_exec(uuid, text) from public, anon;
grant execute on function club_invite_exec(uuid, text) to authenticated;

create or replace function club_revoke_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_club uuid;
begin
  select club_id into v_club from club_exec_invites where id = p_invite_id and accepted_at is null;
  if v_club is null or not is_club_admin(v_club) then
    raise exception 'Invite not found.' using errcode = '42501';
  end if;
  delete from club_exec_invites where id = p_invite_id;
end;
$$;

revoke execute on function club_revoke_invite(uuid) from public, anon;
grant execute on function club_revoke_invite(uuid) to authenticated;

-- Open invites addressed to the caller's VERIFIED university email.
create or replace function my_club_invites()
returns table (id uuid, club_id uuid, club_name text, club_logo_url text, club_status text, invited_by_name text, created_at timestamptz)
language sql
security definer
set search_path = public
stable
as $$
  select i.id, c.id, c.name, c.logo_url, c.status, coalesce(nullif(p.display_name, ''), p.handle), i.created_at
    from profiles me
    join club_exec_invites i on i.email = lower(btrim(me.university_email))
    join clubs c on c.id = i.club_id
    left join profiles p on p.id = i.invited_by
   where me.id = auth.uid()
     and me.university_email_verified
     and not coalesce(me.is_disabled, false)
     and i.accepted_at is null
     and c.status <> 'revoked'
     and c.campus = lower(btrim(me.university))
     and not exists (select 1 from club_admins a where a.club_id = c.id and a.user_id = me.id)
   order by i.created_at desc;
$$;

revoke execute on function my_club_invites() from public, anon;
grant execute on function my_club_invites() to authenticated;

create or replace function club_accept_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_inv club_exec_invites%rowtype;
begin
  select i.* into v_inv
    from club_exec_invites i
    join clubs c on c.id = i.club_id
    join profiles me on me.id = v_uid
   where i.id = p_invite_id
     and i.accepted_at is null
     and c.status <> 'revoked'
     and me.university_email_verified
     and not coalesce(me.is_disabled, false)
     and i.email = lower(btrim(me.university_email))
     and c.campus = my_verified_campus()
   for update of i;
  if not found then
    raise exception 'This invite isn''t for your verified student email.' using errcode = '42501';
  end if;

  insert into club_admins (club_id, user_id, role, invited_by)
  values (v_inv.club_id, v_uid, 'admin', v_inv.invited_by)
  on conflict (club_id, user_id) do nothing;
  update club_exec_invites set accepted_by = v_uid, accepted_at = now() where id = p_invite_id;
  return v_inv.club_id;
end;
$$;

revoke execute on function club_accept_invite(uuid) from public, anon;
grant execute on function club_accept_invite(uuid) to authenticated;

-- An admin steps down. The last admin of a club can't leave it (it would orphan the page).
create or replace function club_leave(p_club_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_club_admin(p_club_id) then
    raise exception 'You don''t run this club.' using errcode = '42501';
  end if;
  if (select count(*) from club_admins where club_id = p_club_id) <= 1 then
    raise exception 'You''re the only exec. Invite someone before you leave.' using errcode = '42501';
  end if;
  delete from club_admins where club_id = p_club_id and user_id = auth.uid();
end;
$$;

revoke execute on function club_leave(uuid) from public, anon;
grant execute on function club_leave(uuid) to authenticated;

-- ─────────────────────────── 7 · logo storage ───────────────────────────
-- Public-read bucket (logos are shown to the whole campus); a user writes only under their own id.
-- New random filename per upload, so no update/delete policy is needed. Skipped where there is no
-- storage schema (local PGlite checks).
do $storage$
begin
  if to_regclass('storage.buckets') is null then
    raise notice '0314: no storage schema here; club-logos bucket skipped';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('club-logos', 'club-logos', true, 2097152, array['image/jpeg', 'image/png'])
  on conflict (id) do nothing;
  if not exists (select 1 from pg_policy where polrelid = 'storage.objects'::regclass and polname = 'club-logos: write own') then
    execute $p$create policy "club-logos: write own" on storage.objects for insert to authenticated
      with check (bucket_id = 'club-logos' and (storage.foldername(name))[1] = (auth.uid())::text)$p$;
  end if;
end;
$storage$;

-- ─────────────────────────── 6 · assertions ───────────────────────────
do $assert$
begin
  if has_table_privilege('authenticated', 'public.club_directory', 'select') then
    raise exception '0314: club_directory (official emails) must not be client-readable';
  end if;
  if has_table_privilege('anon', 'public.clubs', 'select') then
    raise exception '0314: clubs must not be anon-readable';
  end if;
  if has_table_privilege('authenticated', 'public.clubs', 'insert')
     or has_table_privilege('authenticated', 'public.clubs', 'update')
     or has_table_privilege('authenticated', 'public.club_admins', 'insert') then
    raise exception '0314: club writes must go through RPCs';
  end if;
  if has_function_privilege('anon', 'public.club_create(uuid, text, text, text, text, jsonb)', 'execute') then
    raise exception '0314: club_create must not be anon-callable';
  end if;
  if has_function_privilege('authenticated', 'public.club_mask_email(text)', 'execute') then
    raise exception '0314: club_mask_email is internal';
  end if;
  -- positive controls, so the absence checks above can't pass vacuously
  if not has_table_privilege('authenticated', 'public.clubs', 'select') then
    raise exception '0314: authenticated must read clubs (RLS filters rows)';
  end if;
  if not has_function_privilege('authenticated', 'public.is_club_admin(uuid)', 'execute') then
    raise exception '0314: is_club_admin needs an authenticated grant (used in RLS)';
  end if;
  if club_mask_email('president@lauriersu.ca') <> 'p•••@lauriersu.ca' then
    raise exception '0314: club_mask_email shape';
  end if;
  if club_slugify('  Laurier Ski & Board Club!! ') <> 'laurier-ski-board-club' then
    raise exception '0314: club_slugify shape (%)', club_slugify('  Laurier Ski & Board Club!! ');
  end if;
end;
$assert$;
