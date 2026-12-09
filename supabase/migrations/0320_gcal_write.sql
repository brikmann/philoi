-- 0320 · Google Calendar WRITE: the member's own "Philoi" calendar (CORE-1 §A.4, mocks 16–18).
--
-- "Going + add to calendar" writes the event into a secondary calendar Philoi creates in the member's
-- Google account, under the narrow `calendar.app.created` scope (Philoi can only touch calendars it
-- created). This file adds the two things that needs server-side:
--
--   google_philoi_calendars           which calendar id is "Philoi" for (member, Google account). Kept
--                                     apart from google_calendar_connections on purpose: that row is
--                                     deleted on Disconnect, and a member who reconnects the same
--                                     account must get their existing "Philoi" calendar back, not a
--                                     second one. Keyed per Google account, so switching accounts gets
--                                     that account's own calendar. Holds an id Philoi created — never
--                                     anything read from the member's calendar. Service role only.
--   my_google_calendar_can_write()    whether the caller's grant includes the write scope, so the
--                                     Settings screen and the join flow know whether to write or fall
--                                     back to the .ics / template hand-off. Never returns the scopes.
--
-- The rsvp → Google event id mapping already exists: club_event_calendar_links (0318), FK'd to the
-- RSVP so Undo / un-going cascades it. Nothing about anyone's calendar CONTENTS is stored here.
--
-- ⚠️ 0319 is claimed by another branch. Needs 0105 (google_calendar_connections) and 0318.

do $guard$
begin
  if to_regclass('public.google_calendar_connections') is null then
    raise exception '0320 needs 0105 (google_calendar_connections)';
  end if;
  if to_regclass('public.club_event_calendar_links') is null then
    raise exception '0320 needs 0318 (club_event_calendar_links)';
  end if;
end;
$guard$;

create table if not exists google_philoi_calendars (
  user_id uuid not null references profiles (id) on delete cascade,
  -- lower(google_email), or '' when Google didn't return one. One "Philoi" calendar per account.
  account_key text not null,
  calendar_id text not null check (char_length(calendar_id) between 1 and 1024),
  created_at timestamptz not null default now(),
  primary key (user_id, account_key)
);

alter table google_philoi_calendars enable row level security;
revoke all on google_philoi_calendars from public, anon, authenticated;
grant select, insert, update, delete on google_philoi_calendars to service_role;

drop function if exists my_google_calendar_can_write();
create function my_google_calendar_can_write()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((
    select string_to_array(gc.scopes, ' ') && array[
      'https://www.googleapis.com/auth/calendar.app.created',
      'https://www.googleapis.com/auth/calendar'
    ]::text[]
      from google_calendar_connections gc
     where gc.user_id = auth.uid()
  ), false);
$$;

revoke execute on function my_google_calendar_can_write() from public, anon;
grant execute on function my_google_calendar_can_write() to authenticated;

-- ─────────────────────────── assertions ───────────────────────────
do $assert$
begin
  if has_table_privilege('authenticated', 'public.google_philoi_calendars', 'select')
     or has_table_privilege('authenticated', 'public.google_philoi_calendars', 'insert')
     or has_table_privilege('anon', 'public.google_philoi_calendars', 'select') then
    raise exception '0320: google_philoi_calendars is client-accessible';
  end if;
  if not has_table_privilege('service_role', 'public.google_philoi_calendars', 'insert') then
    raise exception '0320: service_role must be able to write google_philoi_calendars';
  end if;
  if exists (select 1 from pg_policies where tablename = 'google_philoi_calendars') then
    raise exception '0320: google_philoi_calendars must have no policies';
  end if;
  if has_function_privilege('anon', 'public.my_google_calendar_can_write()', 'execute') then
    raise exception '0320: my_google_calendar_can_write is anon-callable';
  end if;
  if not has_function_privilege('authenticated', 'public.my_google_calendar_can_write()', 'execute') then
    raise exception '0320: my_google_calendar_can_write must be callable by authenticated';
  end if;
  -- No session in a migration: auth.uid() is null, so the answer must be a plain false, not null.
  if my_google_calendar_can_write() is distinct from false then
    raise exception '0320: my_google_calendar_can_write must be false without a caller';
  end if;
  -- 0318's guarantee still holds: the rsvp → Google event links are never client-reachable.
  if has_table_privilege('authenticated', 'public.club_event_calendar_links', 'select') then
    raise exception '0320: club_event_calendar_links became client-readable';
  end if;
end;
$assert$;
