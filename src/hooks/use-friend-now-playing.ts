import type { NowPlayingTrack } from '@/components/integrations/spotify-attribution';

/** §F's `friend_activity(...).now_playing` shape, verbatim. */
export type FriendNowPlaying = { title: string; artist: string | null; art_url: string | null; spotify_url: string };

// ─────────────────────────────────────────────────────────────────────────────────────────────
// TODO(core-f): THE ONE INTEGRATION POINT FOR A FRIEND'S "LISTENING TO" (CORE-1 §E.20 / §E.24,
// mocks 28 + 33).
//
// §F owns the server half (profiles.show_now_playing, the friend_activity RPC / friend-activity edge
// function: friendship + switch check, server-side Spotify call, ~60 s cache). §E must not build any
// of it, so this returns null and every friend surface renders nothing.
//
// Wiring after merging feat/core-f-activity is a one-line swap of the body below:
//
//     return useFriendActivityOf(userId)?.now_playing ?? null;
//
// (import { useFriendActivityOf } from '@/hooks/use-friend-activity'). The only consumer is
// <FriendListeningBlock> in src/components/integrations/profile-integration-blocks.tsx, used by
// friend-profile.tsx; it already maps this shape to the card and hides it on null.
// ─────────────────────────────────────────────────────────────────────────────────────────────
export function useFriendNowPlaying(userId: string | null | undefined): FriendNowPlaying | null {
  void userId;
  return null;
}

export function friendNowPlayingToTrack(np: FriendNowPlaying | null): NowPlayingTrack | null {
  if (!np || !np.title || !np.spotify_url) return null;
  return { title: np.title, artist: np.artist, url: np.spotify_url, artUrl: np.art_url };
}
