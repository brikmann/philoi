-- 0344 · spec 26 §H — "Off-campus" instead of the school name.
--
-- A post made away from every campus spot used to fall back to the author's university in the chip
-- ("Wilfrid Laurier" on a post from a bedroom). The client now asks for one of three things: a
-- campus spot (place_id), Off-campus, or nothing. This migration stores the second one.
--
--   • agora_posts.off_campus — a BOOLEAN only. Never coordinates, never a distance. No backfill:
--     old untagged posts simply lose the school chip (26 §H.4).
--   • set_agora_post_meta gains p_off_campus boolean DEFAULT NULL. Installed builds call it by
--     named args (p_post_id, p_place_id, p_afterglow) and keep working unchanged.
--       null  → leave off_campus as it is (and clear it when a spot is set: a spot wins)
--       true  → Off-campus; refused alongside a spot
--       false → clear it
--     Unverified users may pick Off-campus (they never get campus spots), so it is not gated on
--     my_verified_campus().
--   • get_agora_post_meta returns off_campus too, and returns a row for an off-campus post, so the
--     client's mergeAgoraMeta can render the chip. Return shape changes → drop + create.
--
-- Both bodies restated from the LIVE prod definitions (pg_get_functiondef, 2026-12-24), not from
-- 0308, so no sibling amendment is reverted. Only the off_campus lines are new.
-- Signature change → DROP the old signature first (MIGRATIONS.md "Appending a parameter is not a
-- replacement"). DROP + CREATE re-applies Supabase's default grants (anon included), so the
-- revoke/grant pair is restated for both functions.
--
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

alter table public.agora_posts add column if not exists off_campus boolean not null default false;

comment on column public.agora_posts.off_campus is
  '0344 · the author picked Off-campus (no spot). A flag only, never a location. Exclusive with place_id.';

-- ─────────────────────────── set_agora_post_meta(…, p_off_campus) ───────────────────────────
drop function if exists public.set_agora_post_meta(uuid, uuid, boolean);

create function public.set_agora_post_meta(
  p_post_id uuid,
  p_place_id uuid default null,
  p_afterglow boolean default false,
  p_off_campus boolean default null
)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_owner uuid;
  v_created timestamptz;
  v_tz text;
  v_label text;
begin
  if v_me is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select ap.user_id, ap.created_at into v_owner, v_created from agora_posts ap where ap.id = p_post_id;
  if v_owner is null or v_owner <> v_me then
    raise exception 'not your post' using errcode = '42501';
  end if;
  if v_created < now() - interval '15 minutes' then
    raise exception 'too late to tag this post' using errcode = '22023';
  end if;

  -- 0344 · a post is at a spot OR off-campus, never both.
  if p_place_id is not null and coalesce(p_off_campus, false) then
    raise exception 'a post is at a campus spot or off-campus, not both' using errcode = '22023';
  end if;

  if p_place_id is not null then
    select cp.name into v_label from campus_places cp
     where cp.id = p_place_id and cp.active and cp.campus = my_verified_campus();
    if v_label is null then
      raise exception 'that place is not on your campus' using errcode = '22023';
    end if;
  end if;

  if coalesce(p_afterglow, false) then
    select p.timezone into v_tz from profiles p where p.id = v_me;
    if not is_afterglow_open(v_tz) then
      raise exception 'Afterglow opens Fri–Sun, 8pm–4am' using errcode = '22023';
    end if;
  end if;

  update agora_posts ap
     set place_id = p_place_id,
         place_label = v_label,
         afterglow = coalesce(p_afterglow, false),
         -- 0344 · a spot clears it; null keeps what was there (old clients never send it).
         off_campus = case when p_place_id is not null then false
                           else coalesce(p_off_campus, ap.off_campus) end
   where ap.id = p_post_id;
end;
$function$;

revoke all on function public.set_agora_post_meta(uuid, uuid, boolean, boolean) from public, anon;
grant execute on function public.set_agora_post_meta(uuid, uuid, boolean, boolean) to authenticated;

-- ─────────────────────────── get_agora_post_meta → + off_campus ───────────────────────────
drop function if exists public.get_agora_post_meta(uuid[]);

create function public.get_agora_post_meta(p_post_ids uuid[])
 returns table(post_id uuid, place_id uuid, place_label text, afterglow boolean, off_campus boolean)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select ap.id, ap.place_id, ap.place_label, ap.afterglow, ap.off_campus
    from agora_posts ap
   where ap.id = any (p_post_ids[1:200])
     and (ap.place_id is not null or ap.afterglow or ap.off_campus)
     and can_see_agora_post(ap.user_id, ap.visibility, ap.forest_id, ap.campfire_id, auth.uid());
$function$;

revoke all on function public.get_agora_post_meta(uuid[]) from public, anon;
grant execute on function public.get_agora_post_meta(uuid[]) to authenticated;

-- ─────────────────────────── self-checks ───────────────────────────
do $assert$
declare
  v_n int;
  v_req int;
begin
  select count(*) into v_n from pg_proc
   where pronamespace = 'public'::regnamespace and proname = 'set_agora_post_meta';
  if v_n <> 1 then
    raise exception '0344: expected exactly one set_agora_post_meta, found %', v_n;
  end if;
  -- Old-shape callers send only p_post_id (+ optional p_place_id/p_afterglow): one required arg.
  select pronargs - pronargdefaults into v_req from pg_proc
   where pronamespace = 'public'::regnamespace and proname = 'set_agora_post_meta';
  if v_req <> 1 then
    raise exception '0344: set_agora_post_meta must require only p_post_id, requires %', v_req;
  end if;
  if has_function_privilege('anon', 'public.set_agora_post_meta(uuid, uuid, boolean, boolean)', 'execute')
     or not has_function_privilege('authenticated', 'public.set_agora_post_meta(uuid, uuid, boolean, boolean)', 'execute')
     or has_function_privilege('anon', 'public.get_agora_post_meta(uuid[])', 'execute')
     or not has_function_privilege('authenticated', 'public.get_agora_post_meta(uuid[])', 'execute') then
    raise exception '0344: grants are wrong (anon must be closed, authenticated open)';
  end if;
end;
$assert$;
