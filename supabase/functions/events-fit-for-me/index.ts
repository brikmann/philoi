// events_fit_for_me (CORE-1 §A.1, mocks 15–16 and 22): this week's club events the caller can see,
// each tagged with how it fits the caller's OWN Google Calendar.
//
//   POST { from?, to?, event_id?, include_fit? }  (member JWT only — there is no service-role path and
//                                                  no user id parameter, so it can only ever describe
//                                                  the caller's own calendar to the caller)
//   → { connected, reason, events: [ ...club_events_upcoming row, fit: Fit | null ] }
//
// Events come from club_events_upcoming() called AS THE CALLER (their JWT), so campus, club
// verification, faculty targeting and opt-out are all the database's call, not this function's.
//
// THE CALENDAR SIDE STORES NOTHING NEW. Busy blocks come from _shared/gcal.ts getCalendarWindow(),
// which is the existing read path — and which, to be precise, keeps the fetched window in its
// 10-minute google_calendar_window_cache row (migration 0105, service-role only) and bumps the
// connection's fetch counter. This function adds no table, no row and no log line with calendar
// content in it; clash/neighbour titles exist only in this response, to this caller. Clubs, friends
// and Venue Insights never see any of it. No calendar connected → `fit: null` on every event.

import { createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';
import { type CalendarEvent, DEFAULT_WINDOW_DAYS, getCalendarWindow } from '../_shared/gcal.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LENGTH_MS = 2 * 60 * 60 * 1000;
/** "Tight": under this many minutes between the event and the nearest busy block (CORE-1 §A.1). */
const TIGHT_MINUTES = 15;
/** How far either side of an event a neighbouring calendar item is still worth naming ("Your ECON
 * 120 lecture ends at 5:20"). Past this the gap is effectively "the rest of the day". */
const NEIGHBOUR_HORIZON_MS = 12 * 60 * 60 * 1000;

type UpcomingRow = {
  id: string;
  starts_at: string;
  ends_at: string | null;
  [key: string]: unknown;
};

type Fit = {
  fit: 'fits' | 'tight' | 'clash';
  /** Minutes free before / after the event, up to the nearest busy item (null = none within 12h). */
  gap_before_min: number | null;
  gap_after_min: number | null;
  /** The free run the event sits in ("Free 6:30–10pm"): previous busy end → next busy start. Null
   * ends mean nothing on that side within 12 hours. Null for a clash. */
  gap_from: string | null;
  gap_to: string | null;
  /** The first calendar item it overlaps. Only ever sent to the calendar's owner. */
  clash_title: string | null;
  /** The nearest items either side, for the detail card's explanation. Owner-only, same as above. */
  prev_title: string | null;
  prev_end: string | null;
  next_title: string | null;
  next_start: string | null;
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
    const now = new Date();
    const eventId = typeof body?.event_id === 'string' && UUID.test(body.event_id) ? (body.event_id as string) : null;

    // One event (the detail screen / push target): find its time through RLS (can_see_club_event),
    // then ask club_events_upcoming for exactly that slot so the row shape is the same as the list's.
    let from = parseDate(body?.from) ?? now;
    let to = parseDate(body?.to) ?? new Date(from.getTime() + 7 * DAY_MS);
    if (eventId) {
      const { data: one } = await userClient.from('club_events').select('starts_at').eq('id', eventId).maybeSingle();
      if (!one) return json({ connected: false, reason: null, events: [] });
      from = now;
      to = new Date(Date.parse(one.starts_at as string) + 1000);
    }

    const { data: rows, error: rowsError } = await userClient.rpc('club_events_upcoming', {
      p_from: from.toISOString(),
      p_to: to.toISOString(),
    });
    if (rowsError) return json({ error: rowsError.message }, 400);
    let events = (rows ?? []) as UpcomingRow[];
    if (eventId) events = events.filter((e) => e.id === eventId);

    // "Show what fits my week" off, or nothing to match: don't touch the calendar at all.
    if (body?.include_fit === false || events.length === 0) {
      return json({ connected: false, reason: body?.include_fit === false ? 'off' : null, events: events.map((e) => ({ ...e, fit: null })) });
    }

    const span = eventSpan(events);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    // Same shape of window the coach asks for (now → +21 days, widened only if an event runs past
    // it), so the two share getCalendarWindow's single cache row instead of evicting each other and
    // spending the member's 20-fetches-an-hour budget twice.
    const window = await getCalendarWindow(admin, user.id, {
      from: now,
      to: new Date(Math.max(now.getTime() + DEFAULT_WINDOW_DAYS * DAY_MS, span.end + NEIGHBOUR_HORIZON_MS)),
      now,
    });

    if (!window.connected) {
      return json({ connected: false, reason: window.reason, events: events.map((e) => ({ ...e, fit: null })) });
    }

    const busy = window.events
      .filter((e) => e.busy)
      .map((e) => ({ title: e.title, start: Date.parse(e.start), end: Date.parse(e.end) }))
      .filter((b) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start);

    return json({
      connected: true,
      reason: null,
      time_zone: window.timeZone,
      events: events.map((e) => ({ ...e, fit: fitFor(e, busy) })),
    });
  } catch (e) {
    // Never echo calendar content into an error; the message is ours or Supabase's.
    return json({ error: e instanceof Error ? e.message : 'Unknown error.' }, 500);
  }
});

type Busy = { title: CalendarEvent['title']; start: number; end: number };

function fitFor(event: { starts_at: string; ends_at: string | null }, busy: Busy[]): Fit {
  const start = Date.parse(event.starts_at);
  const end = event.ends_at ? Date.parse(event.ends_at) : start + DEFAULT_LENGTH_MS;

  const clash = busy.filter((b) => b.start < end && b.end > start).sort((a, b) => a.start - b.start)[0] ?? null;

  const prev =
    busy
      .filter((b) => b.end <= start && start - b.end <= NEIGHBOUR_HORIZON_MS)
      .sort((a, b) => b.end - a.end)[0] ?? null;
  const next =
    busy
      .filter((b) => b.start >= end && b.start - end <= NEIGHBOUR_HORIZON_MS)
      .sort((a, b) => a.start - b.start)[0] ?? null;

  const before = prev ? Math.round((start - prev.end) / 60000) : null;
  const after = next ? Math.round((next.start - end) / 60000) : null;

  const fit: Fit['fit'] = clash
    ? 'clash'
    : (before !== null && before < TIGHT_MINUTES) || (after !== null && after < TIGHT_MINUTES)
      ? 'tight'
      : 'fits';

  return {
    fit,
    gap_before_min: clash ? null : before,
    gap_after_min: clash ? null : after,
    gap_from: clash ? null : prev ? new Date(prev.end).toISOString() : null,
    gap_to: clash ? null : next ? new Date(next.start).toISOString() : null,
    clash_title: clash?.title ?? null,
    prev_title: prev?.title ?? null,
    prev_end: prev ? new Date(prev.end).toISOString() : null,
    next_title: next?.title ?? null,
    next_start: next ? new Date(next.start).toISOString() : null,
  };
}

function eventSpan(events: UpcomingRow[]): { start: number; end: number } {
  let start = Infinity;
  let end = -Infinity;
  for (const e of events) {
    const s = Date.parse(e.starts_at);
    const t = e.ends_at ? Date.parse(e.ends_at) : s + DEFAULT_LENGTH_MS;
    if (s < start) start = s;
    if (t > end) end = t;
  }
  return { start, end };
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
