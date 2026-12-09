import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

import type { FacultyKey } from './places-faculty';

// The CLUB side of 0318 (CORE-1 §C mock 14): the minimal event composer, the rounded audience
// estimate and the rounded reach card. Club admins only — every function here is refused by the
// server for anyone else. Faculty level only: there is no program-level option anywhere, and nothing
// here returns who saw, tapped or went. Numbers come back rounded (audience to 50, reach to 5) and
// null below 20.

type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;

const rpc = (fn: string, args: Record<string, unknown> = {}) => (supabase.rpc as unknown as UntypedRpc).call(supabase, fn, args);
const db = supabase as unknown as SupabaseClient;

export type ClubEventDraft = {
  clubId: string;
  title: string;
  startsAt: Date;
  endsAt: Date | null;
  blurb: string | null;
  placeId: string | null;
  locationText: string | null;
  /** null / empty = Everyone. */
  audienceFaculties: FacultyKey[] | null;
  /** Set to edit an existing event. */
  eventId?: string | null;
};

/** club_event_upsert → the event id. Throws the server's message (not an admin, past time, …). */
export async function upsertClubEvent(d: ClubEventDraft): Promise<string> {
  const { data, error } = await rpc('club_event_upsert', {
    p_club_id: d.clubId,
    p_title: d.title,
    p_starts_at: d.startsAt.toISOString(),
    p_ends_at: d.endsAt ? d.endsAt.toISOString() : null,
    p_blurb: d.blurb,
    p_place_id: d.placeId,
    p_location_text: d.locationText,
    p_audience_faculties: d.audienceFaculties && d.audienceFaculties.length > 0 ? d.audienceFaculties : null,
    p_event_id: d.eventId ?? null,
  });
  if (error) throw error;
  return data as string;
}

/** "About 1,200 students" — rounded to 50 by the server; null below 20 (or on any failure). */
export async function fetchClubAudienceEstimate(clubId: string, faculties: FacultyKey[] | null): Promise<number | null> {
  const { data, error } = await rpc('club_audience_estimate', {
    p_club_id: clubId,
    p_faculties: faculties && faculties.length > 0 ? faculties : null,
  });
  if (error) return null;
  return typeof data === 'number' ? data : null;
}

/** Each figure is rounded to the nearest 5 and null below 20. */
export type ClubEventReach = { views: number | null; taps: number | null; going: number | null };

export async function fetchClubEventReach(eventId: string): Promise<ClubEventReach | null> {
  const { data, error } = await rpc('club_post_reach', { p_post_id: eventId });
  if (error) return null;
  const row = (Array.isArray(data) ? data[0] : data) as Partial<ClubEventReach> | null;
  if (!row) return null;
  return { views: row.views ?? null, taps: row.taps ?? null, going: row.going ?? null };
}

export type ClubEventRow = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  status: 'published' | 'cancelled';
  audience_faculties: string[] | null;
  location_text: string | null;
  place_id: string | null;
};

/** The club's own events, newest first (club_events_read lets a club's admins see all of theirs). */
export async function fetchClubEvents(clubId: string, limit = 20): Promise<ClubEventRow[]> {
  const { data, error } = await db
    .from('club_events')
    .select('id, title, starts_at, ends_at, status, audience_faculties, location_text, place_id')
    .eq('club_id', clubId)
    .order('starts_at', { ascending: false })
    .limit(limit);
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return [];
    throw error;
  }
  return (data ?? []) as ClubEventRow[];
}
