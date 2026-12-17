// The lock-in "From your Spotify" mini player (spec 24 §6a, mock D): now-playing plus transport.
//
//   POST { action: 'now' | 'play' | 'pause' | 'next' | 'previous' }
//   -> { ok, action, nowPlaying, controls, reason }
//
// OWNER ONLY, like spotify-now-playing: the caller's own JWT picks the row; there is no userId
// parameter. Never returns a token.
//
// `now` is _shared/spotify.ts's getNowPlaying() (same rate limit, same refresh/rotation, same
// revoked-grant cleanup) plus whether this grant can drive playback at all.
//
// A transport action mints an access token the same way getNowPlaying does (decrypt the stored
// refresh token, refresh, persist a rotated refresh token, forget a revoked grant), counts against
// the same hourly window, calls Spotify's /me/player endpoint, then re-reads currently-playing with
// the SAME access token so the client can redraw without a second round trip.
//
// `controls`:
//   'ok'               the grant has user-modify-playback-state; Premium is not known until a
//                      command is tried (reading `product` would need user-read-private).
//   'reconnect'        the grant predates the scope (or Spotify said the scope is missing).
//   'premium_required' Spotify answered 403 PREMIUM_REQUIRED: a free account, now-playing only.
//   'unavailable'      not connected.
//
// Every failure after authentication is a 200 with ok:false and a `reason`; only a missing or
// invalid session is a 401. Nothing about Spotify is worth an error state during a lock-in.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';
import { shareOwnNowPlaying } from '../_shared/now-playing-cache.ts';
import {
  forgetConnection,
  getNowPlaying,
  grantCoversNowPlaying,
  normalize,
  recordFetch,
  refreshAccessToken,
  SPOTIFY_CONTROL_SCOPE,
  SPOTIFY_TOKEN_KEY_ENV,
  SpotifyGrantRevokedError,
  withinRateLimit,
  type NowPlaying,
} from '../_shared/spotify.ts';
import { decryptSecret, encryptSecret } from '../_shared/token-crypto.ts';

type Action = 'now' | 'play' | 'pause' | 'next' | 'previous';
const ACTIONS: readonly Action[] = ['now', 'play', 'pause', 'next', 'previous'];

type Controls = 'ok' | 'reconnect' | 'premium_required' | 'unavailable';

type Reason =
  | NowPlaying['reason']
  | 'not_connected'
  | 'revoked'
  | 'rate_limited'
  | 'no_active_device'
  | 'premium_required'
  | 'reconnect'
  | 'restricted'
  | 'error'
  | null;

type PlayerResponse = { ok: boolean; action: Action; nowPlaying: NowPlaying; controls: Controls; reason: Reason };

const SPOTIFY_TIMEOUT_MS = 8000;

/** Spotify applies a command asynchronously; a read straight after a skip still shows the old
 * track. These are the shortest waits that reliably show the new state. */
const SETTLE_MS: Record<Exclude<Action, 'now'>, number> = { play: 300, pause: 300, next: 700, previous: 700 };

const COMMANDS: Record<Exclude<Action, 'now'>, { method: 'PUT' | 'POST'; path: string }> = {
  play: { method: 'PUT', path: 'play' },
  pause: { method: 'PUT', path: 'pause' },
  next: { method: 'POST', path: 'next' },
  previous: { method: 'POST', path: 'previous' },
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Missing Authorization header.' }, 401);

  let action: Action = 'now';
  try {
    const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: 'Not authenticated.' }, 401);

    const body = (await req.json().catch(() => ({}))) as { action?: unknown };
    if (typeof body.action === 'string' && (ACTIONS as readonly string[]).includes(body.action)) {
      action = body.action as Action;
    } else if (body.action !== undefined) {
      return json({ error: 'Unknown action.' }, 400);
    }

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    return json(action === 'now' ? await now(admin, user.id) : await command(admin, user.id, action));
  } catch (e) {
    console.error('[spotify-player]', action, e instanceof Error ? e.message : e);
    return json(result(action, false, disconnected('error'), 'unavailable', 'error'));
  }
});

type ConnectionRow = {
  refresh_token_encrypted: string;
  scopes: string;
  fetch_count: number;
  fetch_window_started_at: string;
};

async function loadConnection(admin: SupabaseClient, userId: string): Promise<ConnectionRow | null> {
  const { data } = await admin
    .from('spotify_connections')
    .select('refresh_token_encrypted, scopes, fetch_count, fetch_window_started_at')
    .eq('user_id', userId)
    .maybeSingle<ConnectionRow>();
  return data ?? null;
}

/** A blank `scopes` (a row written before scopes were stored) is "unknown", not "narrow": offer the
 * controls and let Spotify's own 403 decide, the same rule grantCoversNowPlaying's callers use. */
function grantCoversControl(scopes: string | null | undefined): boolean {
  if (!scopes) return true;
  return scopes.split(/\s+/).includes(SPOTIFY_CONTROL_SCOPE);
}

async function now(admin: SupabaseClient, userId: string): Promise<PlayerResponse> {
  const [nowPlaying, connection] = await Promise.all([getNowPlaying(admin, userId), loadConnection(admin, userId)]);
  // spec 24 #6b: this read also feeds friends' "Listening now", so their views spend no extra read.
  await shareOwnNowPlaying(admin, userId, nowPlaying);
  if (!connection) return result('now', nowPlaying.connected, nowPlaying, 'unavailable', nowPlaying.reason);
  return result('now', true, nowPlaying, grantCoversControl(connection.scopes) ? 'ok' : 'reconnect', nowPlaying.reason);
}

async function command(admin: SupabaseClient, userId: string, action: Exclude<Action, 'now'>): Promise<PlayerResponse> {
  const nowDate = new Date();
  const connection = await loadConnection(admin, userId);
  if (!connection) return result(action, false, disconnected('not_connected'), 'unavailable', 'not_connected');
  if (connection.scopes && !grantCoversNowPlaying(connection.scopes)) {
    return result(action, false, disconnected('not_connected'), 'unavailable', 'not_connected');
  }
  if (!grantCoversControl(connection.scopes)) {
    return result(action, false, quiet(), 'reconnect', 'reconnect');
  }
  if (!withinRateLimit(connection, nowDate)) return result(action, false, quiet(), 'ok', 'rate_limited');
  // Counted before the Spotify calls, for the same reason getNowPlaying counts first: an outage
  // must not become a free retry loop.
  await recordFetch(admin, userId, connection, nowDate);

  const accessToken = await mintAccessToken(admin, userId, connection);
  if (!accessToken) return result(action, false, disconnected('revoked'), 'unavailable', 'revoked');

  const { method, path } = COMMANDS[action];
  const res = await fetch(`https://api.spotify.com/v1/me/player/${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(SPOTIFY_TIMEOUT_MS),
  });

  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: { reason?: string; message?: string } } | null;
    const reason = err?.error?.reason ?? '';
    const message = err?.error?.message ?? '';
    const state = await readCurrentlyPlaying(accessToken);
    if (res.status === 403 && reason === 'PREMIUM_REQUIRED') return result(action, false, state, 'premium_required', 'premium_required');
    if (res.status === 403 && /scope/i.test(message)) return result(action, false, state, 'reconnect', 'reconnect');
    if (res.status === 404) return result(action, false, state, 'ok', 'no_active_device');
    if (res.status === 429) return result(action, false, state, 'ok', 'rate_limited');
    // 403 RESTRICTION_VIOLATED and friends: pausing what is already paused, skipping on a device
    // or context that disallows it. Not a capability problem; the controls stay.
    if (res.status === 403) return result(action, false, state, 'ok', 'restricted');
    console.error('[spotify-player] command failed', action, res.status, reason || message);
    return result(action, false, state, 'ok', 'error');
  }

  await new Promise((r) => setTimeout(r, SETTLE_MS[action]));
  const state = await readCurrentlyPlaying(accessToken);
  // The read can still lag the command by a beat; the command itself succeeded, so trust it for
  // the play/pause state the button draws.
  if (state.track && (action === 'play' || action === 'pause')) state.isPlaying = action === 'play';
  return result(action, true, state, 'ok', null);
}

/** getNowPlaying's mint, step for step: decrypt, refresh, persist a rotated refresh token, and
 * forget a grant Spotify says is dead. Null means revoked. */
async function mintAccessToken(admin: SupabaseClient, userId: string, connection: ConnectionRow): Promise<string | null> {
  const stored = await decryptSecret(connection.refresh_token_encrypted, SPOTIFY_TOKEN_KEY_ENV);
  try {
    const minted = await refreshAccessToken(stored);
    if (minted.refreshToken && minted.refreshToken !== stored) {
      await admin
        .from('spotify_connections')
        .update({ refresh_token_encrypted: await encryptSecret(minted.refreshToken, SPOTIFY_TOKEN_KEY_ENV) })
        .eq('user_id', userId);
    }
    return minted.accessToken;
  } catch (e) {
    if (e instanceof SpotifyGrantRevokedError) {
      await forgetConnection(admin, userId);
      return null;
    }
    throw e;
  }
}

/** The post-command redraw. Never throws: a failed read is "connected, nothing known". */
async function readCurrentlyPlaying(accessToken: string): Promise<NowPlaying> {
  try {
    const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing?additional_types=episode', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(SPOTIFY_TIMEOUT_MS),
    });
    if (res.status === 204 || !res.ok) return quiet();
    const body = await res.json().catch(() => null);
    return body ? normalize(body) : quiet();
  } catch {
    return quiet();
  }
}

function result(action: Action, ok: boolean, nowPlaying: NowPlaying, controls: Controls, reason: Reason): PlayerResponse {
  return { ok, action, nowPlaying, controls, reason };
}

function disconnected(reason: NonNullable<NowPlaying['reason']>): NowPlaying {
  return { connected: false, reason, isPlaying: false, track: null, artist: null, albumArt: null, trackId: null };
}

function quiet(): NowPlaying {
  return { connected: true, reason: null, isPlaying: false, track: null, artist: null, albumArt: null, trackId: null };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
