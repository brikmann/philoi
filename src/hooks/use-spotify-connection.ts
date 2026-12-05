import { useCallback, useEffect, useState } from 'react';

import { connectSpotify, disconnectSpotify, getSpotifyStatus, isSpotifySupported } from '@/lib/spotify';

// Whether this ACCOUNT has a Spotify grant — the same shape as useGoogleCalendarConnection, so
// Settings and Connected apps drive the row the same way.
export function useSpotifyConnection() {
  const supported = isSpotifySupported();
  const [connected, setConnected] = useState(false);
  const [accountName, setAccountName] = useState<string | null>(null);
  const [loading, setLoading] = useState(supported);

  const refresh = useCallback(async () => {
    if (!supported) return;
    try {
      const s = await getSpotifyStatus();
      setConnected(s.connected);
      setAccountName(s.accountName);
    } catch {
      // A failed read leaves the row on "Connect".
    }
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    getSpotifyStatus()
      .then((s) => {
        if (cancelled) return;
        setConnected(s.connected);
        setAccountName(s.accountName);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [supported]);

  const connect = useCallback(async (): Promise<boolean> => {
    const result = await connectSpotify();
    // A non-success can still be a real success that the redirect route finished (Android), so
    // re-read the server either way.
    if (result.status === 'connected') {
      setConnected(true);
      setAccountName(result.accountName);
    }
    await refresh();
    return result.status === 'connected';
  }, [refresh]);

  const disconnect = useCallback(async () => {
    await disconnectSpotify();
    setConnected(false);
    setAccountName(null);
  }, []);

  return { connected, accountName, loading, supported, connect, disconnect, refresh };
}
