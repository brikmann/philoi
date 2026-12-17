-- 0342 · spec 24 #12 — others see your cosmetics: harden the ONE public loadout read.
--
-- The batch read already exists: get_public_loadouts(uuid[]) (0065/0070, live as below), called once
-- per page of ids by src/hooks/use-public-loadouts.ts. Spec 24 #12 asks that it return only public
-- cosmetic keys, nothing private, never the app icon, and respect blocks. Live (2026-12-17) it:
--   • was EXECUTE-able by anon (has_function_privilege('anon', …) = true);
--   • ignored blocks — a blocked person's gear still resolved on any surface that held their id;
--   • returned the sound slots too (audio, sfx_start, sfx_stop): these are only ever played on the
--     owner's own device (the client reads its own from the loadout store), so they are not public.
-- The app icon was never in equipped_loadout (it is device-local, lib/app-icon), so it cannot leak.
-- There is no "hide my cosmetics" setting: profile_hidden_items hides showcase entries (0 rows of
-- any kind on prod today), not what someone is wearing, so it is not applied here.
--
-- Same signature and RETURNS TABLE shape → CREATE OR REPLACE. Output columns are qualified through
-- aliases (RETURNS TABLE names shadow user_id/slot otherwise).
-- NOT APPLIED. Noah's go first; apply this file alone + `migration repair` (see MIGRATIONS.md).

create or replace function public.get_public_loadouts(p_user_ids uuid[])
 returns table(user_id uuid, slot text, cosmetic_key text, rarity_override text, season_stamp text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select e.user_id, e.slot, e.cosmetic_key, c.rarity_override, c.season_stamp
  from equipped_loadout e
  join profiles p on p.id = e.user_id
  left join cosmetics_owned c on c.user_id = e.user_id and c.cosmetic_key = e.cosmetic_key
  where e.user_id = any(p_user_ids)
    and not p.is_disabled
    -- What other people can see on you. Sound slots play only on your own device.
    and e.slot in ('flame', 'particle', 'flare', 'card', 'halo', 'title', 'banner')
    -- Nobody's gear across a block, either direction.
    and not exists (
      select 1 from blocked_users b
      where (b.blocker_id = auth.uid() and b.blocked_id = e.user_id)
         or (b.blocker_id = e.user_id and b.blocked_id = auth.uid())
    );
$function$;

revoke all on function public.get_public_loadouts(uuid[]) from public, anon;
grant execute on function public.get_public_loadouts(uuid[]) to authenticated;

-- ── verify ────────────────────────────────────────────────────────────────────────────────────
do $$
declare
  v_src text := (select prosrc from pg_proc where oid = 'public.get_public_loadouts(uuid[])'::regprocedure);
begin
  if v_src !~ 'blocked_users' then
    raise exception '0342: get_public_loadouts is not block-aware';
  end if;
  if v_src ~ '''audio''' or v_src ~ '''sfx_' then
    raise exception '0342: get_public_loadouts still returns sound slots';
  end if;
  if has_function_privilege('anon', 'public.get_public_loadouts(uuid[])', 'execute')
     or not has_function_privilege('authenticated', 'public.get_public_loadouts(uuid[])', 'execute') then
    raise exception '0342: get_public_loadouts grants are wrong';
  end if;
end;
$$;
