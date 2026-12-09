// Google Calendar WRITE (CORE-1 §A.4) — the member's own "Philoi" calendar, and the events Philoi puts
// in it when they tap "Going + add to calendar".
//
// Scope: `calendar.app.created` (see GOOGLE_CALENDAR_WRITE_SCOPE in gcal.ts). Under it Philoi can make
// a secondary calendar and manage events ONLY inside calendars it created. It cannot see, move or
// delete anything else in the member's account — every request below names the Philoi calendar id
// explicitly, and Google would refuse any other.
//
// What is stored, all server-side (service role only, no client grant):
//   google_philoi_calendars       (user, Google account) → the "Philoi" calendar id   (0320)
//   club_event_calendar_links     (event, user) → the Google event id we created      (0318)
// Neither holds anything READ from the member's calendar.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { GoogleGrantRevokedError, forgetConnection, grantCoversCalendarWrite, refreshAccessToken } from './gcal.ts';
import { decryptSecret } from './token-crypto.ts';

const API = 'https://www.googleapis.com/calendar/v3';

export type WriteAccess =
  | { ok: true; accessToken: string; accountKey: string }
  | { ok: false; reason: 'not_connected' | 'no_write_scope' | 'revoked' };

/** A fresh access token for the member, if their grant includes the write scope. Never throws for
 * the expected "can't write" cases — those come back as a reason the client turns into the
 * .ics / template fallback. */
export async function getWriteAccess(admin: SupabaseClient, userId: string): Promise<WriteAccess> {
  const { data: connection } = await admin
    .from('google_calendar_connections')
    .select('refresh_token_encrypted, scopes, google_email')
    .eq('user_id', userId)
    .maybeSingle();
  if (!connection) return { ok: false, reason: 'not_connected' };
  if (!grantCoversCalendarWrite(connection.scopes)) return { ok: false, reason: 'no_write_scope' };
  try {
    const accessToken = await refreshAccessToken(await decryptSecret(connection.refresh_token_encrypted));
    return { ok: true, accessToken, accountKey: (connection.google_email ?? '').toLowerCase() };
  } catch (e) {
    if (e instanceof GoogleGrantRevokedError) {
      await forgetConnection(admin, userId);
      return { ok: false, reason: 'revoked' };
    }
    throw e;
  }
}

export class GoogleWriteError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function google(accessToken: string, method: string, path: string, body?: unknown): Promise<Response> {
  return await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/**
 * The member's "Philoi" calendar id, creating it the first time. `forceNew` is for when Google says
 * the stored id is gone (the member deleted the calendar, or the id belongs to an account they
 * switched away from) — the stale row is replaced.
 *
 * Two joins racing on a first-ever write could each create a calendar; the insert below is
 * conditional on the primary key, and the loser deletes the calendar it just made and uses the
 * winner's, so the member never ends up with two "Philoi" calendars.
 */
export async function ensurePhiloiCalendar(
  admin: SupabaseClient,
  userId: string,
  access: { accessToken: string; accountKey: string },
  timeZone: string,
  forceNew = false
): Promise<string> {
  if (!forceNew) {
    const { data } = await admin
      .from('google_philoi_calendars')
      .select('calendar_id')
      .eq('user_id', userId)
      .eq('account_key', access.accountKey)
      .maybeSingle();
    if (data?.calendar_id) return data.calendar_id as string;
  } else {
    await admin.from('google_philoi_calendars').delete().eq('user_id', userId).eq('account_key', access.accountKey);
  }

  const res = await google(access.accessToken, 'POST', '/calendars', {
    summary: 'Philoi',
    description: 'Club events you joined in Philoi. Philoi only ever writes to this calendar.',
    timeZone,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body?.id !== 'string') {
    throw new GoogleWriteError(`Couldn't create the Philoi calendar (${res.status}).`, res.status);
  }
  const created = body.id as string;

  const { error } = await admin
    .from('google_philoi_calendars')
    .insert({ user_id: userId, account_key: access.accountKey, calendar_id: created });
  if (error) {
    // Lost the race (23505): use the calendar the other request stored, drop ours.
    const { data: winner } = await admin
      .from('google_philoi_calendars')
      .select('calendar_id')
      .eq('user_id', userId)
      .eq('account_key', access.accountKey)
      .maybeSingle();
    if (winner?.calendar_id) {
      await google(access.accessToken, 'DELETE', `/calendars/${encodeURIComponent(created)}`).catch(() => null);
      return winner.calendar_id as string;
    }
    throw new Error(`Couldn't record the Philoi calendar: ${error.message}`);
  }
  return created;
}

export type PhiloiEventInput = {
  eventId: string;
  title: string;
  clubName: string | null;
  blurb: string | null;
  startsAt: string;
  endsAt: string;
  location: string | null;
};

export function eventLink(eventId: string): string {
  return `https://philoi.app/e/${eventId}`;
}

function eventBody(input: PhiloiEventInput) {
  const link = eventLink(input.eventId);
  const description = [input.clubName ? `${input.clubName} on Philoi` : null, input.blurb, link]
    .filter(Boolean)
    .join('\n\n');
  return {
    summary: input.title,
    location: input.location ?? undefined,
    description,
    start: { dateTime: new Date(input.startsAt).toISOString() },
    end: { dateTime: new Date(input.endsAt).toISOString() },
    // One popup an hour before (mock 17), and nothing from the member's own defaults.
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 60 }] },
    source: { title: 'Philoi', url: link },
  };
}

/** Inserts the event. Returns Google's event id and its web link ("Open in calendar"). A 404/403 on
 * the calendar is surfaced as GoogleWriteError so the caller can recreate the calendar once. */
export async function insertPhiloiEvent(
  accessToken: string,
  calendarId: string,
  input: PhiloiEventInput
): Promise<{ googleEventId: string; htmlLink: string | null }> {
  const res = await google(accessToken, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, eventBody(input));
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body?.id !== 'string') {
    throw new GoogleWriteError(`Couldn't add the event (${res.status}).`, res.status);
  }
  return { googleEventId: body.id, htmlLink: typeof body.htmlLink === 'string' ? body.htmlLink : null };
}

/** Rewrites time / place / title after a club edit. Returns false when the Google event is gone. */
export async function patchPhiloiEvent(
  accessToken: string,
  calendarId: string,
  googleEventId: string,
  input: PhiloiEventInput
): Promise<boolean> {
  const res = await google(
    accessToken,
    'PATCH',
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleEventId)}`,
    eventBody(input)
  );
  if (res.status === 404 || res.status === 410) return false;
  if (!res.ok) throw new GoogleWriteError(`Couldn't update the event (${res.status}).`, res.status);
  return true;
}

/** Deletes it. Already gone (404/410) is success — that is the end state we wanted. */
export async function deletePhiloiEvent(accessToken: string, calendarId: string, googleEventId: string): Promise<void> {
  const res = await google(
    accessToken,
    'DELETE',
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleEventId)}`
  );
  if (res.ok || res.status === 404 || res.status === 410) return;
  throw new GoogleWriteError(`Couldn't remove the event (${res.status}).`, res.status);
}

/** Validates an IANA zone from the client; falls back to the pilot campus's zone. */
export function safeTimeZone(value: unknown): string {
  if (typeof value === 'string' && value.length <= 64) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return value;
    } catch {
      // fall through
    }
  }
  return 'America/Toronto';
}
