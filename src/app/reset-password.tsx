import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { PrimaryButton } from '@/components/ui/primary-button';
import { Screen } from '@/components/ui/screen';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';
import { MIN_PASSWORD } from '@/lib/auth/email-password';
import { supabase } from '@/lib/supabase';

// Set a new password from the reset email (WEB-2 §4). resetPasswordForEmail's redirectTo is
// <origin>/reset-password; the client swaps the link's ?code= for a recovery session as it boots.
//
// This is also how phone accounts get onto the web: an account made with Apple or Google has no
// password, and setting one here adds it to THAT account — same user id, same data.
//
// No session → the link was opened in another browser (the PKCE verifier lives in the one that
// asked) or it expired: ask for a new one.

export default function ResetPasswordScreen() {
  const router = useRouter();
  const { session, ready } = useAuth();
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (!ready) return <Screen />;
  if (done) return <Redirect href="/" />;

  if (!session) {
    return (
      <Screen>
        <View style={styles.wrap}>
          <Text style={styles.title}>This reset link has expired</Text>
          <Text style={styles.body}>
            Reset links work once, for a short time, in the browser you asked from. Ask for a new one.
          </Text>
          <PrimaryButton label="Send a new link" onPress={() => router.replace('/?mode=reset' as never)} />
        </View>
      </Screen>
    );
  }

  async function save() {
    setError(null);
    if (password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setBusy(true);
    const { error: e } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (e) {
      setError(
        (e as { code?: string }).code === 'same_password'
          ? 'That is your current password — pick a new one.'
          : (e as { code?: string }).code === 'weak_password'
            ? 'Pick a stronger password — that one is too common or too short.'
            : "Couldn't save it. Try again.",
      );
      return;
    }
    setDone(true);
  }

  return (
    <Screen>
      <View style={styles.wrap}>
        <Text style={styles.title}>Set a new password</Text>
        <Text style={styles.body}>At least {MIN_PASSWORD} characters. You&apos;ll stay signed in.</Text>
        <View style={[styles.field, error && styles.fieldInvalid]}>
          <TextInput
            value={password}
            onChangeText={setPassword}
            onSubmitEditing={() => void save()}
            secureTextEntry={!show}
            autoFocus
            autoComplete="new-password"
            autoCapitalize="none"
            placeholder="New password"
            placeholderTextColor="#7A6E93"
            accessibilityLabel="New password"
            style={styles.input}
          />
          <Pressable onPress={() => setShow((s) => !s)} accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} style={styles.show}>
            <Text style={styles.showLabel}>{show ? 'Hide' : 'Show'}</Text>
          </Pressable>
        </View>
        {error && <Text style={styles.error}>{error}</Text>}
        <PrimaryButton label={busy ? 'Saving…' : 'Save password'} onPress={() => void save()} disabled={busy} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'center', gap: Spacing.three, padding: Spacing.four },
  title: { fontFamily: Fonts.display, fontSize: 24, color: Colors.ink },
  body: { fontFamily: Fonts.body, fontSize: 15, lineHeight: 22, color: Colors.spaceDim },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(169,156,189,0.28)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  fieldInvalid: { borderColor: '#FF8A8A' },
  input: { flex: 1, height: 50, paddingHorizontal: Spacing.three, fontFamily: Fonts.body, fontSize: 15, color: Colors.ink },
  show: { paddingHorizontal: Spacing.three, height: 50, justifyContent: 'center' },
  showLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: '#A99CBD' },
  error: { fontFamily: Fonts.body, fontSize: 13, color: '#FF8A8A' },
});
