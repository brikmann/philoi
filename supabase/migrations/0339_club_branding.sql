-- 0339 · spec 24 item 1 — club branding: a cover photo, a square logo and a brand colour for the
--        cards in Search (mock A), instead of an emoji.
--
-- WHAT THE SEARCH CARDS READ. "Circles" are forests (get_forests, get_suggested_forests); "Rooms" are
-- groups (get_discoverable_groups on prod — 0297's get_discoverable_rooms is committed but unapplied,
-- and the client falls back to this one; "Your rooms" reads groups(*) directly). Real student clubs
-- (0314 `clubs`) are not in Search, so they are untouched here.
--
--   forests  had cover_url (0274, never written: 0 of 19 rows set) → + logo_url, brand_color
--   groups   had only emoji + banner_item_id                          → + cover_url, logo_url, brand_color
--
-- IMAGES live in the existing public `club-logos` Storage bucket (0314: 2 MB, jpeg/png, insert only
-- into your own `<uid>/` folder) and are validated with 0314's club_logo_ok(): a URL must be one the
-- CALLER uploaded there — never an arbitrary https URL (hotlinking, tracking pixels). A URL that is
-- unchanged passes, so a second admin can save the colour without re-uploading the first admin's
-- cover. Not R2: that bucket is private (signed GETs through an edge function) with a retention
-- lifecycle, and a cover has to be public, permanent and cheap to render in a list.
--
-- WRITES. Rooms: set_group_branding, gated on is_campfire_admin (owner OR admin, the same gate as
-- update_campfire_details). `groups` also has a direct owner UPDATE policy, so a BEFORE UPDATE trigger
-- applies the same URL rule to a direct write. Circles: set_forest_branding, gated on is_forest_owner
-- (forests have no admin role, and no client grants at all). get_forest_branding prefills the editor.
--
-- READS. get_forests and get_suggested_forests are jsonb: restated from the LIVE prod definitions
-- (pg_get_functiondef, 2026-12-17) with three keys added, nothing else changed. get_discoverable_groups
-- is RETURNS TABLE, so appending columns changes its shape: drop + create, grants restated
-- (authenticated only; it reads auth.uid(), anon had no use for it). Installed clients ignore the
-- extra keys/columns.
--
-- brand_color null = the client derives a stable colour from the id (the existing banner palette).

do $guard$
begin
  if to_regprocedure('public.club_logo_ok(text)') is null then
    raise exception '0339 needs club_logo_ok(text) — see 0314';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'groups' and column_name = 'brand_color') then
    raise exception '0339: groups.brand_color already exists — reconcile before applying';
  end if;
end;
$guard$;

-- ─────────────────────────── 1 · columns ───────────────────────────
alter table public.groups
  add column cover_url text,
  add column logo_url text,
  add column brand_color text;

alter table public.groups
  add constraint groups_cover_url_https check (cover_url is null or cover_url ~ '^https://'),
  add constraint groups_logo_url_https check (logo_url is null or logo_url ~ '^https://'),
  add constraint groups_brand_color_hex check (brand_color is null or brand_color ~ '^#[0-9A-Fa-f]{6}$');

alter table public.forests
  add column logo_url text,
  add column brand_color text;

alter table public.forests
  add constraint forests_cover_url_https check (cover_url is null or cover_url ~ '^https://'),
  add constraint forests_logo_url_https check (logo_url is null or logo_url ~ '^https://'),
  add constraint forests_brand_color_hex check (brand_color is null or brand_color ~ '^#[0-9A-Fa-f]{6}$');

-- ─────────────────────────── 2 · the direct-write backstop (groups) ───────────────────────────
-- An owner can UPDATE groups directly (policy "groups: owner can update"). A changed image URL must
-- still be one the caller uploaded. No JWT (operator SQL, service role) = not checked.
create or replace function public.groups_check_branding_urls()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.cover_url is distinct from old.cover_url and not coalesce(club_logo_ok(new.cover_url), false) then
    raise exception 'Upload the cover photo from the app.';
  end if;
  if new.logo_url is distinct from old.logo_url and not coalesce(club_logo_ok(new.logo_url), false) then
    raise exception 'Upload the logo from the app.';
  end if;
  return new;
end;
$function$;

revoke execute on function public.groups_check_branding_urls() from public, anon, authenticated;

drop trigger if exists groups_check_branding_urls on public.groups;
create trigger groups_check_branding_urls
  before update of cover_url, logo_url on public.groups
  for each row execute function public.groups_check_branding_urls();

-- ─────────────────────────── 3 · write RPCs ───────────────────────────
-- Full set: pass all three. Null or '' clears that one.
create or replace function public.set_group_branding(
  p_group_id uuid,
  p_cover_url text,
  p_logo_url text,
  p_brand_color text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_g groups;
  v_cover text := nullif(btrim(coalesce(p_cover_url, '')), '');
  v_logo text := nullif(btrim(coalesce(p_logo_url, '')), '');
  v_color text := upper(nullif(btrim(coalesce(p_brand_color, '')), ''));
begin
  if v_me is null then raise exception 'not authenticated'; end if;
  select * into v_g from groups g where g.id = p_group_id;
  if v_g.id is null then raise exception 'Room not found.'; end if;
  if not is_campfire_admin(p_group_id, v_me) then
    raise exception 'Only the owner or an admin can change how this room looks.';
  end if;
  if v_cover is distinct from v_g.cover_url and not coalesce(club_logo_ok(v_cover), false) then
    raise exception 'Upload the cover photo from the app.';
  end if;
  if v_logo is distinct from v_g.logo_url and not coalesce(club_logo_ok(v_logo), false) then
    raise exception 'Upload the logo from the app.';
  end if;
  if v_color is not null and v_color !~ '^#[0-9A-F]{6}$' then
    raise exception 'Pick a colour from the list.';
  end if;

  update groups g
     set cover_url = v_cover, logo_url = v_logo, brand_color = v_color
   where g.id = p_group_id;

  return jsonb_build_object('cover_url', v_cover, 'logo_url', v_logo, 'brand_color', v_color);
end;
$function$;

revoke execute on function public.set_group_branding(uuid, text, text, text) from public, anon;
grant execute on function public.set_group_branding(uuid, text, text, text) to authenticated;

create or replace function public.set_forest_branding(
  p_forest_id uuid,
  p_cover_url text,
  p_logo_url text,
  p_brand_color text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_f forests;
  v_cover text := nullif(btrim(coalesce(p_cover_url, '')), '');
  v_logo text := nullif(btrim(coalesce(p_logo_url, '')), '');
  v_color text := upper(nullif(btrim(coalesce(p_brand_color, '')), ''));
begin
  if v_me is null then raise exception 'not authenticated'; end if;
  select * into v_f from forests f where f.id = p_forest_id and f.removed_at is null;
  if v_f.id is null then raise exception 'Circle not found.'; end if;
  if not is_forest_owner(p_forest_id, v_me) then
    raise exception 'Only the owner can change how this circle looks.';
  end if;
  if v_cover is distinct from v_f.cover_url and not coalesce(club_logo_ok(v_cover), false) then
    raise exception 'Upload the cover photo from the app.';
  end if;
  if v_logo is distinct from v_f.logo_url and not coalesce(club_logo_ok(v_logo), false) then
    raise exception 'Upload the logo from the app.';
  end if;
  if v_color is not null and v_color !~ '^#[0-9A-F]{6}$' then
    raise exception 'Pick a colour from the list.';
  end if;

  update forests f
     set cover_url = v_cover, logo_url = v_logo, brand_color = v_color
   where f.id = p_forest_id;

  return jsonb_build_object('cover_url', v_cover, 'logo_url', v_logo, 'brand_color', v_color);
end;
$function$;

revoke execute on function public.set_forest_branding(uuid, text, text, text) from public, anon;
grant execute on function public.set_forest_branding(uuid, text, text, text) to authenticated;

-- The editor's prefill. Owner only (forests have no client grants; get_forest has no logo/colour).
create or replace function public.get_forest_branding(p_forest_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select jsonb_build_object('cover_url', f.cover_url, 'logo_url', f.logo_url, 'brand_color', f.brand_color)
    from forests f
   where f.id = p_forest_id
     and f.removed_at is null
     and auth.uid() is not null
     and is_forest_owner(f.id, auth.uid());
$function$;

revoke execute on function public.get_forest_branding(uuid) from public, anon;
grant execute on function public.get_forest_branding(uuid) to authenticated;

-- ─────────────────────────── 4 · reads: get_forests (live def + 2 keys) ───────────────────────────
CREATE OR REPLACE FUNCTION public.get_forests(p_sort text DEFAULT 'active'::text, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select p.id, p.university,
           coalesce((select pi.interests from profile_identity pi where pi.user_id = p.id), '{}')
             -- 0285: the forest tags of what you declared at onboarding
             || coalesce((select array_agg(distinct t)
                            from user_interests ui
                            join interest_vocab iv on iv.active and iv.key = any (ui.disciplines || ui.interest_tags)
                            cross join unnest(iv.forest_tags) t
                           where ui.user_id = p.id), '{}') as interests,
           (select lower(coalesce(pr.name, '') || ' ' || coalesce(pr.abbrev, '')) from programs pr where pr.id = p.program_id) as program
      from profiles p where p.id = auth.uid()
  ),
  q as (select nullif(btrim(lower(coalesce(p_query, ''))), '') as q),
  base as (
    select f.*,
           forest_status_of(f.id, me.id) as my_status,
           (select count(*)::int from forest_members fm where fm.forest_id = f.id and fm.status = 'active') as member_count,
           forest_locked_in_now(f.id) as locked_in_now,
           (select count(*)::int from agora_posts ap where ap.forest_id = f.id and ap.created_at > now() - interval '24 hours') as posts_24h,
           (select count(*)::int from groups g where g.forest_id = f.id) as campfire_count,
           ( (case when f.university is not null and f.university = me.university then 2 else 0 end)
           + (case when f.tags && me.interests then 2 else 0 end)
           + (case when me.program is not null and exists (
                select 1 from unnest(f.tags) t where length(t) >= 3 and me.program like '%' || t || '%') then 2 else 0 end)
           ) as suggest_score
      from forests f, me, q
     where f.removed_at is null
       and (f.university is null or f.university = me.university or forest_status_of(f.id, me.id) = 'active')
       and coalesce(forest_status_of(f.id, me.id), '') <> 'removed'
       and (f.created_by is null or not exists (
             select 1 from blocked_users b
              where (b.blocker_id = me.id and b.blocked_id = f.created_by)
                 or (b.blocker_id = f.created_by and b.blocked_id = me.id)))
       and (q.q is null
            or lower(f.name) like '%' || q.q || '%'
            or lower(coalesce(f.purpose, '')) like '%' || q.q || '%'
            or exists (select 1 from unnest(f.tags) t where t like '%' || q.q || '%'))
       and (coalesce(p_sort, 'active') <> 'mine' or forest_status_of(f.id, me.id) in ('active', 'pending'))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'name', b.name, 'purpose', b.purpose, 'emoji', b.emoji, 'cover_url', b.cover_url,
           'logo_url', b.logo_url, 'brand_color', b.brand_color,
           'visibility', b.visibility, 'university', b.university, 'tags', to_jsonb(b.tags),
           'is_official', b.is_official, 'my_status', b.my_status,
           'member_count', b.member_count, 'locked_in_now', b.locked_in_now, 'posts_24h', b.posts_24h,
           'campfire_count', b.campfire_count,
           'pulse', b.locked_in_now > 0 or b.posts_24h > 0,
           'suggested', b.suggest_score > 0,
           'created_at', b.created_at
         ) order by
           case coalesce(p_sort, 'active')
             when 'new' then extract(epoch from b.created_at)
             when 'popular' then b.member_count::numeric
             else (b.locked_in_now * 10 + b.posts_24h * 3 + b.suggest_score * 5 + least(b.member_count, 50))::numeric
           end desc,
           b.member_count desc, b.created_at desc), '[]'::jsonb)
    from (select * from base
           order by case coalesce(p_sort, 'active')
                      when 'new' then extract(epoch from base.created_at)
                      when 'popular' then base.member_count::numeric
                      else (base.locked_in_now * 10 + base.posts_24h * 3 + base.suggest_score * 5 + least(base.member_count, 50))::numeric
                    end desc
           limit least(greatest(coalesce(p_limit, 40), 1), 100)) b;
$function$;

-- ─────────────────────────── 5 · reads: get_suggested_forests (live def + 3 keys) ───────────────────────────
CREATE OR REPLACE FUNCTION public.get_suggested_forests(p_limit integer DEFAULT 6)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select p.id, p.university, program_interest_tags(p.program_id) as prog_tags,
           coalesce(ui.disciplines, '{}') || coalesce(ui.interest_tags, '{}') as declared
      from profiles p
      left join user_interests ui on ui.user_id = p.id
     where p.id = auth.uid()
  ),
  mine as (
    select iv.key, iv.label, iv.icon, iv.forest_tags, iv.kind, iv.sort
      from interest_vocab iv cross join me
     where iv.active and iv.kind in ('discipline', 'interest')
       and (iv.key = any (me.declared) or iv.key = any (me.prog_tags))
  ),
  scored as (
    select f.id, f.name, f.purpose, f.emoji, f.visibility, f.university, f.is_official,
           f.cover_url, f.logo_url, f.brand_color,
           m.n_hits, m.label, m.icon,
           (select count(*)::int from forest_members fm where fm.forest_id = f.id and fm.status = 'active') as member_count,
           forest_locked_in_now(f.id) as locked_in_now
      from forests f
      cross join me
      cross join lateral (
        -- interests outrank disciplines: "Pre-med" is a better label for a forest than "Study"
        select count(*)::int as n_hits,
               (array_agg(mi.label order by (mi.kind = 'interest') desc, mi.sort))[1] as label,
               (array_agg(mi.icon order by (mi.kind = 'interest') desc, mi.sort))[1] as icon
          from mine mi where f.tags && mi.forest_tags
      ) m
     where f.removed_at is null
       and m.n_hits > 0
       and (f.university is null or f.university = me.university)
       and forest_status_of(f.id, me.id) is null
       and (f.created_by is null or not exists (
             select 1 from blocked_users b
              where (b.blocker_id = me.id and b.blocked_id = f.created_by)
                 or (b.blocker_id = f.created_by and b.blocked_id = me.id)))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'name', s.name, 'purpose', s.purpose, 'emoji', s.emoji,
           'cover_url', s.cover_url, 'logo_url', s.logo_url, 'brand_color', s.brand_color,
           'visibility', s.visibility, 'university', s.university, 'is_official', s.is_official,
           'member_count', s.member_count, 'locked_in_now', s.locked_in_now,
           'because', s.label, 'icon', s.icon
         ) order by s.n_hits desc, (s.university is not null) desc, s.member_count desc, s.name), '[]'::jsonb)
    from (select * from scored
           order by n_hits desc, (university is not null) desc, member_count desc, name
           limit least(greatest(coalesce(p_limit, 6), 1), 20)) s;
$function$;

-- ─────────────────────────── 6 · reads: get_discoverable_groups (live def + 3 columns) ───────────────────────────
drop function if exists public.get_discoverable_groups(text, integer, text);

CREATE FUNCTION public.get_discoverable_groups(p_goal_type text DEFAULT NULL::text, p_limit integer DEFAULT 20, p_search text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, name text, emoji text, goal_type text, cadence text, member_count bigint, owner_university text, course_code text, school text, privacy text, campfire_level integer, has_pending_request boolean, cover_url text, logo_url text, brand_color text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    g.id,
    g.name,
    g.emoji,
    g.goal_type,
    g.cadence,
    (select count(*) from group_members gm2 where gm2.group_id = g.id) as member_count,
    owner.university as owner_university,
    g.course_code,
    g.school,
    g.privacy,
    campfire_level_for_xp(coalesce((select cl.xp from campfire_levels cl where cl.group_id = g.id), 0)) as campfire_level,
    exists (
      select 1 from group_join_requests r
      where r.group_id = g.id and r.user_id = auth.uid() and r.status = 'pending'
    ) as has_pending_request,
    g.cover_url,
    g.logo_url,
    g.brand_color
  from groups g
  join profiles owner on owner.id = g.owner_id
  where g.privacy in ('open', 'gated')
    and not exists (
      select 1 from group_members gm
      where gm.group_id = g.id and gm.user_id = auth.uid()
    )
    and (p_goal_type is null or g.goal_type = p_goal_type)
    and (
      p_search is null
      or g.name ilike '%' || p_search || '%'
      or g.course_code ilike '%' || p_search || '%'
    )
  order by
    (owner.university is not null and owner.university = (select p.university from profiles p where p.id = auth.uid())) desc,
    g.created_at desc
  limit p_limit;
$function$;

revoke execute on function public.get_discoverable_groups(text, integer, text) from public, anon;
grant execute on function public.get_discoverable_groups(text, integer, text) to authenticated;

-- ─────────────────────────── 7 · assertions ───────────────────────────
do $assert$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'forests' and column_name = 'brand_color')
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'groups' and column_name = 'cover_url') then
    raise exception '0339: branding columns missing';
  end if;
  if position('brand_color' in pg_get_function_result('public.get_discoverable_groups(text,integer,text)'::regprocedure)) = 0 then
    raise exception '0339: get_discoverable_groups does not return brand_color';
  end if;
  if (select prosrc from pg_proc where oid = 'public.get_forests(text,text,integer)'::regprocedure) !~ '''logo_url'', b\.logo_url'
     or (select prosrc from pg_proc where oid = 'public.get_suggested_forests(integer)'::regprocedure) !~ '''logo_url'', s\.logo_url' then
    raise exception '0339: a forest read does not return logo_url';
  end if;
  -- the forest reads still carry what they carried before (no revert of a live key)
  if (select prosrc from pg_proc where oid = 'public.get_forests(text,text,integer)'::regprocedure) !~ '''campfire_count'', b\.campfire_count'
     or (select prosrc from pg_proc where oid = 'public.get_suggested_forests(integer)'::regprocedure) !~ '''because'', s\.label' then
    raise exception '0339: a forest read lost a key it had';
  end if;
  if has_function_privilege('anon', 'public.set_group_branding(uuid,text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.set_forest_branding(uuid,text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.get_forest_branding(uuid)', 'execute') then
    raise exception '0339: branding RPCs must not be anon-callable';
  end if;
  -- positive controls, so the absence checks above cannot pass vacuously
  if not has_function_privilege('authenticated', 'public.set_group_branding(uuid,text,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.set_forest_branding(uuid,text,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.get_discoverable_groups(text,integer,text)', 'execute') then
    raise exception '0339: branding RPCs must be callable by authenticated';
  end if;
  if '#5b3fe6' !~ '^#[0-9A-Fa-f]{6}$' or '#5b3fe' ~ '^#[0-9A-Fa-f]{6}$' then
    raise exception '0339: brand colour pattern is wrong';
  end if;
end;
$assert$;
