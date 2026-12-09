import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

// CORE-1 §C (migrations 0317 + 0318): places "usually busy", faculty-targeted club events and the two
// privacy switches. Student-facing only. NOTHING here sells or exports data, and every read is the
// caller's own (or a 0–3 level for a place, never a count).
//
// The generated types don't know these functions yet, so every call goes through the untyped rpc
// (same pattern as name-accents.ts). Before 0317/0318 are on a database, reads come back empty and
// the surfaces they feed hide themselves.

type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;

const rpc = (fn: string, args: Record<string, unknown> = {}) => (supabase.rpc as unknown as UntypedRpc).call(supabase, fn, args);
const db = supabase as unknown as SupabaseClient;

function isMissingServer(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883' || error?.code === '42P01' || error?.code === 'PGRST205';
}

// ─────────────────────────── faculties ───────────────────────────

/** 0317's programs.faculty_key check list, in the order the composer shows them (mock 14). */
export const FACULTIES = [
  { key: 'business-econ', label: 'Business & Econ' },
  { key: 'science', label: 'Science' },
  { key: 'arts', label: 'Arts' },
  { key: 'music', label: 'Music' },
  { key: 'human-social-sci', label: 'Human & Social Sci' },
  { key: 'social-work', label: 'Social Work' },
  { key: 'education', label: 'Education' },
  { key: 'liberal-arts', label: 'Liberal Arts' },
] as const;

export type FacultyKey = (typeof FACULTIES)[number]['key'];

export function facultyLabel(key: string | null | undefined): string | null {
  if (!key) return null;
  return FACULTIES.find((f) => f.key === key)?.label ?? null;
}

// ─────────────────────────── places: usually busy (mock 10) ───────────────────────────

/** 0 quiet … 3 busiest, per hour of TODAY's weekday. Empty until the place has 8 weeks of data. */
export type BusyHour = { hour: number; level: 0 | 1 | 2 | 3 };
export type BusyNow = 'quieter' | 'usual' | 'busier';

export async function fetchPlaceUsualBusy(placeId: string): Promise<BusyHour[]> {
  const { data, error } = await rpc('place_usual_busy', { p_place_id: placeId });
  if (isMissingServer(error)) return [];
  if (error) throw error;
  return ((data ?? []) as { hour: number; level: number }[])
    .filter((r) => Number.isInteger(r.hour) && r.hour >= 0 && r.hour < 24)
    .map((r) => ({ hour: r.hour, level: Math.max(0, Math.min(3, r.level)) as BusyHour['level'] }));
}

export async function fetchPlaceBusyNow(placeId: string): Promise<BusyNow | null> {
  const { data, error } = await rpc('place_busy_now', { p_place_id: placeId });
  if (isMissingServer(error)) return null;
  if (error) throw error;
  return data === 'quieter' || data === 'usual' || data === 'busier' ? data : null;
}

// ─────────────────────────── privacy switches (mock 12, 13) ───────────────────────────

export type PrivacyPrefs = {
  /** false = faculty-targeted posts ON (the default). */
  faculty_targeting_opt_out: boolean;
  venue_insights_opt_in: boolean;
  venue_insights_asked_at: string | null;
};

/** The caller's own row. Null when the columns aren't there yet (pre-0317). */
export async function fetchMyPrivacyPrefs(userId: string): Promise<PrivacyPrefs | null> {
  const { data, error } = await db
    .from('profiles')
    .select('faculty_targeting_opt_out, venue_insights_opt_in, venue_insights_asked_at')
    .eq('id', userId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Partial<PrivacyPrefs>;
  return {
    faculty_targeting_opt_out: row.faculty_targeting_opt_out === true,
    venue_insights_opt_in: row.venue_insights_opt_in === true,
    venue_insights_asked_at: row.venue_insights_asked_at ?? null,
  };
}

/** set_privacy_prefs: every field optional (undefined = leave it). `markAsked` stamps the once-only ask. */
export async function setMyPrivacyPrefs(input: {
  facultyTargetingOptOut?: boolean;
  venueInsightsOptIn?: boolean;
  markAsked?: boolean;
}): Promise<PrivacyPrefs> {
  const { data, error } = await rpc('set_privacy_prefs', {
    p_faculty_targeting_opt_out: input.facultyTargetingOptOut ?? null,
    p_venue_insights_opt_in: input.venueInsightsOptIn ?? null,
    p_mark_asked: input.markAsked ?? false,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as Partial<PrivacyPrefs> | null;
  return {
    faculty_targeting_opt_out: row?.faculty_targeting_opt_out === true,
    venue_insights_opt_in: row?.venue_insights_opt_in === true,
    venue_insights_asked_at: row?.venue_insights_asked_at ?? null,
  };
}

// ─────────────────────────── club events in the Log (mock 11) ───────────────────────────

export type FeedClubEvent = {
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
  /** Set only on a faculty-targeted event: the VIEWER's own faculty key ("you're in Science"). */
  shown_for_faculty: string | null;
};

/** This week's club events the caller can see (can_see_club_event already applied the faculty rule). */
export async function fetchUpcomingClubEvents(days = 7): Promise<FeedClubEvent[]> {
  const from = new Date();
  const to = new Date(from.getTime() + days * 86_400_000);
  const { data, error } = await rpc('club_events_upcoming', { p_from: from.toISOString(), p_to: to.toISOString() });
  if (isMissingServer(error)) return [];
  if (error) throw error;
  return (data ?? []) as FeedClubEvent[];
}

/** A view (the card was on screen) or a tap. First one counts; repeats and failures are silent. */
export function markClubEventSeen(eventId: string, kind: 'view' | 'tap'): void {
  void Promise.resolve(rpc('club_event_seen', { p_event_id: eventId, p_kind: kind })).catch(() => {});
}
