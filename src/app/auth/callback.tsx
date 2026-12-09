import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/ui/primary-button';
import { Screen } from '@/components/ui/screen';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';

// The OAuth redirect lands here after Google / Apple sign-in.
//
// Native (philoi://auth/callback): expo-web-browser's openAuthSessionAsync already captured the
// token from this URL in providers.ts, so this screen's only job is to not be a dead end.
//
// Web (<origin>/auth/callback): the Supabase client lifted the session out of this URL as it booted
// (detectSessionInUrl, lib/supabase.ts). A failed handshake comes back as error /
// error_description on the URL instead, and is shown here rather than dropping silently to sign-in.
//
// Either way it waits for auth to settle (`ready`: the web code exchange is async), then goes to "/"
// with a session or to sign-in without one. Redirecting to "/" before the session existed left an
// unauthenticated visit on a blank page: "/" is behind a guard that never resolved to sign-in from here.
function readWebOAuthError(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const description = query.get('error_description') ?? hash.get('error_description');
  const code = query.get('error') ?? hash.get('error');
  return description || code || null;
}

export default function AuthCallbackScreen() {
  const router = useRouter();
  const { session, ready } = useAuth();
  // Read once, on first render: the redirect rewrites the URL.
  const [webError] = useState(readWebOAuthError);

  if (!webError) {
    if (!ready) return <Screen />;
    return <Redirect href={session ? '/' : '/sign-in'} />;
  }

  return (
    <Screen style={styles.container}>
      <View style={styles.body}>
        <Text style={styles.title}>Sign-in didn&apos;t finish</Text>
        <Text style={styles.reason}>{webError}</Text>
      </View>
      <PrimaryButton label="Back to sign in" onPress={() => router.replace('/sign-in')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
    paddingVertical: Spacing.six,
  },
  body: {
    alignItems: 'center',
    marginBottom: Spacing.six,
  },
  title: {
    fontFamily: Fonts.display,
    fontSize: 24,
    color: Colors.ink,
    marginBottom: Spacing.two,
  },
  reason: {
    fontFamily: Fonts.body,
    fontSize: 15,
    color: Colors.ink,
    opacity: 0.75,
    textAlign: 'center',
  },
});
