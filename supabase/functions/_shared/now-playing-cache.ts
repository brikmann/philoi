// ONE SPOTIFY READ, TWO USES (spec 24 #6b).
//
// A member's Spotify budget is ONE counter: _shared/spotify.ts caps getNowPlaying at 120 reads per
// rolling hour per member (withinRateLimit/recordFetch), whichever function asks. Two things spend
// it for the same person:
//   • their OWN polls — spotify-player `now` every 30 s during a lock-in (120/h on its own), and
//     spotify-now-playing every 30 s while Settings → Spotify is open;
//   • their FRIENDS' views — friend-activity refreshes the cache at most once per 60 s per member
//     (claim_now_playing_refresh), however many friends are looking.
// Separately each fits; together a lock-in (120/h) plus friends viewing (up to 60/h) is 180/h, and
// the member's own lock-in player would go `rate_limited` ~40 minutes into the hour.
//
// So an owner read also feeds the friends' cache. Writing fetched_at = now makes the claim gate
// (`fetched_at <= now() - 60 s`) skip this member while they poll for themselves, so friends' views
// cost no extra Spotify call. Worst case becomes max(own polling, 60/h) — never more than the cap.
//
// Only for members with "Share what I'm listening to" on: nobody else's listening is stored, and the
// 0323 trigger deletes the row the moment the switch goes off or Spotify is disconnected. Viewers
// never call Spotify — friend_activity only ever reads this table.
//
// Best-effort and never throws: the owner's response must not wait on, or fail because of, this.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import type { NowPlaying } from './spotify.ts';

export async function shareOwnNowPlaying(admin: SupabaseClient, userId: string, np: NowPlaying): Promise<void> {
  try {
    if (!np.connected) {
      // A dead grant clears the shared song; a transient miss (rate limit, outage) keeps the last
      // good answer, which friend_activity stops trusting 2 minutes after it was read (0343).
      if (np.reason === 'not_connected' || np.reason === 'revoked') {
        await admin.from('spotify_now_playing_cache').delete().eq('user_id', userId);
      }
      return;
    }

    const { data: prof } = await admin.from('profiles').select('show_now_playing').eq('id', userId).maybeSingle<{ show_now_playing: boolean | null }>();
    if (prof?.show_now_playing !== true) return;

    const playing = np.isPlaying && !!np.track;
    const at = new Date().toISOString();
    await admin.from('spotify_now_playing_cache').upsert(
      {
        user_id: userId,
        fetched_at: at,
        read_at: at,
        title: playing ? np.track : null,
        artist: playing ? np.artist : null,
        art_url: playing ? np.albumArt : null,
        // Same rule as friend-activity: NowPlaying has no item type, so this is a /track/ link.
        spotify_url: playing && np.trackId ? `https://open.spotify.com/track/${np.trackId}` : null,
      },
      { onConflict: 'user_id' }
    );
  } catch (e) {
    console.error('[now-playing-cache] share', e instanceof Error ? e.message : e);
  }
}
