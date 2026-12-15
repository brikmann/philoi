-- 0328 — Afterglow hours: the server gate matches the app's nightlife window (21_FIX_map_nav_v4 §G).
--
-- The app (src/lib/nightlife-hours.ts) opens Afterglow:
--   Thu–Sat nights  20:00 → 03:00
--   Sun–Wed nights  21:00 → 02:00
-- keyed by the weekday the EVENING starts on (Sat 02:30 is Friday night).
--
-- 0308's is_afterglow_open() still said Fri–Sun 20:00 → 04:00, so a Mon–Thu evening Afterglow post
-- was shown the composer but had its tag refused ("the tag didn't stick"). Restated from the live
-- prosrc (unchanged since 0308); same signature and return type, so create-or-replace is safe.
--
-- Not changed here: the weekly campus-lore "nightlife moments" stat (0319) keeps its own inline
-- Fri–Sun window. It is a count, not a gate.

begin;

create or replace function is_afterglow_open(p_tz text, p_at timestamptz default now())
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_local timestamp;
  v_dow int;      -- 1 = Mon … 7 = Sun
  v_min int;      -- minutes after local midnight
  v_eve int;      -- weekday whose evening we are in the after-midnight tail of
begin
  begin
    v_local := p_at at time zone coalesce(nullif(btrim(p_tz), ''), 'America/Toronto');
  exception when others then
    v_local := p_at at time zone 'America/Toronto';
  end;
  v_dow := extract(isodow from v_local)::int;
  v_min := extract(hour from v_local)::int * 60 + extract(minute from v_local)::int;

  -- Tonight's evening part: Thu/Fri/Sat open at 20:00, Sun–Wed at 21:00.
  if v_min >= (case when v_dow in (4, 5, 6) then 20 * 60 else 21 * 60 end) then
    return true;
  end if;

  -- After midnight: last night's tail. Thu/Fri/Sat nights close 03:00, Sun–Wed nights 02:00.
  v_eve := case when v_dow = 1 then 7 else v_dow - 1 end;
  return v_min < (case when v_eve in (4, 5, 6) then 3 * 60 else 2 * 60 end);
end;
$$;

revoke execute on function is_afterglow_open(text, timestamptz) from public, anon;
grant execute on function is_afterglow_open(text, timestamptz) to authenticated;

-- Both sides of every edge, in campus time (EST, -05). Mirrors scripts/check-nightlife-hours.mts.
do $post$
declare
  r record;
begin
  for r in
    select * from (values
      ('2026-12-14 20:59-05'::timestamptz, false, 'Mon 20:59'),
      ('2026-12-14 21:00-05',              true,  'Mon 21:00'),
      ('2026-12-15 01:59-05',              true,  'Tue 01:59 (Mon night)'),
      ('2026-12-15 02:00-05',              false, 'Tue 02:00'),
      ('2026-12-17 19:59-05',              false, 'Thu 19:59'),
      ('2026-12-17 20:00-05',              true,  'Thu 20:00'),
      ('2026-12-18 02:59-05',              true,  'Fri 02:59 (Thu night)'),
      ('2026-12-18 03:00-05',              false, 'Fri 03:00'),
      ('2026-12-18 12:00-05',              false, 'Fri noon'),
      ('2026-12-19 20:00-05',              true,  'Sat 20:00'),
      ('2026-12-20 02:30-05',              true,  'Sun 02:30 (Sat night)'),
      ('2026-12-20 03:00-05',              false, 'Sun 03:00'),
      ('2026-12-20 20:30-05',              false, 'Sun 20:30'),
      ('2026-12-20 21:00-05',              true,  'Sun 21:00'),
      ('2026-12-21 01:30-05',              true,  'Mon 01:30 (Sun night)'),
      ('2026-12-21 02:00-05',              false, 'Mon 02:00'),
      ('2026-12-17 01:30-05',              true,  'Thu 01:30 (Wed night)'),
      ('2026-12-17 02:30-05',              false, 'Thu 02:30')
    ) v(at, want, label)
  loop
    if is_afterglow_open('America/Toronto', r.at) is distinct from r.want then
      raise exception '0328: afterglow at % should be %', r.label, r.want;
    end if;
  end loop;
  -- A bad zone falls back to campus time rather than erroring.
  if not is_afterglow_open('Not/AZone', '2026-12-14 21:30-05'::timestamptz) then
    raise exception '0328: bad tz should fall back to America/Toronto';
  end if;
  if has_function_privilege('anon', 'is_afterglow_open(text, timestamptz)', 'execute') then
    raise exception '0328: anon can execute is_afterglow_open';
  end if;
end;
$post$;

commit;
