import type { NowPlayingTrack } from '@/components/integrations/spotify-attribution';
import { useFriendActivityOf } from '@/hooks/use-friend-activity';

/** §F's `friend_activity(...).now_playing` shape, verbatim. */
export type FriendNowPlaying = { title: string; artist: string | null; art_url: string | null; spotify_url: string | null };

// A friend's "Listening to" (CORE-1 §E.20 / §E.24, mocks 28 + 33), read from §F's shared
// friend_activity store (friendship + show_now_playing checked server-side, ~60 s cache). The only
// consumer is <FriendListeningBlock> in profile-integration-blocks.tsx, which hides on null.
export function useFriendNowPlaying(userId: string | null | undefined): FriendNowPlaying | null {
  return useFriendActivityOf(userId)?.now_playing ?? null;
}

export function friendNowPlayingToTrack(np: FriendNowPlaying | null): NowPlayingTrack | null {
  if (!np || !np.title || !np.spotify_url) return null;
  return { title: np.title, artist: np.artist, url: np.spotify_url, artUrl: np.art_url };
}
