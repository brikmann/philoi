-- WEB-2 §3 / §4 — university-only password sign-up, and confirmed university email = campus-verified.
--
-- ⚠ NOT A MIGRATION YET. This lives in supabase/pending/ so no `db push` can pick it up. Per
-- MIGRATIONS.md: copy it onto the push branch as the next free number (claim the number by creating
-- the file there first), push from that one branch, then commit + push the branch in the same breath.
-- Then, in the dashboard: Auth → Hooks → "Before User Created" → Postgres → public.hook_before_user_created.
--
-- What it does
--   1. public.university_email_domains — THE one list of addresses that can create a password
--      account. Seeded from the client's TOP_UNIVERSITIES (src/lib/universities.ts, the list campus
--      verification resolves domains from) plus every domain already on a profile. The web form
--      reads this same table (src/lib/university-email.ts), so there is one list, server-side.
--   2. public.hook_before_user_created(event) — the Auth hook. Refuses a PASSWORD sign-up whose
--      domain isn't on the list. Apple / Google sign-ups (the phone apps) pass straight through.
--      Signing IN is never checked; only account creation runs this hook.
--   3. public.verify_university_email_on_profile_insert() — BEFORE INSERT on profiles. The profile
--      row is created by the client on first sign-in (auth-context ensureProfile), i.e. after the
--      email link was tapped. If the account's own email is confirmed, password-made and on the
--      list, the row is born university_email_verified, so onboarding skips send_uni_code. It also
--      closes an old gap: a client could INSERT its profile with university_email_verified = true,
--      and lock_profile_privilege_flags never looked at that column.
--
-- Interaction checked against prod (2026-12-09): profiles_reset_uni_verification only clears the
-- flag when a later school pick's domain differs from the email's, so a verified account that picks
-- its own school stays verified.

begin;

-- 1. The list --------------------------------------------------------------------------------------
create table if not exists public.university_email_domains (
  domain     text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$'),
  university text,
  created_at timestamptz not null default now()
);

alter table public.university_email_domains enable row level security;

drop policy if exists "university email domains are public" on public.university_email_domains;
create policy "university email domains are public"
  on public.university_email_domains for select
  to anon, authenticated
  using (true);

grant select on public.university_email_domains to anon, authenticated;

insert into public.university_email_domains (domain, university) values
  ('mail.utoronto.ca', 'University of Toronto'),
  ('student.ubc.ca', 'University of British Columbia'),
  ('mail.mcgill.ca', 'McGill University'),
  ('uwaterloo.ca', 'University of Waterloo'),
  ('ualberta.ca', 'University of Alberta'),
  ('mcmaster.ca', 'McMaster University'),
  ('umontreal.ca', 'Université de Montréal'),
  ('ucalgary.ca', 'University of Calgary'),
  ('uwo.ca', 'Western University'),
  ('queensu.ca', 'Queen''s University'),
  ('uottawa.ca', 'University of Ottawa'),
  ('sfu.ca', 'Simon Fraser University'),
  ('dal.ca', 'Dalhousie University'),
  ('uvic.ca', 'University of Victoria'),
  ('mylaurier.ca', 'Wilfrid Laurier University'),
  ('yorku.ca', 'York University'),
  ('cmail.carleton.ca', 'Carleton University'),
  ('torontomu.ca', 'Toronto Metropolitan University'),
  ('ulaval.ca', 'Université Laval'),
  ('uoguelph.ca', 'University of Guelph'),
  ('mail.concordia.ca', 'Concordia University')
on conflict (domain) do nothing;

-- Schools already on profiles (resolved through the public universities API at onboarding).
insert into public.university_email_domains (domain, university)
select distinct on (lower(trim(p.university_domain))) lower(trim(p.university_domain)), p.university
from public.profiles p
where p.university_domain is not null
  and lower(trim(p.university_domain)) ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$'
order by lower(trim(p.university_domain)), p.university
on conflict (domain) do nothing;

-- The domain itself or any subdomain of it (same rule as isUniversityEmail() on the client).
-- Longest match first, so student.ubc.ca beats ubc.ca if both are ever listed.
create or replace function public.university_email_domain_for(p_email text)
returns public.university_email_domains
language sql
stable
security definer
set search_path = public
as $$
  select d.*
  from public.university_email_domains d
  where lower(split_part(p_email, '@', 2)) = d.domain
     or right(lower(split_part(p_email, '@', 2)), length(d.domain) + 1) = '.' || d.domain
  order by length(d.domain) desc
  limit 1
$$;

revoke execute on function public.university_email_domain_for(text) from public, anon, authenticated;

-- 2. The Auth hook ---------------------------------------------------------------------------------
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email    text := lower(coalesce(event -> 'user' ->> 'email', ''));
  v_provider text := coalesce(event -> 'user' -> 'app_metadata' ->> 'provider', '');
begin
  -- Apple / Google (the phone apps), anonymous, phone: not this gate's business.
  if v_provider <> 'email' then
    return '{}'::jsonb;
  end if;
  if v_email = '' or (public.university_email_domain_for(v_email)).domain is null then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Use your university email to create an account.'
      )
    );
  end if;
  return '{}'::jsonb;
end;
$$;

grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
-- Explicitly anon too: revoking from public + authenticated alone leaves anon's EXECUTE.
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant select on public.university_email_domains to supabase_auth_admin;

-- 3. Confirmed university email → campus-verified at birth ------------------------------------------
create or replace function public.verify_university_email_on_profile_insert()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email     text;
  v_confirmed timestamptz;
  v_provider  text;
  v_match     public.university_email_domains;
begin
  -- Service-role / dashboard inserts are trusted as written. NOT current_user: inside a SECURITY
  -- DEFINER function that is the owner (postgres), never the caller. PostgREST switches to the
  -- client role with SET ROLE, which is what current_setting('role') reports.
  if coalesce(current_setting('role', true), 'none') not in ('anon', 'authenticated') then
    return new;
  end if;

  -- A client never certifies itself.
  new.university_email_verified := false;
  new.university_email := null;

  select lower(u.email), u.email_confirmed_at, u.raw_app_meta_data ->> 'provider'
    into v_email, v_confirmed, v_provider
  from auth.users u
  where u.id = new.id;

  if v_provider is distinct from 'email' or v_confirmed is null or v_email is null then
    return new;
  end if;

  v_match := public.university_email_domain_for(v_email);
  if v_match.domain is null then
    return new;
  end if;

  -- verify_uni_code's rule: one verified account per school address.
  if exists (
    select 1 from public.profiles p
    where p.university_email_verified and lower(p.university_email) = v_email
  ) then
    return new;
  end if;

  new.university_email := v_email;
  new.university_email_verified := true;
  -- Pre-fill the school when the client didn't send one, so the domain and the verified email agree.
  if new.university is null and v_match.university is not null then
    new.university := v_match.university;
    new.university_domain := v_match.domain;
  end if;
  return new;
end;
$$;

revoke execute on function public.verify_university_email_on_profile_insert() from public, anon, authenticated;

drop trigger if exists on_profile_insert_verify_university_email on public.profiles;
create trigger on_profile_insert_verify_university_email
  before insert on public.profiles
  for each row execute function public.verify_university_email_on_profile_insert();

-- Verify, in the same transaction, that the bodies run (a begin/rollback dry run only parses DDL):
--   select public.hook_before_user_created('{"user":{"email":"a@mylaurier.ca","app_metadata":{"provider":"email"}}}');
--     → {}
--   select public.hook_before_user_created('{"user":{"email":"a@gmail.com","app_metadata":{"provider":"email"}}}');
--     → {"error": {"http_code": 403, ...}}
--   select public.hook_before_user_created('{"user":{"email":"a@gmail.com","app_metadata":{"provider":"google"}}}');
--     → {}

commit;
