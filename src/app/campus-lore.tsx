import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Crest } from '@/components/crest';
import { Colors, Fonts } from '@/constants/theme';
import { getCampusLore, type CampusLore } from '@/lib/api/campus-lore';

// ── CAMPUS LORE SCREEN (PHILOI_v2_DIRECTION §8) ──
//
// "You're a {mascot}." A reveal in the gravity of the Weekly Log / Afterglow screens, re-themed in
// the school's own brand colours. Reached from onboarding's "See your campus lore" button, which
// passes the selected university as `?school=`. Net-new, additive, no backend: the lore comes from
// getCampusLore (a stub today; an API call tomorrow — see campus-lore.ts).

export default function CampusLoreScreen() {
  const router = useRouter();
  const { school } = useLocalSearchParams<{ school?: string }>();
  const { width } = useWindowDimensions();
  const [lore, setLore] = useState<CampusLore | null>(null);

  useEffect(() => {
    let alive = true;
    void getCampusLore(school ?? null).then((l) => {
      if (alive) setLore(l);
    });
    return () => {
      alive = false;
    };
  }, [school]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!lore) {
    return <SafeAreaView style={styles.loading} />;
  }

  const { primary, secondary } = lore.colors;
  const hasStats = lore.founded > 0 || !!lore.location;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* full-bleed brand backdrop: vertical wash + gold halo behind the crest */}
      <Svg style={StyleSheet.absoluteFill} width={width} height="100%" pointerEvents="none">
        <Defs>
          <LinearGradient id="wash" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={primary} stopOpacity={0.9} />
            <Stop offset="0.5" stopColor="#1a0e2e" />
            <Stop offset="1" stopColor="#120a20" />
          </LinearGradient>
          <RadialGradient id="halo" cx="50%" cy="22%" r="42%">
            <Stop offset="0" stopColor={secondary} stopOpacity={0.5} />
            <Stop offset="0.6" stopColor={secondary} stopOpacity={0.12} />
            <Stop offset="1" stopColor={secondary} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#wash)" />
        <Circle cx="50%" cy="22%" r="46%" fill="url(#halo)" />
      </Svg>

      <Pressable onPress={close} hitSlop={12} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
        <Svg width={22} height={22} viewBox="0 0 24 24">
          <Path d="M6 6l12 12M18 6L6 18" stroke="#efe6ff" strokeWidth={2.4} strokeLinecap="round" />
        </Svg>
      </Pressable>

      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.crestWrap}>
          <Crest primary={primary} secondary={secondary} size={150} />
        </View>

        {lore.generic ? (
          // No built-in lore for this school yet: say so, never "You're a Student".
          <>
            <Text style={[styles.mascot, { color: secondary }]}>{lore.school}</Text>
            <Text style={styles.school}>your lore is still being written.</Text>
          </>
        ) : (
          <>
            <Text style={styles.youAre}>You&apos;re a</Text>
            <Text style={[styles.mascot, { color: secondary }]}>{titleCase(lore.mascot)}</Text>
            <Text style={styles.school}>{lore.school}</Text>
          </>
        )}
        {hasStats ? (
          <View style={styles.colrow}>
            <View style={[styles.sw, { backgroundColor: primary }]} />
            <View style={[styles.sw, { backgroundColor: secondary }]} />
            <Text style={styles.colText}>{lore.location}</Text>
          </View>
        ) : null}

        {hasStats ? (
          <View style={styles.stats}>
            {lore.founded > 0 ? <Stat value={String(lore.founded)} label="FOUNDED" accent={secondary} /> : null}
            {lore.location ? <Stat value={lore.location.split(',')[0]} label="HOME" accent={secondary} /> : null}
            {lore.namesake ? <Stat value="Named after" label={lore.namesake} accent={secondary} small /> : null}
          </View>
        ) : null}

        <Text style={[styles.sec, { color: secondary }]}>Heritage</Text>
        <Text style={styles.para}>{lore.heritage}</Text>

        {lore.knownFor.length > 0 ? (
          <>
            <Text style={[styles.sec, { color: secondary }]}>Known for</Text>
            {lore.knownFor.map((line, i) => (
              <View key={i} style={styles.kRow}>
                <View style={[styles.kDot, { backgroundColor: secondary }]} />
                <Text style={styles.kText}>{line}</Text>
              </View>
            ))}
          </>
        ) : null}

        <Pressable onPress={close} style={({ pressed }) => [styles.cta, { backgroundColor: secondary }, pressed && styles.pressed]}>
          <Text style={styles.ctaText}>Join the fire</Text>
        </Pressable>
        <Text style={styles.note}>Campus lore · colours auto-matched to your school</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function Stat({ value, label, accent, small }: { value: string; label: string; accent: string; small?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statN, { color: accent }, small && styles.statNSmall]}>{value}</Text>
      <Text style={styles.statL}>{label}</Text>
    </View>
  );
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: '#120a20' },
  root: { flex: 1, backgroundColor: '#120a20' },
  close: { position: 'absolute', top: 48, left: 16, zIndex: 10, width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 22, paddingTop: 26, paddingBottom: 40, alignItems: 'center' },
  crestWrap: { marginBottom: 6 },
  youAre: { fontFamily: Fonts.bodyBold, fontSize: 12, letterSpacing: 1.5, textTransform: 'uppercase', color: Colors.muted, marginTop: 10 },
  mascot: { fontFamily: Fonts.black, fontSize: 34, letterSpacing: -0.5, marginTop: 2, textAlign: 'center' },
  school: { fontFamily: Fonts.bodyBold, fontSize: 14, color: '#efe6ff', marginTop: 8, textAlign: 'center' },
  colrow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 10, borderWidth: 1, borderColor: 'rgba(255,209,102,0.25)', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  sw: { width: 13, height: 13, borderRadius: 7, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
  colText: { fontFamily: Fonts.bodyBold, fontSize: 11, color: Colors.muted },
  stats: { flexDirection: 'row', alignSelf: 'stretch', marginTop: 18, borderWidth: 1, borderColor: 'rgba(255,209,102,0.25)', borderRadius: 14, backgroundColor: 'rgba(26,14,40,0.5)' },
  stat: { flex: 1, alignItems: 'center', paddingVertical: 11, paddingHorizontal: 4 },
  statN: { fontFamily: Fonts.black, fontSize: 15 },
  statNSmall: { fontSize: 11 },
  statL: { fontFamily: Fonts.bodyBold, fontSize: 8.5, color: Colors.muted, marginTop: 3, letterSpacing: 0.3, textAlign: 'center' },
  sec: { fontFamily: Fonts.bodyBold, fontSize: 10.5, letterSpacing: 1, textTransform: 'uppercase', alignSelf: 'flex-start', marginTop: 20, marginBottom: 9 },
  para: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 21, color: '#e5dcf4', alignSelf: 'flex-start' },
  kRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, alignSelf: 'stretch', paddingVertical: 4 },
  kDot: { width: 7, height: 7, borderRadius: 4, marginTop: 6, flexShrink: 0 },
  kText: { flex: 1, fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 18, color: '#e5dcf4' },
  cta: { alignSelf: 'stretch', alignItems: 'center', borderRadius: 15, paddingVertical: 15, marginTop: 22 },
  ctaText: { fontFamily: Fonts.black, fontSize: 15, color: '#2a1a06' },
  pressed: { opacity: 0.85 },
  note: { fontFamily: Fonts.body, fontSize: 10, color: Colors.muted, marginTop: 14, textAlign: 'center' },
});
