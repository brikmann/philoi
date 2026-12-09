import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { useCampusVerified } from '@/hooks/use-campus-verified';
import { useAuth } from '@/lib/auth/auth-context';
import { shortSchoolName } from '@/lib/universities';

import { V2, V2_RADIUS } from './tokens';

// QA3 (10): campus email verification moved OUT of onboarding. This is where it's offered instead —
// a dismissible card on Home, for an account whose school has a known email domain and that isn't
// verified yet. Tapping it opens Settings → Campus (/campus), which owns email → code. Settings and
// the Map's own gate (useCampusVerified) remain the other ways in, so dismissing it loses nothing.
//
// Dismissal is per account on this device (AsyncStorage, keyed by user id); it never reappears once
// dismissed, and it disappears on its own the moment the profile reads verified.

const DISMISS_KEY = 'philoi_verify_campus_card_dismissed:';

export function VerifyCampusCard() {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const { verified, canVerify, university } = useCampusVerified();
  // null = still reading the flag: render nothing rather than flash the card.
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    AsyncStorage.getItem(DISMISS_KEY + userId)
      .then((v) => live && setDismissed(v === '1'))
      .catch(() => live && setDismissed(false));
    return () => {
      live = false;
    };
  }, [userId]);

  if (!userId || verified || !canVerify || dismissed !== false) return null;

  function dismiss() {
    setDismissed(true);
    if (userId) AsyncStorage.setItem(DISMISS_KEY + userId, '1').catch(() => {});
  }

  const school = university ? shortSchoolName(university) : 'your school';

  return (
    <View style={styles.card}>
      <Pressable
        style={styles.body}
        onPress={() => router.push('/campus')}
        accessibilityRole="button"
        accessibilityLabel={`Verify your ${school} email`}>
        <View style={styles.icon}>
          <Icon name="campus" size={18} color={V2.ember2} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.title}>Verify your {school} email</Text>
          <Text style={styles.sub}>Unlocks the campus Map and Campus board. Takes a minute.</Text>
        </View>
        <Icon name="forward" size={14} color={V2.dim} />
      </Pressable>
      <Pressable onPress={dismiss} hitSlop={10} style={styles.close} accessibilityRole="button" accessibilityLabel="Dismiss">
        <Icon name="close" size={13} color={V2.faint} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: {
    marginHorizontal: 14,
    marginBottom: 10,
    borderRadius: V2_RADIUS.card,
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,0.35)',
    backgroundColor: V2.card,
    flexDirection: 'row',
    alignItems: 'center',
  },
  body: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingLeft: 14 },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,176,90,0.12)',
  },
  title: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  sub: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim, marginTop: 2 },
  close: { paddingHorizontal: 12, paddingVertical: 12 },
});
