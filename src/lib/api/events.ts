import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

import { getAddJoinedEvents } from '@/lib/calendar-prefs';
import { supabase } from '@/lib/supabase';

// CORE-1 §A — club events for students: what fits your week, one-tap join, Undo (migration 0318,
// edge functions events-fit-for-me / event-calendar / event-ics).
//
// Every integration is free. Nothing in here reads Philoi+ and nothing may.
//
// Resilience: the list and the detail fall back to the plain club_events_upcoming RPC (fit: null)
// when events-fit-for-me can't be reached, so Events still works with the calendar side down.

export type EventFit = {
  fit: 'fits' | 'tight' | 'clash';
  gap_before_min: number | null;
  gap_after_min: number | null;
  gap_from: string | null;
  gap_to: string | null;
  /** The caller's own calendar item it clashes with. Only ever returned to the caller. */
  clash_title: string | null;
  prev_title: string | null;
  prev_end: string | null;
  next_title: string | null;
  next_start: string | null;
};

export type ClubEvent = {
  id: string;
  club_id: string;
  club_name: string;
  club_logo_url: string | null;
  club_verified: boolean;
  title: string;
  blurb: string | null;
  starts_at: string;
  ends_at: string | null;
  place_id: string | null;
  place_name: string | null;
  location_text: string | null;
  going_count: number;
  friends_going: number;
  i_am_going: boolean;
  /** The caller's own faculty, set only when the event is faculty-targeted. */
  shown_for_faculty: string | null;
};

export type ClubEventWithFit = ClubEvent & { fit: EventFit | null };

export type EventsWithFit = {
  /** True when the caller's Google Calendar was read for this answer. */
  calendarConnected: boolean;
  events: ClubEventWithFit[];
};

const DEFAULT_LENGTH_MS = 2 * 60 * 60 * 1000;

export function eventEnd(e: Pick<ClubEvent, 'starts_at' | 'ends_at'>): Date {
  return e.ends_at ? new Date(e.ends_at) : new Date(Date.parse(e.starts_at) + DEFAULT_LENGTH_MS);
}

export function eventPlace(e: Pick<ClubEvent, 'place_name' | 'location_text'>): string | null {
  return e.place_name ?? e.location_text ?? null;
}

/** This week's events the caller can see, each with its fit against their own calendar. */
export async function fetchEventsWithFit(opts: { includeFit: boolean; from?: Date; to?: Date }): Promise<EventsWithFit> {
  const from = opts.from ?? new Date();
  const to = opts.to ?? new Date(from.getTime() + 7 * 86_400_000);
  try {
    const { data, error } = await supabase.functions.invoke('events-fit-for-me', {
      body: { from: from.toISOString(), to: to.toISOString(), include_fit: opts.includeFit },
    });
    if (error) throw error;
    return { calendarConnected: Boolean(data?.connected), events: (data?.events ?? []) as ClubEventWithFit[] };
  } catch {
    const { data, error } = await supabase.rpc('club_events_upcoming', { p_from: from.toISOString(), p_to: to.toISOString() });
    if (error) throw error;
    return { calendarConnected: false, events: (data ?? []).map((e) => ({ ...e, fit: null })) };
  }
}

/** One event (the detail screen, which is also the 'club_event_moved' push target). */
export async function fetchEventWithFit(eventId: string, includeFit: boolean): Promise<{ event: ClubEventWithFit | null; calendarConnected: boolean }> {
  try {
    const { data, error } = await supabase.functions.invoke('events-fit-for-me', {
      body: { event_id: eventId, include_fit: includeFit },
    });
    if (error) throw error;
    const event = ((data?.events ?? []) as ClubEventWithFit[]).find((e) => e.id === eventId) ?? null;
    return { event, calendarConnected: Boolean(data?.connected) };
  } catch {
    // Without the function: the RPC's furthest reach is 31 days out.
    const now = new Date();
    const { data, error } = await supabase.rpc('club_events_upcoming', {
      p_from: now.toISOString(),
      p_to: new Date(now.getTime() + 31 * 86_400_000).toISOString(),
    });
    if (error) throw error;
    const row = (data ?? []).find((e) => e.id === eventId);
    return { event: row ? { ...row, fit: null } : null, calendarConnected: false };
  }
}

/** "Just going" (and the hand-off path's RSVP). Returns the new going count. */
export async function setGoing(eventId: string, going: boolean): Promise<number> {
  const { data, error } = await supabase.rpc('club_event_set_going', { p_event_id: eventId, p_going: going });
  if (error) throw error;
  return data ?? 0;
}

export function markEventSeen(eventId: string, kind: 'view' | 'tap'): void {
  supabase.rpc('club_event_seen', { p_event_id: eventId, p_kind: kind }).then(
    () => {},
    () => {}
  );
}

export type JoinResult =
  /** RSVP'd and written into the member's "Philoi" Google calendar. Undo removes both. */
  | { mode: 'google'; goingCount: number; htmlLink: string | null }
  /** RSVP'd; the calendar was handed off (.ics / Google template). No undo of the calendar side. */
  | { mode: 'handoff'; goingCount: number };

/**
 * "Going + add to calendar". Writes to Google only when the member's grant includes the write scope
 * AND their "Add events I join" switch is on (lib/calendar-prefs); otherwise RSVPs and opens the
 * hand-off. Never RSVPs anyone without this tap.
 */
export async function joinAndAddToCalendar(event: ClubEvent): Promise<JoinResult> {
  if (await getAddJoinedEvents()) {
    const { data, error } = await supabase.functions.invoke('event-calendar', {
      body: { action: 'join', event_id: event.id, time_zone: deviceTimeZone() },
    });
    if (!error && data?.going) {
      if (data.calendar === 'added') return { mode: 'google', goingCount: data.going_count ?? event.going_count + 1, htmlLink: data.html_link ?? null };
      // RSVP stands; the Google side couldn't be written (no write scope, not connected, or a
      // Google failure) — hand off instead so "add to calendar" still happens.
      await openCalendarHandoff(event);
      return { mode: 'handoff', goingCount: data.going_count ?? event.going_count + 1 };
    }
    // The function itself is unreachable (not deployed yet / offline): fall through to the
    // RSVP + hand-off path below rather than failing the tap.
  }
  const goingCount = await setGoing(event.id, true);
  await openCalendarHandoff(event);
  return { mode: 'handoff', goingCount };
}

/**
 * Undo / Not going. Goes through event-calendar so the Google event is deleted BEFORE the RSVP (and
 * with it the link row) goes. Falls back to the plain RPC only when the function can't be reached
 * at all — a function that answered with an error (Google refused the delete) is surfaced instead,
 * so a retry can still find the event.
 */
export async function leaveEvent(eventId: string): Promise<{ goingCount: number; calendar: 'none' | 'removed' | 'left_behind' }> {
  const { data, error } = await supabase.functions.invoke('event-calendar', { body: { action: 'leave', event_id: eventId } });
  if (!error && data && data.going === false) {
    return { goingCount: data.going_count ?? 0, calendar: data.calendar ?? 'none' };
  }
  const status = (error as { context?: { status?: number } } | null)?.context?.status;
  if (typeof status === 'number' && status !== 404) {
    throw new Error('Couldn’t remove it from your calendar. Try again in a moment.');
  }
  return { goingCount: await setGoing(eventId, false), calendar: 'none' };
}

/**
 * Re-writes the caller's Philoi-calendar copies of events a club has since moved. Called when the
 * detail opens (the 'club_event_moved' push lands there) and when Events loads. Best effort.
 * `linked` says whether Philoi is keeping this event's calendar entry up to date for them.
 */
export async function syncEventCalendar(eventId?: string): Promise<{ linked: boolean; updated: number }> {
  try {
    const { data, error } = await supabase.functions.invoke('event-calendar', { body: { action: 'sync', event_id: eventId } });
    if (error) throw error;
    return { linked: Boolean(data?.linked), updated: Number(data?.updated ?? 0) };
  } catch {
    return { linked: false, updated: 0 };
  }
}

// ── hand-off (no Google write grant) ───────────────────────────────────────────────────────

const SUPABASE_URL: string = (Constants.expoConfig?.extra?.supabaseUrl as string | undefined) ?? '';

/**
 * iOS: the signed .ics from event-ics in the in-app browser ("Add to Calendar").
 * Android: Google Calendar's template URL — the Calendar app takes it if installed, the browser
 * otherwise. No permission and no native module either way.
 */
export async function openCalendarHandoff(event: ClubEvent): Promise<void> {
  if (Platform.OS === 'ios') {
    const url = await signedIcsUrl(event.id);
    if (url) {
      await WebBrowser.openBrowserAsync(url);
      return;
    }
  }
  await Linking.openURL(googleTemplateUrl(event));
}

async function signedIcsUrl(eventId: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke('event-ics', { body: { event_id: eventId } });
    if (error || typeof data?.path !== 'string' || !SUPABASE_URL) return null;
    return `${SUPABASE_URL.replace(/\/$/, '')}${data.path}`;
  } catch {
    return null;
  }
}

export function googleTemplateUrl(event: ClubEvent): string {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const link = `https://philoi.app/e/${event.id}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${fmt(new Date(event.starts_at))}/${fmt(eventEnd(event))}`,
    details: [`${event.club_name} on Philoi`, event.blurb, link].filter(Boolean).join('\n\n'),
  });
  const place = eventPlace(event);
  if (place) params.set('location', place);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

// ── formatting ─────────────────────────────────────────────────────────────────────────────

export function formatTime(d: Date): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}` : `${h12}:${String(m).padStart(2, '0')}`;
}

function meridiem(d: Date): string {
  return d.getHours() < 12 ? 'am' : 'pm';
}

/** "7–9pm", "11am–1pm", "7pm" */
export function formatRange(start: Date, end: Date | null): string {
  if (!end) return `${formatTime(start)}${meridiem(start)}`;
  const same = meridiem(start) === meridiem(end);
  return `${formatTime(start)}${same ? '' : meridiem(start)}–${formatTime(end)}${meridiem(end)}`;
}

export function sameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** "Free 6:30–10pm", "Free from 6:30pm", "Free until 10pm", "Free all day" — clipped to the event's own day. */
export function freeLabel(event: ClubEvent, fit: EventFit): string {
  const start = new Date(event.starts_at);
  const from = fit.gap_from && sameLocalDay(new Date(fit.gap_from), start) ? new Date(fit.gap_from) : null;
  const to = fit.gap_to && sameLocalDay(new Date(fit.gap_to), start) ? new Date(fit.gap_to) : null;
  if (from && to) return `Free ${formatRange(from, to)}`;
  if (from) return `Free from ${formatTime(from)}${meridiem(from)}`;
  if (to) return `Free until ${formatTime(to)}${meridiem(to)}`;
  return 'Free all day';
}

/** The one-line fit tag under a card (mock 15). */
export function fitTag(fit: EventFit): string {
  if (fit.fit === 'clash') return fit.clash_title ? `Clashes with ${fit.clash_title}` : 'Clashes with your calendar';
  if (fit.fit === 'tight') {
    const before = fit.gap_before_min !== null && fit.gap_before_min < 15;
    if (before && fit.prev_title && fit.prev_end) {
      const t = new Date(fit.prev_end);
      return `Tight: ${fit.prev_title} ends ${formatTime(t)}`;
    }
    if (fit.next_title && fit.next_start) {
      const t = new Date(fit.next_start);
      return `Tight: ${fit.next_title} at ${formatTime(t)}`;
    }
    return 'Tight: less than 15 min between';
  }
  return 'Fits your free time';
}
