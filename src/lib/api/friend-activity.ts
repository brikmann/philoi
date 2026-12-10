import { isSpotifySupported } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';

/**
 * Friends' online dot + "listening" note (CORE-1 §F, mocks 34–37, migration 0323).
 *
 * Like presence.ts, this client decides nothing about who may see what. friend_activity applies
 * every gate for the caller — mutual friends only (anyone else is simply absent from the result),
 * blocks, disabled accounts, the reciprocal show_online rule and the owner's show_now_playing
 * switch — and returns a coarse bucket, never a timestamp.
 *
 * Builds that carry Spotify (isSpotifySupported — never production) go through the friend-activity
 * edge function, which also refreshes friends' now-playing (60s server cache, read with the
 * FRIEND's grant). Every other build calls the RPC directly and drops the note: the note is early
 * access, and a build without Spotify attribution should not paint Spotify content.
 */
export type FriendNowPlaying = {
  title: string;
  artist: string | null;
  art_url: string | null;
  spotify_url: string | null;
};

export type FriendActivity = {
  user_id: string;
  online: boolean;
  /** '5m ago' / '15m ago' / '30m ago' / '3h ago' / 'yesterday' / '4d ago' / 'a while ago' / null. */
  last_active_bucket: string | null;
  now_playing: FriendNowPlaying | null;
};

export const FRIEND_ACTIVITY_MAX_IDS = 200;

export async function fetchFriendActivity(ids: string[]): Promise<FriendActivity[]> {
  const batch = ids.slice(0, FRIEND_ACTIVITY_MAX_IDS);
  if (batch.length === 0) return [];

  if (isSpotifySupported()) {
    try {
      const { data, error } = await supabase.functions.invoke('friend-activity', { body: { ids: batch } });
      const rows = (data as { rows?: FriendActivity[] } | null)?.rows;
      if (!error && Array.isArray(rows)) return rows;
    } catch {
      // Not deployed yet, or a network blip — the RPC below still paints the dots.
    }
  }

  const { data, error } = await supabase.rpc('friend_activity', { p_ids: batch });
  if (error) throw error;
  const rows = (data ?? []) as FriendActivity[];
  return isSpotifySupported() ? rows : rows.map((r) => (r.now_playing ? { ...r, now_playing: null } : r));
}

/** Settings → Privacy → Activity status. Own row only (profiles' "update own" RLS). */
export async function setActivityStatusPrefs(
  userId: string,
  prefs: { show_online?: boolean; show_now_playing?: boolean }
): Promise<void> {
  const { error } = await supabase.from('profiles').update(prefs).eq('id', userId);
  if (error) throw error;
}

/** "Active 2h ago" / "Active yesterday"; "Active a while ago" reads fine too. */
export function activeAgoLine(a: FriendActivity | undefined): string | null {
  if (!a) return null;
  if (a.online) return 'Online';
  return a.last_active_bucket ? `Active ${a.last_active_bucket}` : null;
}
