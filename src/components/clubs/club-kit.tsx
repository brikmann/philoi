import { Image } from 'expo-image';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/identity-v2/tokens';
import { Fonts } from '@/constants/theme';
import type { ClubStatus } from '@/lib/api/clubs';

// Club (org) visual kit. Club accent = legend purple #B98BFF (S2 shared constraints); the student
// face is ember, the club face is purple, everywhere the two could be confused.

export const CLUB = {
  accent: V2.legend,
  deep: '#8f5bff',
  soft: 'rgba(185,139,255,0.14)',
  line: 'rgba(185,139,255,0.35)',
  onAccent: '#1a0b33',
} as const;

const CLUB_GRADIENT = ['#8f5bff', '#b98bff', '#d9c2ff'] as const;

export function ClubCta({
  label,
  onPress,
  disabled,
  loading,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(loading) }}
      style={({ pressed }) => [styles.ctaWrap, disabled && styles.off, pressed && styles.pressed, style]}>
      <LinearGradient colors={CLUB_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.cta}>
        {loading ? <ActivityIndicator color={CLUB.onAccent} /> : <Text style={styles.ctaLabel}>{label}</Text>}
      </LinearGradient>
    </Pressable>
  );
}

/** Club logo, or its initials on a purple tile when there's no logo yet. */
export function ClubLogo({ name, uri, size = 44 }: { name: string; uri: string | null; size?: number }) {
  const radius = Math.round(size * 0.28);
  if (uri) {
    return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: radius }} contentFit="cover" accessibilityIgnoresInvertColors />;
  }
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || '•';
  return (
    <View style={[styles.initials, { width: size, height: size, borderRadius: radius }]}>
      <Text style={[styles.initialsText, { fontSize: Math.round(size * 0.36) }]}>{initials}</Text>
    </View>
  );
}

/** Verified check / pending / revoked chip. */
export function ClubStatusChip({ status }: { status: ClubStatus }) {
  if (status === 'verified') {
    return (
      <View style={[styles.chip, styles.chipVerified]}>
        <Icon name="check" size={11} color={CLUB.onAccent} />
        <Text style={[styles.chipText, { color: CLUB.onAccent }]}>Verified</Text>
      </View>
    );
  }
  return (
    <View style={[styles.chip, status === 'revoked' ? styles.chipRevoked : styles.chipPending]}>
      <Text style={[styles.chipText, { color: status === 'revoked' ? '#ff6b6b' : CLUB.accent }]}>
        {status === 'revoked' ? 'Turned off' : 'Pending'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  ctaWrap: {
    borderRadius: 16,
    shadowColor: CLUB.deep,
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  cta: { height: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  ctaLabel: { fontFamily: Fonts.black, fontSize: 16, color: CLUB.onAccent, letterSpacing: 0.2 },
  off: { opacity: 0.4 },
  pressed: { transform: [{ scale: 0.98 }] },
  initials: { backgroundColor: CLUB.soft, borderWidth: 1, borderColor: CLUB.line, alignItems: 'center', justifyContent: 'center' },
  initialsText: { fontFamily: Fonts.black, color: CLUB.accent },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  chipVerified: { backgroundColor: CLUB.accent },
  chipPending: { backgroundColor: CLUB.soft, borderWidth: 1, borderColor: CLUB.line },
  chipRevoked: { backgroundColor: 'rgba(255,107,107,0.12)', borderWidth: 1, borderColor: 'rgba(255,107,107,0.4)' },
  chipText: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 0.4 },
});
