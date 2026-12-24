import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import type { AgoraItem } from '@/types/database';

// SHARED CONTRACT for spec 26/27 (27 §3). Typed wrappers for the seven new server calls, so the four
// agents' branches build and merge independently. Agent 1 (DB) ships the SQL in migrations 0344–0348;
// until a server has them, every wrapper DEGRADES to empty / null: never fake rows.
//
// Ownership: the integrator. An agent that needs a change here writes it under "Handoff" in its
// report rather than editing this file.

// The new RPCs are not in the generated Database types until Agent 1 regenerates them.
const db = supabase as unknown as SupabaseClient;

function isMissingServer(error: { code?: string } | null): boolean {
  // PGRST202 = no such RPC; 42883 = undefined function; 42P01/PGRST205 = no such table.
  return error?.code === 'PGRST202' || error?.code === '42883' || error?.code === '42P01' || error?.code === 'PGRST205';
}

async function rpc<T>(fn: string, args: Record<string, unknown> | undefined, empty: T): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    if (isMissingServer(error)) return empty;
    throw error;
  }
  return (data ?? empty) as T;
}

// ── get_search_home ──────────────────────────────────────────────────────────────────────────────
export type TrendingCircle = {
  id: string;
  name: string;
  emoji: string | null;
  logo_url: string | null;
  cover_url: string | null;
  member_count: number;
  posts_7d: number;
  posters_7d: number;
};
export type LiveRoomSummary = {
  id: string;
  name: string;
  place_label: string | null;
  course_code: string | null;
  online_count: number;
};
export type SearchHome = { trending_circles: TrendingCircle[]; live_rooms: LiveRoomSummary[] };
export const EMPTY_SEARCH_HOME: SearchHome = { trending_circles: [], live_rooms: [] };

export function fetchSearchHome(): Promise<SearchHome> {
  return rpc<SearchHome>('get_search_home', undefined, EMPTY_SEARCH_HOME);
}

// ── get_campus_pulse ─────────────────────────────────────────────────────────────────────────────
export type CampusPulse = {
  /** null when under the server's 25-person floor: show "Campus waking up", never a number. */
  active_people_24h: number | null;
  locked_in_now: number | null;
  topics: { tag: string; people: number }[];
};
export const EMPTY_CAMPUS_PULSE: CampusPulse = { active_people_24h: null, locked_in_now: null, topics: [] };

export function fetchCampusPulse(): Promise<CampusPulse> {
  return rpc<CampusPulse>('get_campus_pulse', undefined, EMPTY_CAMPUS_PULSE);
}

// ── get_campus_feed ──────────────────────────────────────────────────────────────────────────────
export type RankedAgoraItem = AgoraItem & { score: number };

/** null = this server has no ranked feed (the caller falls back to Latest). */
export async function fetchCampusFeed(offset: number, limit: number): Promise<RankedAgoraItem[] | null> {
  const { data, error } = await db.rpc('get_campus_feed', { p_offset: offset, p_limit: limit });
  if (error) {
    if (isMissingServer(error)) return null;
    throw error;
  }
  return (data ?? []) as RankedAgoraItem[];
}

// ── log_post_views ───────────────────────────────────────────────────────────────────────────────
export type PostView = { post_id: string; dwell_ms: number };

/** Fire-and-forget telemetry: a missing server is silently a no-op. */
export async function logPostViews(views: PostView[]): Promise<void> {
  if (views.length === 0) return;
  const { error } = await db.rpc('log_post_views', { p_views: views });
  if (error && !isMissingServer(error)) throw error;
}

// ── place_liveliness ─────────────────────────────────────────────────────────────────────────────
/** 0 Quiet · 1 A few (1–7) · 2 Busy (8–24) · 3 Packed (25+). Bucketed server-side. */
export type BusyLevel = 0 | 1 | 2 | 3;
export type PlaceLiveliness = {
  place_id: string;
  busy_level: BusyLevel;
  /** null under the 5-check-in daily floor. */
  checkins_today: number | null;
  /** '5m' | '15m' | '60m' | null — coarse, no identity. */
  last_active_bucket: string | null;
  /** "2–4 pm" or null when there's no 4-week history. */
  usual_peak: string | null;
  friends_here: number;
};

export function fetchPlaceLiveliness(): Promise<PlaceLiveliness[]> {
  return rpc<PlaceLiveliness[]>('place_liveliness', undefined, []);
}

// ── get_room_live ────────────────────────────────────────────────────────────────────────────────
export type RoomLockedIn = { user_id: string; display_name: string | null; avatar: string | null; started_at: string };
export type RoomEarlier = RoomLockedIn & { ended_at: string; duration_seconds: number };
export type RoomLive = {
  room: { id: string; name: string; place_label: string | null; course_code: string | null } | null;
  locked_in: RoomLockedIn[];
  earlier_today: RoomEarlier[];
};
export const EMPTY_ROOM_LIVE: RoomLive = { room: null, locked_in: [], earlier_today: [] };

export function fetchRoomLive(roomId: string): Promise<RoomLive> {
  return rpc<RoomLive>('get_room_live', { p_room_id: roomId }, EMPTY_ROOM_LIVE);
}
