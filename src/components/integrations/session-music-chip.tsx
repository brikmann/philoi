import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { LockInMusicChip } from '@/components/integrations/spotify-attribution';
import { fetchSessionMusic, type LockInMusic } from '@/lib/api/integrations';
import { isSpotifySupported } from '@/lib/spotify';

/**
 * "Started to <song>" on the RUNNING lock-in (CORE-1 §E.20, mock 28). The capture at start is
 * fire-and-forget, so read once now and once more a few seconds later; never a poll. Spotify builds
 * only; owner-only read. Renders nothing without a song.
 */
export function SessionMusicChip({ sessionId }: { sessionId: string | null | undefined }) {
  const [music, setMusic] = useState<LockInMusic | null>(null);
  useEffect(() => {
    if (!sessionId || !isSpotifySupported()) return;
    let live = true;
    const read = () =>
      fetchSessionMusic(sessionId).then((m) => {
        if (live && m) setMusic(m);
      });
    void read();
    const retry = setTimeout(() => void read(), 6000);
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [sessionId]);
  if (!music) return null;
  return <LockInMusicChip title={music.title} url={music.url} style={styles.chip} />;
}

const styles = StyleSheet.create({ chip: { marginTop: 10 } });
