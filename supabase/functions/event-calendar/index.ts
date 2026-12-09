// "Going + add to calendar", Undo, and keeping it right when a club moves the time (CORE-1 §A.4–6,
// mocks 16–17). The member's JWT only — every action is on the caller's own RSVP.
//
//   { action: 'join',  event_id, time_zone? }  RSVP (as the caller, via club_event_set_going) and add
//                                              the event to their "Philoi" Google calendar. If they
//                                              have no write grant the RSVP still stands and the
//                                              answer says `calendar: 'unavailable'`, which the app
//                                              turns into the .ics / template hand-off (event-ics).
//   { action: 'leave', event_id }              Delete the Google event FIRST, then un-RSVP (0318's
//                                              contract: the link row cascades with the RSVP). Undo
//                                              and "Not going" are both this.
//   { action: 'sync',  event_id? }             Re-write any of the caller's Philoi-calendar events
//                                              whose club event changed since we wrote it.
//
// WHY TIME CHANGES ARE SYNCED HERE, NOT FROM THE PUSH. club_event_upsert (0318) already pushes
// 'club_event_moved' to everyone Going, routed to /event/[id]. A DB trigger can't call Google (it
// would need the member's decrypted refresh token inside Postgres), and a server fan-out over every
// Going member on each edit is a new job with its own failure modes. Instead the app calls `sync`
// when the event detail opens (the push target) and when the Events screen loads; it costs one
// indexed read and touches Google only for links that are actually stale. The trade-off: a member
// who never opens Philoi after the move keeps the old time in Google until they do — the push they
// got says the new time either way.
//
// Never: RSVP without the tap that called this, write to any calendar but "Philoi", or tell anyone
// but the caller anything. Clubs see the same rounded going count whether or not this ran.
import { type SupabaseClient, createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';
import {
  type PhiloiEventInput,
  GoogleWriteError,
  deletePhiloiEvent,
  ensurePhiloiCalendar,
  getWriteAccess,
  insertPhiloiEvent,
  patchPhiloiEvent,
  safeTimeZone,
} from '../_shared/gcal-write.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_LENGTH_MS = 2 * 60 * 60 * 1000;

type EventRow = {
  id: string;
  title: string;
  blurb: string | null;
  starts_at: string;
  ends_at: string | null;
  location_text: string | null;
  status: string;
  updated_at: string;
  clubs: { name: string } | null;
  campus_places: { name: string } | null;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Missing Authorization header.' }, 401);

    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: 'Not authenticated.' }, 401);

    const body = await req.json().catch(() => ({}));
    const action = body?.action;
    const eventId = typeof body?.event_id === 'string' && UUID.test(body.event_id) ? (body.event_id as string) : null;
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    if (action === 'join') {
      if (!eventId) return json({ error: 'Missing event_id.' }, 400);
      return await join(userClient, admin, user.id, eventId, safeTimeZone(body?.time_zone));
    }
    if (action === 'leave') {
      if (!eventId) return json({ error: 'Missing event_id.' }, 400);
      return await leave(userClient, admin, user.id, eventId);
    }
    if (action === 'sync') return await sync(admin, user.id, eventId);
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Unknown error.' }, 500);
  }
});

// ── join ────────────────────────────────────────────────────────────────────────────────────

async function join(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  eventId: string,
  timeZone: string
): Promise<Response> {
  // The RSVP goes through the same RPC "Just going" uses, AS THE CALLER — so can_see_club_event and
  // the published check are enforced by the database, not re-implemented here.
  const { data: goingCount, error: rsvpError } = await userClient.rpc('club_event_set_going', {
    p_event_id: eventId,
    p_going: true,
  });
  if (rsvpError) return json({ error: rsvpError.message }, 400);

  const event = await loadEvent(admin, eventId);
  if (!event) return json({ going: true, going_count: goingCount, calendar: 'failed' });

  const access = await getWriteAccess(admin, userId);
  if (!access.ok) return json({ going: true, going_count: goingCount, calendar: 'unavailable', reason: access.reason });

  const input = toInput(event);
  try {
    const { data: existing } = await admin
      .from('club_event_calendar_links')
      .select('google_event_id')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .maybeSingle();

    let calendarId = await ensurePhiloiCalendar(admin, userId, access, timeZone);

    // Already added (a double tap, or join after a failed undo): rewrite it rather than duplicate.
    if (existing?.google_event_id) {
      const still = await patchPhiloiEvent(access.accessToken, calendarId, existing.google_event_id, input).catch(() => false);
      if (still) {
        await admin
          .from('club_event_calendar_links')
          .update({ updated_at: new Date().toISOString() })
          .eq('event_id', eventId)
          .eq('user_id', userId);
        return json({ going: true, going_count: goingCount, calendar: 'added', html_link: null });
      }
    }

    let inserted;
    try {
      inserted = await insertPhiloiEvent(access.accessToken, calendarId, input);
    } catch (e) {
      // The stored calendar is gone (deleted by the member, or it belongs to a Google account they
      // switched away from). Make a fresh one, once.
      if (!(e instanceof GoogleWriteError) || (e.status !== 404 && e.status !== 403)) throw e;
      calendarId = await ensurePhiloiCalendar(admin, userId, access, timeZone, true);
      inserted = await insertPhiloiEvent(access.accessToken, calendarId, input);
    }

    const { error: linkError } = await admin.from('club_event_calendar_links').upsert({
      event_id: eventId,
      user_id: userId,
      google_event_id: inserted.googleEventId,
      updated_at: new Date().toISOString(),
    });
    if (linkError) {
      // Without the link, Undo couldn't find the event — so don't leave one behind.
      await deletePhiloiEvent(access.accessToken, calendarId, inserted.googleEventId).catch(() => null);
      return json({ going: true, going_count: goingCount, calendar: 'failed' });
    }

    return json({ going: true, going_count: goingCount, calendar: 'added', html_link: inserted.htmlLink });
  } catch (e) {
    console.error('[event-calendar] join write failed', e instanceof Error ? e.message : e);
    return json({ going: true, going_count: goingCount, calendar: 'failed' });
  }
}

// ── leave (Undo / Not going) ────────────────────────────────────────────────────────────────

async function leave(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  eventId: string
): Promise<Response> {
  const { data: link } = await admin
    .from('club_event_calendar_links')
    .select('google_event_id')
    .eq('event_id', eventId)
    .eq('user_id', userId)
    .maybeSingle();

  let calendar: 'none' | 'removed' | 'left_behind' = 'none';
  if (link?.google_event_id) {
    const access = await getWriteAccess(admin, userId);
    if (access.ok) {
      const calendarId = await currentCalendarId(admin, userId, access.accountKey);
      if (calendarId) {
        try {
          await deletePhiloiEvent(access.accessToken, calendarId, link.google_event_id);
          calendar = 'removed';
        } catch (e) {
          // A transient Google failure: keep the RSVP (and so the link) so a retry can still find the
          // event. Un-going now would orphan it in their calendar with nothing pointing at it.
          console.error('[event-calendar] delete failed', e instanceof Error ? e.message : e);
          return json({ error: 'Couldn’t remove it from your calendar. Try again in a moment.' }, 502);
        }
      } else {
        calendar = 'left_behind';
      }
    } else {
      // Disconnected or write access withdrawn since: Philoi can no longer reach that calendar.
      calendar = 'left_behind';
    }
  }

  const { data: goingCount, error } = await userClient.rpc('club_event_set_going', { p_event_id: eventId, p_going: false });
  if (error) return json({ error: error.message }, 400);
  return json({ going: false, going_count: goingCount, calendar });
}

// ── sync (club moved the time) ──────────────────────────────────────────────────────────────

async function sync(admin: SupabaseClient, userId: string, eventId: string | null): Promise<Response> {
  let query = admin.from('club_event_calendar_links').select('event_id, google_event_id, updated_at').eq('user_id', userId);
  if (eventId) query = query.eq('event_id', eventId);
  const { data: links } = await query.limit(200);
  const rows = (links ?? []) as { event_id: string; google_event_id: string; updated_at: string }[];
  if (rows.length === 0) return json({ linked: false, updated: 0 });

  const { data: events } = await admin
    .from('club_events')
    .select('id, title, blurb, starts_at, ends_at, location_text, status, updated_at, clubs(name), campus_places(name)')
    .in(
      'id',
      rows.map((r) => r.event_id)
    );
  const byId = new Map(((events ?? []) as unknown as EventRow[]).map((e) => [e.id, e]));
  const stale = rows.filter((r) => {
    const e = byId.get(r.event_id);
    return e && Date.parse(e.updated_at) > Date.parse(r.updated_at);
  });
  if (stale.length === 0) return json({ linked: true, updated: 0 });

  const access = await getWriteAccess(admin, userId);
  if (!access.ok) return json({ linked: true, updated: 0, reason: access.reason });
  const calendarId = await currentCalendarId(admin, userId, access.accountKey);
  if (!calendarId) return json({ linked: true, updated: 0, reason: 'no_calendar' });

  let updated = 0;
  for (const link of stale) {
    const event = byId.get(link.event_id)!;
    try {
      if (event.status === 'cancelled') {
        await deletePhiloiEvent(access.accessToken, calendarId, link.google_event_id);
        await admin.from('club_event_calendar_links').delete().eq('event_id', link.event_id).eq('user_id', userId);
      } else {
        const still = await patchPhiloiEvent(access.accessToken, calendarId, link.google_event_id, toInput(event));
        if (still) {
          await admin
            .from('club_event_calendar_links')
            .update({ updated_at: new Date().toISOString() })
            .eq('event_id', link.event_id)
            .eq('user_id', userId);
        } else {
          // The member deleted it from Google themselves; stop tracking it.
          await admin.from('club_event_calendar_links').delete().eq('event_id', link.event_id).eq('user_id', userId);
        }
      }
      updated += 1;
    } catch (e) {
      console.error('[event-calendar] sync failed for one event', e instanceof Error ? e.message : e);
    }
  }
  return json({ linked: true, updated });
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────

async function loadEvent(admin: SupabaseClient, eventId: string): Promise<EventRow | null> {
  const { data } = await admin
    .from('club_events')
    .select('id, title, blurb, starts_at, ends_at, location_text, status, updated_at, clubs(name), campus_places(name)')
    .eq('id', eventId)
    .maybeSingle();
  return (data as unknown as EventRow | null) ?? null;
}

async function currentCalendarId(admin: SupabaseClient, userId: string, accountKey: string): Promise<string | null> {
  const { data } = await admin
    .from('google_philoi_calendars')
    .select('calendar_id')
    .eq('user_id', userId)
    .eq('account_key', accountKey)
    .maybeSingle();
  return (data?.calendar_id as string | undefined) ?? null;
}

function toInput(event: EventRow): PhiloiEventInput {
  const endsAt = event.ends_at ?? new Date(Date.parse(event.starts_at) + DEFAULT_LENGTH_MS).toISOString();
  return {
    eventId: event.id,
    title: event.title,
    clubName: event.clubs?.name ?? null,
    blurb: event.blurb,
    startsAt: event.starts_at,
    endsAt,
    location: event.campus_places?.name ?? event.location_text ?? null,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
