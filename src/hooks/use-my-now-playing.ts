import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import type { NowPlayingTrack } from '@/components/integrations/spotify-attribution';
import { spotifyTrackUrl } from '@/lib/api/integrations';
import { fetchNowPlaying, isSpotifySupported } from '@/lib/spotify';

/** Spotify asks clients not to poll faster than this (spotify-now-playing's MAX_FETCHES_PER_HOUR). */
const POLL_MS = 30_000;

export type MyNowPlaying = {
  /** Null while nothing is playing (or Spotify isn't connected). */
  track: NowPlayingTrack | null;
  connected: boolean;
  loaded: boolean;
};

/**
 * What the signed-in member is playing, from the deployed spotify-now-playing edge function
 * (CORE-1 §E.20). Polls every 30 s ONLY while the calling screen is focused, and never at all when
 * `enabled` is false or this build has no Spotify (early access: SPOTIFY_CLIENT_ID builds only).
 * Owner only — this never reads anyone else.
 */
export function useMyNowPlaying(enabled: boolean): MyNowPlaying {
  const active = enabled && isSpotifySupported();
  const [state, setState] = useState<MyNowPlaying>({ track: null, connected: false, loaded: false });

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      let live = true;
      const tick = async () => {
        const np = await fetchNowPlaying();
        if (!live) return;
        const track =
          np && np.connected && np.isPlaying && np.track && np.trackId
            ? { title: np.track, artist: np.artist, url: spotifyTrackUrl(np.trackId), artUrl: np.albumArt }
            : null;
        setState({ track, connected: Boolean(np?.connected), loaded: true });
      };
      void tick();
      const id = setInterval(() => void tick(), POLL_MS);
      return () => {
        live = false;
        clearInterval(id);
      };
    }, [active])
  );

  return active ? state : { track: null, connected: false, loaded: true };
}
