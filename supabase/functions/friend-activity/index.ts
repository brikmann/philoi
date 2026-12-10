// Friends' online dot + "listening" note (CORE-1 §F, migration 0323). The ONE entry point the app
// polls (every 60s while a friend list is on screen): POST { ids: string[] } -> { rows }.
//
// WHO SEES WHAT IS DECIDED IN SQL, NOT HERE. The response is friend_activity(ids) called with the
// CALLER's JWT, so the mutual-friend / block / disabled / reciprocal show_online / show_now_playing
// gates are exactly the RPC's, and a client calling the RPC directly gets the same answer minus a
// fresh Spotify read. This function only keeps the 60-second now-playing cache warm:
//
//   1. claim_now_playing_refresh(viewer, ids) — service role — returns the caller's friends whose
//      note could show (switch on, Spotify connected, app open or locked in) and whose cache row is
//      older than 60s, and stamps them claimed in the same statement. A friend on ten viewers'
//      screens costs ONE Spotify read a minute, not ten.
//   2. For each claimed friend, getNowPlaying() with THAT friend's stored grant (_shared/spotify.ts:
//      refresh token AES-GCM at rest, access token minted per read, never stored, own hourly cap).
//   3. Write back title / artist / art URL / Spotify URL — nothing else Spotify sends is kept — or
//      nulls for "nothing playing". A revoked/absent grant deletes the row. A transient failure
//      (rate limit, outage, dev-mode allowlist refusal) leaves the last answer, which
//      friend_activity stops trusting 3 minutes after the last good read.
//
// No history: the cache is one row per user, overwritten; claim_* purges rows idle for 10 minutes,
// and turning the switch off or disconnecting Spotify deletes the row (0323 triggers).
//
// Early access: only accounts on the Spotify dev-mode allowlist can hold a working connection, so
// only they can ever have a note; everyone else's read comes back `forbidden` / `not_connected`.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { corsHeaders } from '../_shared/cors.ts';
import { getNowPlaying } from '../_shared/spotify.ts';

const MAX_IDS = 200;

type FriendActivityRow = {
  user_id: string;
  online: boolean;
  last_active_bucket: string | null;
  now_playing: { title: string; artist: string | null; art_url: string | null; spotify_url: string | null } | null;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'Missing Authorization header.' }, 401);

  const userClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: userError,
  } = await userClient.auth.getUser();
  if (userError || !user) return json({ error: 'Not authenticated.' }, 401);

  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids)
    ? Array.from(new Set(body.ids.filter((x): x is string => typeof x === 'string' && UUID.test(x)))).slice(0, MAX_IDS)
    : [];
  if (ids.length === 0) return json({ rows: [] });

  // Refreshing is best-effort: the dot and the bucket never wait on Spotify being healthy.
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    await refreshNowPlaying(admin, user.id, ids);
  } catch (e) {
    console.error('[friend-activity] refresh', e instanceof Error ? e.message : e);
  }

  const { data, error } = await userClient.rpc('friend_activity', { p_ids: ids });
  if (error) {
    console.error('[friend-activity] rpc', error.message);
    return json({ error: 'Could not load activity.' }, 500);
  }
  return json({ rows: (data ?? []) as FriendActivityRow[] });
});

async function refreshNowPlaying(admin: SupabaseClient, viewerId: string, ids: string[]): Promise<void> {
  const { data: claimed, error } = await admin.rpc('claim_now_playing_refresh', { p_viewer: viewerId, p_ids: ids });
  if (error) throw new Error(error.message);
  const friendIds = ((claimed ?? []) as { user_id: string }[]).map((r) => r.user_id);

  await Promise.all(
    friendIds.map(async (friendId) => {
      const np = await getNowPlaying(admin, friendId); // never throws
      if (!np.connected && (np.reason === 'not_connected' || np.reason === 'revoked')) {
        await admin.from('spotify_now_playing_cache').delete().eq('user_id', friendId);
        return;
      }
      if (!np.connected) return; // transient: keep the last good answer; it ages out in 3 min
      const playing = np.isPlaying && !!np.track;
      await admin
        .from('spotify_now_playing_cache')
        .update({
          read_at: new Date().toISOString(),
          title: playing ? np.track : null,
          artist: playing ? np.artist : null,
          art_url: playing ? np.albumArt : null,
          // NowPlaying carries the Spotify id but not the item type, so this is always a /track/
          // link; for a podcast episode it will not resolve. If _shared/spotify.ts grows a url
          // field (§E's lock-in chip wants one), use that instead.
          spotify_url: playing && np.trackId ? `https://open.spotify.com/track/${np.trackId}` : null,
        })
        .eq('user_id', friendId);
    })
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}
