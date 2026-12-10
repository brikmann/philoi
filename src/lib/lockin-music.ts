import { setLockInMusic, spotifyTrackUrl } from '@/lib/api/integrations';
import { getLockInMusicOn } from '@/lib/integration-prefs';
import { fetchNowPlaying, isSpotifySupported } from '@/lib/spotify';

/**
 * THE LOCK-IN MUSIC CHIP (CORE-1 §E.20, mock 28): record the song playing when a lock-in STARTED, so
 * the session and its Done card can say "Started to <song>". Early access only (Spotify builds), and
 * only with Settings → Integrations → Spotify → "In my lock-ins" on (device-local, default on).
 *
 * One spotify-now-playing call per start, never a poll. Fire-and-forget: nothing here may delay or
 * fail a lock-in. Stored owner-only (lock_in_music, 0324) and purged on Spotify disconnect.
 */
export function captureLockInMusic(sessionId: string): void {
  if (!isSpotifySupported()) return;
  void (async () => {
    try {
      if (!(await getLockInMusicOn())) return;
      const np = await fetchNowPlaying();
      if (!np?.connected || !np.isPlaying || !np.track || !np.trackId) return;
      await setLockInMusic(sessionId, { title: np.track, artist: np.artist, url: spotifyTrackUrl(np.trackId) });
    } catch {
      // Best-effort.
    }
  })();
}
