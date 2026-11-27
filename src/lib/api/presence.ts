import type { SupabaseClient } from '@supabase/supabase-js';

import type { PlaceCategory } from '@/components/v2/tokens';
import { supabase } from '@/lib/supabase';
import type { PresenceRow } from '@/types/database';

/**
 * "Locked in now" / "Online" / "Active 7m ago" (mock 273, migration 0245).
 *
 * Like lockin-presence.ts, this client decides nothing about WHO may see what. get_presence applies
 * every gate for the caller — verified campus, the three opt-outs, blocks, friendship, and the
 * reciprocal last-active rule — and hands back fields that are already safe to paint. If a screen
 * wants something this does not return, the thing to add is a field to the RPC, never a second read
 * of lock_in_sessions.
 */
export async function fetchPresence(userIds: string[]): Promise<PresenceRow[]> {
  if (userIds.length === 0) return [];
  const { data, error } = await supabase.rpc('get_presence', { p_user_ids: userIds });
  if (error) throw error;
  return data ?? [];
}

/** "I have the app open." Fired on foreground and every ~60s while active; throttled server-side. */
export async function touchPresence(): Promise<void> {
  const { error } = await supabase.rpc('touch_presence');
  if (error) throw error;
}

export type LiveStatusPrefs = {
  show_live_status?: boolean;
  show_live_activity?: boolean;
  show_last_active?: boolean;
};

/** Settings → Live status. Own row only (profiles' "update own" RLS). */
export async function setLiveStatusPrefs(userId: string, prefs: LiveStatusPrefs): Promise<void> {
  const { error } = await supabase.from('profiles').update(prefs).eq('id', userId);
  if (error) throw error;
}

// ─────────────────────────── 0308 · venue presence (v2 Map) ───────────────────────────
//
// The v2 Map's ONE liveness signal. A presence row is a PLACE (from the campus_places registry),
// never device GPS. The server snaps and discards any coordinates it is handed. Visibility:
//   off      ghost — nobody sees you, you're not counted
//   friends  accepted friends see your venue
//   campus   friends see your venue + you count toward the anonymous campus number (<8 → "quiet")
// A row is live for 30 minutes after its last write; touchPlacePresence extends a live row only.
//
// Every call here tolerates a server without 0308 (PGRST202 / 42P01): reads come back empty and the
// map reads "quiet", writes throw a PresenceUnavailableError the UI can phrase.


export type PresenceVisibility = 'friends' | 'campus' | 'off';
export type PlaceLevel = 'quiet' | 'live' | 'busy';

export type LivePlace = {
  place_id: string;
  key: string;
  name: string;
  category: PlaceCategory;
  lat: number;
  lng: number;
  /** null under the threshold (8) — never render a number for it. */
  live_count: number | null;
  level: PlaceLevel;
  friends_here: number;
};

export type FriendOnMap = {
  user_id: string;
  place_id: string;
  place_name: string;
  category: PlaceCategory;
  lat: number;
  lng: number;
  updated_at: string;
  display_name: string;
  handle: string | null;
  avatar_url: string | null;
  program_id: string | null;
  patron_key: string | null;
};

export type MyPresence = { place_id: string | null; visibility: PresenceVisibility; updated_at: string } | null;

export class PresenceUnavailableError extends Error {
  constructor() {
    super('Live campus is not switched on yet.');
    this.name = 'PresenceUnavailableError';
  }
}

export const PRESENCE_LIVE_MS = 30 * 60_000;

// 0308's RPCs and the presence table are not in the generated Database types yet (and 0308 is not
// applied in prod). An untyped handle, scoped to these calls only, keeps the shared types file out
// of this change. Each call below casts its result to the shape the migration declares.
const db = supabase as unknown as SupabaseClient;

function isMissingServer(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42P01' || error?.code === 'PGRST205';
}

export async function fetchPlaceLiveCounts(): Promise<LivePlace[]> {
  const { data, error } = await db.rpc('place_live_counts');
  if (isMissingServer(error)) return [];
  if (error) throw error;
  return (data ?? []) as LivePlace[];
}

export async function fetchFriendsOnMap(): Promise<FriendOnMap[]> {
  const { data, error } = await db.rpc('friends_on_map');
  if (isMissingServer(error)) return [];
  if (error) throw error;
  return (data ?? []) as FriendOnMap[];
}

/** Own row via RLS. null = never checked in (visibility defaults to 'campus' on first write). */
export async function fetchMyPresence(userId: string): Promise<MyPresence> {
  const { data, error } = await db
    .from('presence')
    .select('place_id, visibility, updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (isMissingServer(error)) return null;
  if (error) throw error;
  if (!data) return null;
  const live = data.place_id && Date.now() - new Date(data.updated_at).getTime() < PRESENCE_LIVE_MS;
  return { ...data, place_id: live ? data.place_id : null } as NonNullable<MyPresence>;
}

/** Check in at a venue (or pass null to leave the venue). Keeps the current visibility. */
export async function checkInAt(placeId: string | null): Promise<void> {
  const { error } = await db.rpc('set_presence', { p_place_id: placeId });
  if (isMissingServer(error)) throw new PresenceUnavailableError();
  if (error) throw error;
}

/** The ghost toggle (and the friends/campus dial). */
export async function setPresenceVisibility(visibility: PresenceVisibility): Promise<void> {
  const { error } = await db.rpc('set_presence_visibility', { p_visibility: visibility });
  if (isMissingServer(error)) throw new PresenceUnavailableError();
  if (error) throw error;
}

/** Foreground heartbeat for a live check-in. No-op server-side if you are not on a venue. */
export async function touchPlacePresence(): Promise<void> {
  const { error } = await db.rpc('touch_place_presence');
  if (isMissingServer(error)) return;
  if (error) throw error;
}

/**
 * Check in from the device fix (FIX-E, precise-in / venue-out). The coordinates go to set_presence
 * and nowhere else: the server picks the registered venue whose radius contains them, writes THAT
 * venue's registry lat/lng, and discards the fix (0308 §3). Returns the venue it snapped to, or
 * null when the fix is on no venue (which also clears any earlier check-in, by design).
 */
export async function checkInByLocation(lat: number, lng: number): Promise<string | null> {
  const { data, error } = await db.rpc('set_presence', { p_lat: lat, p_lng: lng });
  if (isMissingServer(error)) throw new PresenceUnavailableError();
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { place_id: string | null } | null;
  return row?.place_id ?? null;
}

/** Each venue's check-in radius, from the registry (select-only RLS for authenticated). */
export async function fetchPlaceRadii(): Promise<Map<string, number>> {
  const { data, error } = await db.from('campus_places').select('id, radius_m');
  if (error || !data) return new Map();
  return new Map((data as { id: string; radius_m: number }[]).map((r) => [r.id, r.radius_m]));
}
