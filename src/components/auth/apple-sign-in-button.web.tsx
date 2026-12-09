import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';

import type { AppleSignInButtonProps } from './apple-sign-in-button';

// Web: expo-apple-authentication's button has no web rendering, so this draws Apple's white
// "Sign in with Apple" style (black logo and label on white) to the same size as the native one.
// The press runs the Supabase OAuth redirect (providers.ts → signInWithApple on web).
export function AppleSignInButton({ kind, cornerRadius, style, onPress }: AppleSignInButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.btn, { borderRadius: cornerRadius }, pressed && styles.pressed, style]}
    >
      <Ionicons name="logo-apple" size={18} color="#000000" />
      <Text style={styles.label}>{kind === 'sign-in' ? 'Sign in with Apple' : 'Continue with Apple'}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
  },
  pressed: {
    opacity: 0.9,
  },
  label: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000000',
  },
});
