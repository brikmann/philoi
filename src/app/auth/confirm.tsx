import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { PrimaryButton } from '@/components/ui/primary-button';
import { Screen } from '@/components/ui/screen';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';

// Where the "Confirm your email" link lands (WEB-2 §4): signUp's emailRedirectTo is
// <origin>/auth/confirm. Supabase has already confirmed the address before redirecting here; the
// client (detectSessionInUrl + PKCE, lib/supabase.ts) then swaps the ?code= for a session as it boots.
//
// • A session → "/", where the usual gates take over (handle, consent). A university address was
//   marked campus-verified server-side as the profile row was created, so onboarding skips the
//   separate campus-code step.
// • No session → the link was opened in a different browser from the one that signed up (the PKCE
//   verifier lives in that browser) or it expired. The email IS confirmed, so: sign in.
// • An error on the URL → say so, with a way back.
function readUrlError(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return query.get('error_description') ?? hash.get('error_description') ?? query.get('error') ?? hash.get('error');
}

export default function AuthConfirmScreen() {
  const router = useRouter();
  const { session, ready } = useAuth();
  const [urlError] = useState(readUrlError);

  if (!ready) return <Screen />;
  if (session) return <Redirect href="/" />;

  return (
    <Screen>
      <View style={styles.wrap}>
        <Text style={styles.title}>{urlError ? "That link didn't work" : 'Your email is confirmed'}</Text>
        <Text style={styles.body}>
          {urlError
            ? `${urlError}. Links expire after a while — sign in, or create your account again to get a new one.`
            : 'Sign in with your email and password to finish setting up.'}
        </Text>
        <PrimaryButton label="Sign in" onPress={() => router.replace('/?mode=signin' as never)} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'center', gap: Spacing.three, padding: Spacing.four },
  title: { fontFamily: Fonts.display, fontSize: 24, color: Colors.ink },
  body: { fontFamily: Fonts.body, fontSize: 15, lineHeight: 22, color: Colors.spaceDim },
});
