// The calendar hand-off for members WITHOUT a Google write grant (CORE-1 §A.5): an .ics file for one
// club event, VEVENT + a 1-hour VALARM. No permission, no native module — iOS opens it in the in-app
// browser and offers "Add to Calendar". (Android uses Google's template URL, built in the app.)
//
// Two calls, because the thing that opens the .ics is a BROWSER and a browser has no Supabase JWT:
//
//   POST { event_id }       with the member's JWT → { path } — a short-lived signed path for an event
//                           the caller can see (checked through RLS, can_see_club_event). The app
//                           joins it to its own Supabase URL.
//   GET  ?id=&exp=&sig=     no auth header → text/calendar. Valid only with an unexpired HMAC over
//                           (id, exp), so the link can't be minted for an event the member couldn't
//                           see, and stops working after an hour.
//
// verify_jwt = false (supabase/config.toml) is what lets the GET through the gateway; the POST
// still verifies the caller itself, exactly as the other functions do.
//
// Signing key: EVENT_ICS_SIGNING_KEY if set (recommended: `openssl rand -base64 32`), otherwise the
// service role key, which never leaves the server and is only used as HMAC key material here.
//
// No undo and no auto-update in this mode — once the file is in their calendar, Philoi can't reach
// it. The app says so on the confirmation.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_TTL_S = 60 * 60;
const DEFAULT_LENGTH_MS = 2 * 60 * 60 * 1000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    if (req.method === 'GET') return await serveIcs(new URL(req.url));
    if (req.method === 'POST') return await signLink(req);
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Unknown error.' }, 500);
  }
});

async function signLink(req: Request): Promise<Response> {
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
  const id = typeof body?.event_id === 'string' && UUID.test(body.event_id) ? (body.event_id as string) : null;
  if (!id) return json({ error: 'Missing event_id.' }, 400);

  // Visible to THIS caller? club_events' RLS is can_see_club_event(id).
  const { data: visible } = await userClient.from('club_events').select('id').eq('id', id).maybeSingle();
  if (!visible) return json({ error: 'Event not found.' }, 404);

  const exp = Math.floor(Date.now() / 1000) + LINK_TTL_S;
  const sig = await sign(`${id}.${exp}`);
  return json({ path: `/functions/v1/event-ics?id=${id}&exp=${exp}&sig=${sig}` });
}

async function serveIcs(url: URL): Promise<Response> {
  const id = url.searchParams.get('id') ?? '';
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') ?? '';
  if (!UUID.test(id) || !Number.isFinite(exp) || !sig) return text('Bad link.', 400);
  if (exp < Math.floor(Date.now() / 1000)) return text('This link has expired. Open the event in Philoi again.', 410);
  if (!timingSafeEqual(sig, await sign(`${id}.${exp}`))) return text('Bad link.', 403);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data } = await admin
    .from('club_events')
    .select('id, title, blurb, starts_at, ends_at, location_text, status, updated_at, clubs(name), campus_places(name)')
    .eq('id', id)
    .maybeSingle();
  const event = data as unknown as {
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
  } | null;
  if (!event) return text('Event not found.', 404);
  if (event.status === 'cancelled') return text('This event was cancelled.', 410);

  const start = new Date(event.starts_at);
  const end = event.ends_at ? new Date(event.ends_at) : new Date(start.getTime() + DEFAULT_LENGTH_MS);
  const link = `https://philoi.app/e/${event.id}`;
  const location = event.campus_places?.name ?? event.location_text ?? null;
  const description = [event.clubs?.name ? `${event.clubs.name} on Philoi` : null, event.blurb, link].filter(Boolean).join('\n\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Philoi//Club events//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@philoi.app`,
    `DTSTAMP:${icsDate(new Date())}`,
    `LAST-MODIFIED:${icsDate(new Date(event.updated_at))}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${escapeText(event.title)}`,
    location ? `LOCATION:${escapeText(location)}` : null,
    `DESCRIPTION:${escapeText(description)}`,
    `URL:${link}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(event.title)}`,
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter((l): l is string => l !== null);

  return new Response(lines.map(fold).join('\r\n') + '\r\n', {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="philoi-event.ics"',
      'Cache-Control': 'private, no-store',
    },
  });
}

// ── iCalendar helpers (RFC 5545) ────────────────────────────────────────────────────────────

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Lines over 75 octets are folded with CRLF + space (§3.1), never splitting a UTF-8 sequence. */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + n > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

// ── signing ─────────────────────────────────────────────────────────────────────────────────

async function sign(message: string): Promise<string> {
  const secret = Deno.env.get('EVENT_ICS_SIGNING_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret) throw new Error('No signing key configured.');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' } });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
