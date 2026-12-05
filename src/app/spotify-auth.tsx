import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Screen } from '@/components/ui/screen';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { completeSpotifyAuth } from '@/lib/spotify';

// The Spotify OAuth return target (philoi://spotify-auth?code=...&state=...), which the
// spotify-oauth-callback relay 302s to. A real route for the same reason gcal-auth.tsx is one: on
// Android expo-router can win the race for this URL, and without a route a successful consent
// lands on "Unmatched Route". completeSpotifyAuth is idempotent per code, so whichever path loses
// does nothing.
export default function SpotifyAuthScreen() {
  const router = useRouter();
  const { code, state, error: spotifyError } = useLocalSearchParams<{ code?: string; state?: string; error?: string }>();
  const [status, setStatus] = useState<'working' | 'done' | 'error'>('working');
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (spotifyError || !code) {
        setStatus('done');
        return;
      }
      try {
        const result = await completeSpotifyAuth(code, state);
        if (cancelled) return;
        setStatus('done');
        if (result.status === 'connected') setAccount(result.accountName);
      } catch (e) {
        if (cancelled) return;
        setError(getErrorMessage(e, 'Could not finish connecting Spotify.'));
        setStatus('error');
      } finally {
        setTimeout(() => {
          if (!cancelled) router.replace('/connected-apps');
        }, 900);
      }
    }
    run();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once for this one redirect
  }, []);

  return (
    <Screen>
      <View style={styles.container}>
        {status === 'working' && (
          <>
            <ActivityIndicator size="large" color={Colors.coral} />
            <Text style={styles.title}>Connecting Spotify…</Text>
          </>
        )}
        {status === 'done' && !error && (
          <>
            <Ionicons name="checkmark-circle" size={40} color={Colors.green} />
            <Text style={styles.title}>Connected</Text>
            {account ? <Text style={styles.body}>{account}</Text> : null}
          </>
        )}
        {error && (
          <>
            <Ionicons name="alert-circle" size={40} color={Colors.coral} />
            <Text style={styles.title}>Couldn’t connect</Text>
            <Text style={styles.body}>{error}</Text>
          </>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.five,
  },
  title: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 16,
    color: Colors.ink,
    textAlign: 'center',
  },
  body: {
    fontFamily: Fonts.body,
    fontSize: 13,
    color: Colors.muted,
    textAlign: 'center',
    lineHeight: 19,
  },
});
