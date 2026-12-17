import AsyncStorage from '@react-native-async-storage/async-storage';

import { fetchNowPlaying, type NowPlaying } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';

// The lock-in "From your Spotify" mini player's client (spec 24 §6a, mock D), over the
// spotify-player edge function. Owner only; never a token.
//
// Until spotify-player is deployed, `now` falls back to spotify-now-playing and reports the
// controls as unavailable, so the player still shows what's playing.

export type SpotifyPlayerAction = 'now' | 'play' | 'pause' | 'next' | 'previous';

/** 'ok' = the grant can drive playback (Premium still unknown until a command is tried). */
export type SpotifyControls = 'ok' | 'reconnect' | 'premium_required' | 'unavailable';

export type SpotifyPlayerResult = {
  ok: boolean;
  nowPlaying: NowPlaying | null;
  controls: SpotifyControls;
  /** e.g. 'no_active_device', 'premium_required', 'reconnect', 'rate_limited', 'restricted'. */
  reason: string | null;
};

const PREMIUM_REQUIRED_KEY = 'philoi_spotify_premium_required_at';
/** Re-probe a free account once a week, in case it upgraded. */
const PREMIUM_REQUIRED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function spotifyPlayer(action: SpotifyPlayerAction): Promise<SpotifyPlayerResult> {
  try {
    const { data, error } = await supabase.functions.invoke('spotify-player', { body: { action } });
    if (error || !data || typeof data !== 'object') throw error ?? new Error('empty');
    const result: SpotifyPlayerResult = {
      ok: Boolean(data.ok),
      nowPlaying: (data.nowPlaying as NowPlaying | undefined) ?? null,
      controls: isControls(data.controls) ? data.controls : 'unavailable',
      reason: typeof data.reason === 'string' ? data.reason : null,
    };
    if (result.controls === 'premium_required') void rememberPremiumRequired();
    return result;
  } catch {
    if (action !== 'now') return { ok: false, nowPlaying: null, controls: 'unavailable', reason: 'error' };
    return { ok: true, nowPlaying: await fetchNowPlaying(), controls: 'unavailable', reason: null };
  }
}

function isControls(v: unknown): v is SpotifyControls {
  return v === 'ok' || v === 'reconnect' || v === 'premium_required' || v === 'unavailable';
}

/** Spotify only says "free account" when a command is refused, so remember it: a free account
 * should not see controls that fail on the first tap of every lock-in. */
async function rememberPremiumRequired(): Promise<void> {
  try {
    await AsyncStorage.setItem(PREMIUM_REQUIRED_KEY, String(Date.now()));
  } catch {
    // Best-effort.
  }
}

export async function wasPremiumRequired(): Promise<boolean> {
  try {
    const at = Number(await AsyncStorage.getItem(PREMIUM_REQUIRED_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < PREMIUM_REQUIRED_TTL_MS;
  } catch {
    return false;
  }
}

export async function forgetPremiumRequired(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PREMIUM_REQUIRED_KEY);
  } catch {
    // Best-effort.
  }
}
