import * as AuthSession from 'expo-auth-session';
import Constants from 'expo-constants';
import * as SecureStore from '@/lib/secure-store';
import * as WebBrowser from 'expo-web-browser';

import { supabase } from '@/lib/supabase';

// Spotify, read-only (ShareSpot §6, CODE_PROMPT_ss5 §E) — the client half of a backend that has
// existed since 0194: spotify_connections (encrypted refresh token, service-role only),
// spotify-oauth-exchange (the only holder of the client secret), the spotify-oauth-callback https
// relay, and spotify-now-playing. This file is a deliberate copy of lib/google-calendar.ts's
// handshake, because Spotify has the same two constraints Google does:
//
//   • Redirect URIs must be https (`philoi://` cannot be registered), so Spotify redirects to the
//     relay Edge Function, which 302s to philoi://spotify-auth.
//   • On Android, WebBrowser's redirect detection races expo-router's Linking listener for that
//     URL, so src/app/spotify-auth.tsx is a real route and the handshake is parked in SecureStore
//     for whichever path wins.
//
// The app never sees a Spotify token. Other surfaces (anthem art, the lock-in music chip) read
// through the spotify-now-playing Edge Function, never through this module.
//
// ⚠️ DEV MODE: until Spotify grants extended quota, only the (max 5) accounts on the app's
// allowlist can connect — anyone else comes back as `spotify_user_not_allowlisted`, which the
// message below explains instead of failing vaguely.

WebBrowser.maybeCompleteAuthSession();

/** Must match SPOTIFY_OAUTH_SCOPES in supabase/functions/_shared/spotify.ts. */
const OAUTH_SCOPES = ['user-read-currently-playing', 'user-read-playback-state', 'user-modify-playback-state'];

/** Public by design (it sits in every authorize URL); the secret lives only in the Edge Function. */
const SPOTIFY_CLIENT_ID: string | null = Constants.expoConfig?.extra?.spotifyClientId ?? null;
const SUPABASE_URL: string | null = Constants.expoConfig?.extra?.supabaseUrl ?? null;

const discovery: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: 'https://accounts.spotify.com/authorize',
};

/** Fixed in spotify-oauth-callback (APP_RETURN_URL) — and a real route, see the header. */
const APP_RETURN_URL = 'philoi://spotify-auth';

const PENDING_AUTH_KEY = 'philoi_spotify_pending_auth';

type PendingAuth = { state: string; codeVerifier: string };

async function putPendingAuth(pending: PendingAuth): Promise<void> {
  await SecureStore.setItemAsync(PENDING_AUTH_KEY, JSON.stringify(pending));
}

/** Reads and CLEARS the pending handshake — one redirect may consume it, and only one. */
async function takePendingAuth(): Promise<PendingAuth | null> {
  const raw = await SecureStore.getItemAsync(PENDING_AUTH_KEY);
  await SecureStore.deleteItemAsync(PENDING_AUTH_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.state === 'string' && typeof parsed?.codeVerifier === 'string') return parsed;
  } catch {
    // Malformed → no pending handshake.
  }
  return null;
}

/** Spotify codes are single-use too; both completion paths can fire for one redirect. */
const consumedCodes = new Set<string>();

/** Must equal the redirect_uri spotify-oauth-exchange derives server-side (SPOTIFY_REDIRECT_URI). */
function relayRedirectUri(): string {
  return `${(SUPABASE_URL ?? '').replace(/\/$/, '')}/functions/v1/spotify-oauth-callback`;
}

export function isSpotifySupported(): boolean {
  return Boolean(SPOTIFY_CLIENT_ID) && Boolean(SUPABASE_URL);
}

export class SpotifyConnectError extends Error {}

export type SpotifyConnectResult = { status: 'cancelled' } | { status: 'connected'; accountName: string | null };

export async function connectSpotify(): Promise<SpotifyConnectResult> {
  if (!isSpotifySupported() || !SPOTIFY_CLIENT_ID) return { status: 'cancelled' };

  const request = new AuthSession.AuthRequest({
    clientId: SPOTIFY_CLIENT_ID,
    scopes: OAUTH_SCOPES,
    redirectUri: relayRedirectUri(),
    responseType: AuthSession.ResponseType.Code,
    // The exchange forwards the verifier alongside Basic auth (see spotify-oauth-exchange).
    usePKCE: true,
    // Always show the dialog, so "switch account" and a reconnect after a 6-month token expiry
    // both actually let the member pick.
    extraParams: { show_dialog: 'true' },
  });

  const authUrl = await request.makeAuthUrlAsync(discovery);
  if (!request.codeVerifier) throw new SpotifyConnectError('Couldn’t start a secure connection. Try again in a moment.');
  await putPendingAuth({ state: request.state, codeVerifier: request.codeVerifier });

  // Not authoritative on Android (see header) — the caller re-reads status afterwards.
  const result = await WebBrowser.openAuthSessionAsync(authUrl, APP_RETURN_URL);
  if (result.type !== 'success') return { status: 'cancelled' };

  const params = new URL(result.url).searchParams;
  const errorParam = params.get('error');
  if (errorParam) {
    await takePendingAuth();
    if (errorParam === 'access_denied') return { status: 'cancelled' };
    throw new SpotifyConnectError('Spotify couldn’t complete the connection. Try again in a moment.');
  }
  const code = params.get('code');
  if (!code) {
    await takePendingAuth();
    throw new SpotifyConnectError('Spotify didn’t hand back the code Philoi needs. Try again in a moment.');
  }
  return await completeSpotifyAuth(code, params.get('state') ?? undefined);
}

/** Shared by connectSpotify() and src/app/spotify-auth.tsx — whichever path lands first. */
export async function completeSpotifyAuth(code: string, state: string | undefined): Promise<SpotifyConnectResult> {
  if (consumedCodes.has(code)) return { status: 'cancelled' };
  consumedCodes.add(code);

  const pending = await takePendingAuth();
  if (!pending || !state || state !== pending.state) {
    throw new SpotifyConnectError('That sign-in didn’t come back the way it went out. Try connecting again.');
  }

  const { data, error } = await supabase.functions.invoke('spotify-oauth-exchange', {
    body: { code, codeVerifier: pending.codeVerifier },
  });
  if (error) throw new SpotifyConnectError('Couldn’t reach Spotify’s connect service. Try again in a moment.');
  if (!data?.connected) throw new SpotifyConnectError(reasonMessage(data?.reason));
  return { status: 'connected', accountName: typeof data.accountName === 'string' ? data.accountName : null };
}

function reasonMessage(reason: unknown): string {
  switch (reason) {
    case 'spotify_user_not_allowlisted':
      return 'Spotify is in early access on Philoi — your Spotify account isn’t on the list yet. Ask us to add it.';
    case 'scope_not_granted':
      return 'Philoi didn’t get permission to see what you’re playing. Connect again and allow it.';
    case 'no_refresh_token':
      return 'Spotify didn’t give Philoi lasting access. Remove Philoi at spotify.com/account/apps, then connect again.';
    default:
      return 'Couldn’t connect Spotify. Try again in a moment.';
  }
}

export type SpotifyStatus = { connected: boolean; accountName: string | null };

export async function getSpotifyStatus(): Promise<SpotifyStatus> {
  const { data, error } = await supabase.rpc('get_my_spotify_status');
  if (error) throw error;
  const row = (data ?? [])[0];
  return { connected: Boolean(row?.connected), accountName: row?.account_name ?? null };
}

/** Local-only: Spotify has no revoke endpoint (the member removes the app at spotify.com). */
export async function disconnectSpotify(): Promise<void> {
  const { data, error } = await supabase.functions.invoke('spotify-disconnect');
  if (error) throw error;
  if (!data?.disconnected) throw new Error('Couldn’t disconnect Spotify. Try again in a moment.');
}

export type NowPlaying = {
  connected: boolean;
  reason?: string;
  isPlaying: boolean;
  track: string | null;
  artist: string | null;
  albumArt: string | null;
  trackId: string | null;
};

/**
 * The shared accessor ss3/ss4 consume (ShareSpot §6): what the signed-in member is playing right
 * now, with album art. Never throws and never returns a token; poll no faster than every 30s.
 */
export async function fetchNowPlaying(): Promise<NowPlaying | null> {
  try {
    const { data, error } = await supabase.functions.invoke('spotify-now-playing');
    if (error || !data) return null;
    return data as NowPlaying;
  } catch {
    return null;
  }
}
