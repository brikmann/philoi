import { useRouter } from 'expo-router';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { PrimaryButton } from '@/components/ui/primary-button';
import { SPACE_GUTTER } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, EMBER_GRADIENT, Fonts, Spacing } from '@/constants/theme';
import { usePhiloiPlus } from '@/hooks/use-philoi-plus';

// ── PHILOI+ · WELCOME (FIX-I success mock) ──
//
// Where a cleared Philoi+ purchase (or a Restore that finds it) lands. A settled flame — still, not
// flickering: the fire is lit and staying lit — with a check badge, "Welcome to Philoi+", the four
// unlocks it confirms, "Start customizing" into the Locker, and the receipt line a subscription owes
// (where to manage or cancel it, per platform).
//
// It never claims a grant it hasn't seen: the store said yes before replacing the paywall with this
// screen, and usePhiloiPlus() keeps refreshing underneath, so the gated surfaces flip together.

const GOOD = '#7CE0A3';

const UNLOCKS: { key: string; title: string; sub: string }[] = [
  { key: 'flames', title: 'Flame colours', sub: 'Your flame, any colour, everywhere your name burns.' },
  { key: 'flares', title: 'Flares', sub: 'Glow, Pulse, Aurora, Sparkle — an aura around your flame.' },
  { key: 'cards', title: 'Profile card themes', sub: 'Your card’s background, your way.' },
  { key: 'icons', title: 'Custom app icons', sub: 'Swap the Philoi icon on your home screen.' },
];

const STORE_NAME = Platform.OS === 'ios' ? 'App Store' : 'Google Play';

export function PlusSuccessScreen() {
  const router = useRouter();
  const { isPlus, loading } = usePhiloiPlus();

  function done() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        <SettledFlame size={96} />
        <Text style={styles.kicker}>PHILOI+</Text>
        <Text style={styles.title}>Welcome to Philoi+</Text>
        <Text style={styles.sub}>Thank you for keeping the fire lit. Here’s what’s yours now.</Text>
      </View>

      <View style={styles.list}>
        {UNLOCKS.map((u) => (
          <View key={u.key} style={styles.row}>
            <View style={styles.tick}>
              <UiGlyph name="check" size={14} color="#0E0A1C" />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle}>{u.title}</Text>
              <Text style={styles.rowSub}>{u.sub}</Text>
            </View>
            <Text style={styles.unlocked}>Unlocked</Text>
          </View>
        ))}
      </View>

      {!loading && !isPlus ? (
        <Text style={styles.landing}>Finishing up with the store — your extras switch on in a moment.</Text>
      ) : null}

      <View style={styles.actions}>
        <PrimaryButton label="Start customizing" onPress={() => router.replace('/loadout')} />
        <PrimaryButton label="Done" variant="ghost" onPress={done} />
      </View>

      <Text style={styles.receipt}>
        Manage or cancel anytime in your {STORE_NAME} subscriptions. XP & standing stay earned — Philoi+ never touches
        them.
      </Text>
    </ScrollView>
  );
}

/** The flame, settled: a still ember gradient on a soft halo, with a check badge at its foot. */
function SettledFlame({ size }: { size: number }) {
  const box = FLAME_VIEWBOX + 16;
  const badge = size * 0.34;
  return (
    <View style={{ width: size * 1.3, height: size * 1.3, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size * 1.3} height={size * 1.3} viewBox={`-8 -8 ${box} ${box}`}>
        <Defs>
          <RadialGradient id="plusOkHalo" cx="50%" cy="55%" r="50%">
            <Stop offset="0" stopColor={Colors.navEmber} stopOpacity={0.35} />
            <Stop offset="1" stopColor={Colors.navEmber} stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="plusOkFlame" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={EMBER_GRADIENT[2]} />
            <Stop offset="0.55" stopColor={EMBER_GRADIENT[1]} />
            <Stop offset="1" stopColor={EMBER_GRADIENT[0]} />
          </LinearGradient>
        </Defs>
        <Circle cx={FLAME_VIEWBOX / 2} cy={FLAME_VIEWBOX / 2 + 2} r={FLAME_VIEWBOX / 2 + 8} fill="url(#plusOkHalo)" />
        <Path d={FLAME_PATH} fill="url(#plusOkFlame)" />
      </Svg>
      <View
        style={[styles.badge, { width: badge, height: badge, borderRadius: badge / 2, right: size * 0.12, bottom: size * 0.1 }]}
        accessibilityLabel="Confirmed">
        <UiGlyph name="check" size={badge * 0.55} color="#0E0A1C" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0E0A1C' },
  content: { paddingHorizontal: SPACE_GUTTER, paddingTop: Spacing.six, paddingBottom: Spacing.six, gap: Spacing.four },
  hero: { alignItems: 'center', gap: Spacing.two },
  kicker: { color: Colors.gold, fontFamily: Fonts.bodyBold, fontSize: 11, letterSpacing: 1.6, marginTop: Spacing.two },
  title: { color: Colors.ink, fontFamily: Fonts.black, fontSize: 30, lineHeight: 34, textAlign: 'center' },
  sub: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  badge: {
    position: 'absolute',
    backgroundColor: GOOD,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#0E0A1C',
  },
  list: { borderRadius: 16, borderWidth: 1, borderColor: Colors.spaceLine, backgroundColor: Colors.spacePanel, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.three,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.spaceLine,
  },
  tick: { width: 24, height: 24, borderRadius: 12, backgroundColor: GOOD, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  rowSub: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 17 },
  unlocked: { color: Colors.gold, fontFamily: Fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.6, textTransform: 'uppercase' },
  landing: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 12.5, textAlign: 'center' },
  actions: { gap: Spacing.two },
  receipt: { color: Colors.spaceFaint, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, textAlign: 'center' },
});
