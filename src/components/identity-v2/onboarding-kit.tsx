import { LinearGradient } from '@/components/ui/linear-gradient';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { Fonts } from '@/constants/theme';

import { V2, V2_EMBER_GRADIENT, V2_RADIUS } from './tokens';

// Shared pieces for the v2 onboarding run (agents/17): the ember CTA, the step indicator, the large
// field, the section label. PHILOI_v2_DIRECTION §9 — ember gradient CTA with #2a1206 text, cards
// 16–18 radius, 10.5/800 uppercase section labels.

/** The welcome is not a step: setup draws 1…7 (its internal steps 2…8 shifted down by one). */
export const ONBOARDING_TOTAL_STEPS = 8;

export function EmberCta({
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
      style={({ pressed }) => [styles.ctaWrap, disabled && styles.ctaOff, pressed && styles.ctaPressed, style]}>
      <LinearGradient colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.cta}>
        {loading ? <ActivityIndicator color={V2.onEmber} /> : <Text style={styles.ctaLabel}>{label}</Text>}
      </LinearGradient>
    </Pressable>
  );
}

export function GhostButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" style={styles.ghost} hitSlop={6}>
      <Text style={styles.ghostLabel}>{label}</Text>
    </Pressable>
  );
}

export function StepIndicator({ current, total = ONBOARDING_TOTAL_STEPS }: { current: number; total?: number }) {
  return (
    <View
      style={styles.dots}
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${current} of ${total}`}
      accessibilityValue={{ min: 1, max: total, now: current }}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={[styles.dot, i + 1 < current && styles.dotDone, i + 1 === current && styles.dotOn]} />
      ))}
    </View>
  );
}

export function V2Field({
  prefix,
  trailing,
  style,
  ...input
}: TextInputProps & { prefix?: string; trailing?: ReactNode }) {
  return (
    <View style={[styles.field, style as StyleProp<ViewStyle>]}>
      {prefix ? <Text style={styles.fieldPrefix}>{prefix}</Text> : null}
      <TextInput placeholderTextColor={V2.faint} style={styles.fieldInput} {...input} />
      {trailing}
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionLabel}>{children.toUpperCase()}</Text>
      <View style={styles.hairline} />
    </View>
  );
}

export function StepHeading({ kicker, title, sub }: { kicker?: string; title: string; sub?: string }) {
  return (
    <View style={styles.heading}>
      {kicker ? <Text style={styles.kicker}>{kicker}</Text> : null}
      <Text style={styles.title}>{title}</Text>
      {sub ? <Text style={styles.sub}>{sub}</Text> : null}
    </View>
  );
}

export const onboardingStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: V2.bg },
  body: { flex: 1, paddingHorizontal: 20 },
  footer: { paddingHorizontal: 20, paddingBottom: 14, paddingTop: 8, gap: 6 },
  error: { fontFamily: Fonts.body, fontSize: 12.5, color: '#ff6b6b', textAlign: 'center', marginTop: 6 },
  note: { fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, color: V2.dim },
  card: {
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: V2_RADIUS.card,
    padding: 14,
  },
});

const styles = StyleSheet.create({
  ctaWrap: {
    borderRadius: 16,
    shadowColor: V2.ember,
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  cta: { height: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  ctaOff: { opacity: 0.4 },
  ctaPressed: { transform: [{ scale: 0.98 }] },
  ctaLabel: { fontFamily: Fonts.black, fontSize: 16, color: V2.onEmber, letterSpacing: 0.2 },
  ghost: { alignSelf: 'center', paddingVertical: 10 },
  ghostLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.dim },
  dots: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  dot: { flex: 1, height: 4, borderRadius: 2, backgroundColor: V2.line },
  dotDone: { backgroundColor: V2.ember },
  dotOn: { backgroundColor: V2.ember2 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 54,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: 14,
    paddingHorizontal: 15,
  },
  fieldPrefix: { fontFamily: Fonts.bodySemiBold, fontSize: 16, color: V2.dim },
  fieldInput: { flex: 1, fontFamily: Fonts.body, fontSize: 16, color: V2.ink, paddingVertical: 14 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18, marginBottom: 8 },
  sectionLabel: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim },
  hairline: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: V2.line },
  heading: { marginTop: 18, marginBottom: 6 },
  kicker: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1.2, color: V2.ember2, marginBottom: 6 },
  title: { fontFamily: Fonts.black, fontSize: 26, letterSpacing: -0.4, color: V2.ink },
  sub: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 19, color: V2.dim, marginTop: 6 },
});
