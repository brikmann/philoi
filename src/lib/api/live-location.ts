import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

// Live location sharing with friends (spec 21 §C, migration 0326). Typed wrappers only: every
// privacy rule (friends only, expiry, ghost hides you, never venue insights / exports) is enforced
// server-side by the SECURITY DEFINER RPCs. The client decides nothing about who may see what.
//
// 0326 is not applied in prod yet. Every call degrades: reads come back empty / "off", writes throw
// LiveLocationUnavailableError, which the UI phrases as "not switched on yet". Keep these names
// identical to the shared contract (the DMs agent may create the identical file).

export type LocationSharingMode = 'off' | 'chosen' | 'all';
/** 15 min · 1 hr · 8 hr · null = until I turn it off. */
export type SharingMinutes = 15 | 60 | 480 | null;
export const SHARING_MINUTES: readonly SharingMinutes[] = [15, 60, 480, null];

export type MyLocationSharing = {
  mode: LocationSharingMode;
  minutes: SharingMinutes;
  sharing_now: boolean;
  expires_at: string | null;
  viewer_ids: string[];
};

export type FriendLiveLocation = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  updated_at: string;
  expires_at: string | null;
};

export const SHARING_OFF: MyLocationSharing = {
  mode: 'off',
  minutes: null,
  sharing_now: false,
  expires_at: null,
  viewer_ids: [],
};

export class LiveLocationUnavailableError extends Error {
  constructor() {
    super('Live location is not switched on yet.');
    this.name = 'LiveLocationUnavailableError';
  }
}

// 0326 is not in the generated Database types yet: an untyped handle scoped to these calls.
const db = supabase as unknown as SupabaseClient;

function isMissingServer(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42P01' || error?.code === 'PGRST205' || error?.code === '42883';
}

function toSharing(data: unknown): MyLocationSharing {
  const row = (Array.isArray(data) ? data[0] : data) as Partial<MyLocationSharing> | null | undefined;
  if (!row) return SHARING_OFF;
  const mode: LocationSharingMode = row.mode === 'chosen' || row.mode === 'all' ? row.mode : 'off';
  const m = row.minutes;
  return {
    mode,
    minutes: m === 15 || m === 60 || m === 480 ? m : null,
    sharing_now: !!row.sharing_now,
    expires_at: row.expires_at ?? null,
    viewer_ids: Array.isArray(row.viewer_ids) ? row.viewer_ids : [],
  };
}

/** My settings + whether I'm sharing right now. Missing server → "off". */
export async function getMyLocationSharing(): Promise<MyLocationSharing> {
  const { data, error } = await db.rpc('get_my_location_sharing');
  if (isMissingServer(error)) return SHARING_OFF;
  if (error) throw error;
  return toSharing(data);
}

export async function setMyLocationSharing(mode: LocationSharingMode, minutes: SharingMinutes): Promise<MyLocationSharing> {
  const { data, error } = await db.rpc('set_my_location_sharing', { p_mode: mode, p_minutes: minutes });
  if (isMissingServer(error)) throw new LiveLocationUnavailableError();
  if (error) throw error;
  return toSharing(data);
}

/** Start sharing with one friend (the DM "Live location" tile). Returns the share's expiry, or null = until off. */
export async function shareLiveLocationWith(viewerId: string, minutes: SharingMinutes): Promise<string | null> {
  const { data, error } = await db.rpc('share_live_location_with', { p_viewer: viewerId, p_minutes: minutes });
  if (isMissingServer(error)) throw new LiveLocationUnavailableError();
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** Ends every share I have, turns all-friends mode off, and deletes my stored position. */
export async function stopLiveLocationSharing(): Promise<void> {
  const { error } = await db.rpc('stop_live_location_sharing');
  if (isMissingServer(error)) throw new LiveLocationUnavailableError();
  if (error) throw error;
}

/** Post my position. false = not sharing (or ghost): the server stored nothing. Missing server → false. */
export async function updateMyLiveLocation(lat: number, lng: number, accuracyM: number | null): Promise<boolean> {
  const { data, error } = await db.rpc('update_my_live_location', {
    p_lat: lat,
    p_lng: lng,
    p_accuracy_m: accuracyM,
  });
  if (isMissingServer(error)) return false;
  if (error) throw error;
  return data === true;
}

/** Friends sharing their live location with me right now. Missing server → []. */
export async function getFriendLiveLocations(): Promise<FriendLiveLocation[]> {
  const { data, error } = await db.rpc('get_friend_live_locations');
  if (isMissingServer(error)) return [];
  if (error) throw error;
  return ((data ?? []) as FriendLiveLocation[]).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
}

/** "15 min" / "1 hr" / "8 hr" / "Until I turn it off". */
export function sharingMinutesLabel(m: SharingMinutes): string {
  if (m === 15) return '15 min';
  if (m === 60) return '1 hr';
  if (m === 480) return '8 hr';
  return 'Until I turn it off';
}
