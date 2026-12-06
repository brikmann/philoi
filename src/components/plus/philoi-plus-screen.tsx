import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { PrimaryButton } from '@/components/ui/primary-button';
import { SPACE_GUTTER, SpaceHeader, SpaceSection } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, EMBER_GRADIENT, Fonts, Spacing } from '@/constants/theme';
import { usePhiloiPlus } from '@/hooks/use-philoi-plus';
import { useProductPrices } from '@/hooks/use-purchase';
import { isBillingConfigured, purchaseProduct, restorePurchases } from '@/lib/billing';
import { PHILOI_PLUS_PLANS, type PhiloiPlusPlan } from '@/lib/economy/iap';
import { getErrorMessage } from '@/lib/errors';

// ── PHILOI+ (PHILOI_v2_DIRECTION §10, agent file 19) ──
//
// One honest supporter tier: "Support the fire. Make it yours." Hero → three tiers (Semester is the
// hero) → the price line → the Free vs Philoi+ table (binary unlocks first, quantitative upgrades
// last, every row taps to a preview) → the never-pay-to-win promise → gift → restore + terms.
//
// Prices are the STORE's localized strings, never literals (see lib/billing.ts). PhiloiPlusPlan's
// listPrice exists for copy only: a build without keys, or with the products not yet created, shows
// the list price GREYED (so the tiers still read $3.99 / $14.99 / $24.99) and refuses to buy rather
// than inventing a charge. The buy button never quotes a listPrice.
//
// A cleared purchase (or a Restore that finds Philoi+) refreshes the shared usePhiloiPlus store and
// replaces this screen with /plus-success.

const GOOD = '#7CE0A3';

type PreviewKind = 'flames' | 'cards' | 'icons' | 'analytics' | 'ads' | 'archive' | 'afterglow' | 'campfires';

type Row = { key: PreviewKind; label: string; free: string | boolean; plus: string | boolean };

// Binary ✓/✗ unlocks first, quantitative upgrades last (direction §10).
const ROWS: Row[] = [
  { key: 'flames', label: 'Flame colours & flares', free: false, plus: true },
  { key: 'cards', label: 'Profile card themes', free: false, plus: true },
  { key: 'icons', label: 'Custom app icons', free: false, plus: true },
  { key: 'analytics', label: 'Personal analytics', free: false, plus: true },
  { key: 'ads', label: 'No ads', free: false, plus: true },
  { key: 'archive', label: 'Log archive', free: '8 wks', plus: '∞' },
  { key: 'afterglow', label: 'Afterglow', free: '15s', plus: '60s' },
  { key: 'campfires', label: 'Campfire size', free: '8', plus: '50' },
];

export function PhiloiPlusScreen() {
  const router = useRouter();
  const prices = useProductPrices();
  const [selected, setSelected] = useState<PhiloiPlusPlan['key']>('semester');
  const [preview, setPreview] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const { isPlus: active, refresh } = usePhiloiPlus();

  const plan = PHILOI_PLUS_PLANS.find((p) => p.key === selected) ?? PHILOI_PLUS_PLANS[1];
  const planPrice = prices[plan.productId];

  async function onBuy() {
    if (!isBillingConfigured()) {
      if (Platform.OS === 'web') {
        Alert.alert('Philoi+ is managed in the app', 'Get Philoi+ in the Philoi app on your phone. It works here as soon as it’s on.');
      } else {
        Alert.alert('Not available yet', 'Philoi+ purchases need the next native build.');
      }
      return;
    }
    setBusy(true);
    try {
      const outcome = await purchaseProduct(plan.productId);
      switch (outcome.status) {
        case 'granted':
          await refresh();
          router.replace('/plus-success');
          break;
        case 'pending':
          Alert.alert('Almost there', 'Your purchase is pending. Philoi+ turns on as soon as it clears.');
          break;
        case 'already-owned':
          Alert.alert('Already yours', 'You already have Philoi+. Try Restore if it isn’t showing.');
          break;
        case 'unavailable':
          Alert.alert('Couldn’t complete that', outcome.message);
          break;
        case 'cancelled':
          break;
      }
    } finally {
      setBusy(false);
    }
  }

  async function onRestore() {
    try {
      const { restoredPlus } = await restorePurchases();
      if (restoredPlus) {
        await refresh();
        router.replace('/plus-success');
        return;
      }
      Alert.alert('Nothing to restore', 'No Philoi+ purchase was found for this account.');
    } catch (e) {
      Alert.alert('Couldn’t restore', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <SpaceHeader title="Philoi+" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* hero */}
        <View style={styles.hero}>
          <Flame size={64} id="plusHero" />
          <Text style={styles.heroTitle}>Support the fire.{'\n'}Make it yours.</Text>
          <Text style={styles.heroSub}>
            {active ? 'You’re a supporter. Thank you for keeping it lit.' : 'Expression, your own data, and a few extras. Never power.'}
          </Text>
        </View>

        {/* tiers */}
        <View style={styles.tiers}>
          {PHILOI_PLUS_PLANS.map((p) => {
            const on = p.key === selected;
            const hero = p.key === 'semester';
            return (
              <Pressable
                key={p.key}
                onPress={() => setSelected(p.key)}
                style={[styles.tier, hero && styles.tierHero, on && styles.tierOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${p.label}${p.tag ? `, ${p.tag}` : ''}`}>
                {p.tag ? (
                  <View style={styles.tag}>
                    <Text style={styles.tagText}>{p.tag}</Text>
                  </View>
                ) : null}
                <Text style={[styles.tierLabel, on && styles.tierLabelOn]}>{p.label}</Text>
                {/* Store price when known; otherwise the list price, greyed, as copy — never a charge. */}
                <Text style={[styles.tierPrice, !prices[p.productId] && styles.tierPriceList]}>
                  {prices[p.productId] ?? p.listPrice}
                </Text>
                <Text style={styles.tierPeriod}>{p.period}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.lunch}>Less than lunch, to help support your community.</Text>

        {active ? (
          <PrimaryButton label="Customize" onPress={() => router.push('/loadout')} />
        ) : (
          <PrimaryButton
            label={planPrice ? `Get Philoi+ · ${planPrice}` : `Get Philoi+ · ${plan.label}`}
            onPress={() => void onBuy()}
            loading={busy}
            disabled={busy}
          />
        )}

        {/* comparison */}
        <SpaceSection>Free vs Philoi+</SpaceSection>
        <View style={styles.table}>
          <View style={[styles.tr, styles.thead]}>
            <Text style={[styles.td, styles.tdLabel, styles.th]}> </Text>
            <Text style={[styles.td, styles.th]}>Free</Text>
            <Text style={[styles.td, styles.th, styles.thPlus]}>Philoi+</Text>
          </View>
          {ROWS.map((r, i) => (
            <Pressable
              key={r.key}
              onPress={() => setPreview(r)}
              style={({ pressed }) => [styles.tr, i % 2 === 1 && styles.trAlt, pressed && styles.trPressed]}
              accessibilityRole="button"
              accessibilityLabel={`${r.label}: preview`}>
              <View style={[styles.td, styles.tdLabel, styles.labelCell]}>
                <Text style={styles.rowLabel}>{r.label}</Text>
                <UiGlyph name="forward" size={10} color={Colors.spaceFaint} />
              </View>
              <Cell value={r.free} />
              <Cell value={r.plus} plus />
            </Pressable>
          ))}
        </View>
        <Text style={styles.tapHint}>Tap any row to preview it.</Text>

        {/* fairness */}
        <View style={styles.fair}>
          <Text style={styles.fairTitle}>Never pay-to-win — XP & standing stay earned.</Text>
          <Text style={styles.fairBody}>
            Philoi+ never touches the leaderboards, your rank, your hours or who can find you. Every board, PR and streak is
            free and fair for everyone. Privacy controls are free too.
          </Text>
        </View>

        {/* gift */}
        <Pressable
          style={styles.gift}
          onPress={() =>
            Alert.alert('Gifting is on the way', 'Soon you’ll be able to give a friend a semester of Philoi+. We’ll let you know when it’s live.')
          }
          accessibilityRole="button">
          <Text style={styles.giftTitle}>Gift Philoi+ to a friend</Text>
          <Text style={styles.giftSub}>Coming soon</Text>
        </Pressable>

        {/* the fine print a subscription owes */}
        <Pressable onPress={() => void onRestore()} hitSlop={8} accessibilityRole="button">
          <Text style={styles.restore}>Restore purchase</Text>
        </Pressable>
        <Text style={styles.terms}>
          Monthly and Annual renew automatically until cancelled in your store account settings. Cancel anytime; you keep
          Philoi+ until the period ends.
        </Text>
        <View style={styles.links}>
          <Text style={styles.link} onPress={() => router.push({ pathname: '/legal', params: { page: 'terms' } })}>
            Terms
          </Text>
          <Text style={styles.linkDot}>·</Text>
          <Text style={styles.link} onPress={() => router.push({ pathname: '/legal', params: { page: 'privacy' } })}>
            Privacy
          </Text>
        </View>
      </ScrollView>

      <Modal visible={preview !== null} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <Pressable style={styles.scrim} onPress={() => setPreview(null)} accessibilityLabel="Close preview">
          <Pressable style={styles.sheet} onPress={() => {}}>
            {preview ? (
              <>
                <Text style={styles.sheetTitle}>{preview.label}</Text>
                <View style={styles.sheetArt}>
                  <PreviewArt kind={preview.key} />
                </View>
                <Text style={styles.sheetBody}>{PREVIEW_COPY[preview.key]}</Text>
              </>
            ) : null}
            <PrimaryButton label="Got it" variant="ghost" compact onPress={() => setPreview(null)} />
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

function Cell({ value, plus = false }: { value: string | boolean; plus?: boolean }) {
  if (typeof value === 'string') {
    return <Text style={[styles.td, styles.cellText, plus && styles.cellPlus]}>{value}</Text>;
  }
  return (
    <Text style={[styles.td, styles.cellText, value ? styles.yes : styles.no]} accessibilityLabel={value ? 'included' : 'not included'}>
      {value ? '✓' : '✗'}
    </Text>
  );
}

function Flame({ size, color, id, glow = false }: { size: number; color?: string; id: string; glow?: boolean }) {
  return (
    <Svg width={size} height={size * 1.15} viewBox={`-4 -4 ${FLAME_VIEWBOX + 8} ${FLAME_VIEWBOX + 8}`}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color ?? EMBER_GRADIENT[2]} />
          <Stop offset="1" stopColor={color ?? EMBER_GRADIENT[0]} />
        </LinearGradient>
      </Defs>
      {glow ? <Circle cx={FLAME_VIEWBOX / 2} cy={FLAME_VIEWBOX / 2 + 3} r={FLAME_VIEWBOX / 2 + 2} fill={color ?? Colors.navEmber} opacity={0.22} /> : null}
      <Path d={FLAME_PATH} fill={`url(#${id})`} />
    </Svg>
  );
}

const FLAME_COLOURS = ['#ff7a2f', '#4f9bff', '#b98bff', '#ffd166', '#ff5fa2', GOOD];
const CARD_THEMES: [string, string][] = [
  ['#2a1650', '#ff7a2f'],
  ['#0f2a4a', '#4f9bff'],
  ['#3a1030', '#ff5fa2'],
];

const PREVIEW_COPY: Record<PreviewKind, string> = {
  flames: 'Your flame, any colour, with an animated flare (Glow, Pulse, Aurora, Sparkle) tinted to match. It shows everywhere your name burns.',
  cards: 'Your profile card’s background, your way.',
  icons: 'Swap the Philoi icon on your home screen.',
  analytics: 'Your own study hours, streaks and PR trends. Only you see them; they never rank you.',
  ads: 'Philoi+ keeps your feed ad-free if ads ever arrive.',
  archive: 'Free keeps your last 8 weeks. Philoi+ keeps everything, with export.',
  afterglow: 'Longer Afterglow clips: up to 60 seconds instead of 15.',
  campfires: 'Bigger campfires: up to 50 people instead of 8.',
};

function PreviewArt({ kind }: { kind: PreviewKind }): ReactNode {
  switch (kind) {
    case 'flames':
      return (
        <View style={styles.artCol}>
          <View style={styles.artRow}>
            {FLAME_COLOURS.map((c, i) => (
              <Flame key={c} size={30} color={c} id={`pvFlame${i}`} />
            ))}
          </View>
          <View style={styles.artRow}>
            {FLAME_COLOURS.slice(0, 4).map((c, i) => (
              <Flame key={c} size={40} color={c} id={`pvFlare${i}`} glow />
            ))}
          </View>
        </View>
      );
    case 'cards':
      return (
        <View style={styles.artRow}>
          {CARD_THEMES.map(([a, b], i) => (
            <Svg key={a} width={70} height={92}>
              <Defs>
                <LinearGradient id={`pvCard${i}`} x1="0" y1="0" x2="1" y2="1">
                  <Stop offset="0" stopColor={a} />
                  <Stop offset="1" stopColor={b} />
                </LinearGradient>
              </Defs>
              <Rect width={70} height={92} rx={12} fill={`url(#pvCard${i})`} />
              <Circle cx={35} cy={34} r={13} fill="rgba(255,255,255,0.25)" />
              <Rect x={16} y={58} width={38} height={6} rx={3} fill="rgba(255,255,255,0.35)" />
            </Svg>
          ))}
        </View>
      );
    case 'icons':
      return (
        <View style={styles.artRow}>
          {['#1a1230', '#ff7a2f', '#ffd166', '#4f9bff'].map((bg, i) => (
            <View key={bg} style={[styles.appIcon, { backgroundColor: bg }]}>
              <Flame size={26} color={i === 1 ? '#2a1206' : undefined} id={`pvIcon${i}`} />
            </View>
          ))}
        </View>
      );
    case 'analytics':
      return (
        <Svg width={220} height={90}>
          {[22, 38, 30, 54, 46, 68, 60].map((h, i) => (
            <Rect key={i} x={8 + i * 30} y={84 - h} width={20} height={h} rx={4} fill={i === 6 ? Colors.gold : Colors.navEmber} opacity={i === 6 ? 1 : 0.6} />
          ))}
        </Svg>
      );
    case 'archive':
      return <Upgrade from="8 weeks" to="Forever" />;
    case 'afterglow':
      return <Upgrade from="15s" to="60s" />;
    case 'campfires':
      return <Upgrade from="8 people" to="50 people" />;
    case 'ads':
      return <Flame size={48} id={`pv${kind}`} />;
  }
}

function Upgrade({ from, to }: { from: string; to: string }) {
  return (
    <View style={styles.upgrade}>
      <Text style={styles.upFrom}>{from}</Text>
      <UiGlyph name="forward" size={16} color={Colors.spaceDim} />
      <Text style={styles.upTo}>{to}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { paddingHorizontal: SPACE_GUTTER, paddingBottom: Spacing.six, gap: Spacing.three },
  hero: { alignItems: 'center', paddingTop: Spacing.three, gap: Spacing.two },
  heroTitle: { color: Colors.ink, fontFamily: Fonts.black, fontSize: 28, lineHeight: 32, textAlign: 'center', marginTop: Spacing.two },
  heroSub: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 14, textAlign: 'center' },
  tiers: { flexDirection: 'row', gap: Spacing.two, marginTop: Spacing.two },
  tier: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    backgroundColor: 'rgba(26,18,48,0.5)',
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
    alignItems: 'center',
    gap: 2,
  },
  tierHero: { borderColor: '#5A4A1E', backgroundColor: 'rgba(255,209,102,0.07)', paddingTop: Spacing.four },
  tierOn: { borderColor: Colors.navEmber2, borderWidth: 2 },
  tag: { position: 'absolute', top: -10, backgroundColor: Colors.gold, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  tagText: { color: '#2a1206', fontFamily: Fonts.bodyBold, fontSize: 9.5, textTransform: 'uppercase' },
  tierLabel: { color: Colors.spaceDim, fontFamily: Fonts.bodyBold, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.6 },
  tierLabelOn: { color: Colors.ink },
  tierPrice: { color: Colors.ink, fontFamily: Fonts.displayHeavy, fontSize: 20, fontVariant: ['tabular-nums'] },
  tierPriceList: { color: Colors.spaceDim },
  tierPeriod: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 11 },
  lunch: { color: Colors.spaceDim, fontFamily: Fonts.bodySemiBold, fontSize: 13, textAlign: 'center' },
  table: { borderRadius: 16, borderWidth: 1, borderColor: Colors.spaceLine, overflow: 'hidden' },
  tr: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  trAlt: { backgroundColor: 'rgba(26,18,48,0.5)' },
  trPressed: { backgroundColor: 'rgba(255,122,47,0.10)' },
  thead: { backgroundColor: Colors.spacePanel, minHeight: 36 },
  td: { width: 72, textAlign: 'center' },
  tdLabel: { flex: 1, width: undefined, textAlign: 'left', paddingLeft: Spacing.three },
  labelCell: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  th: { color: Colors.spaceDim, fontFamily: Fonts.bodyBold, fontSize: 10.5, textTransform: 'uppercase', letterSpacing: 0.6 },
  thPlus: { color: Colors.gold },
  rowLabel: { color: Colors.ink, fontFamily: Fonts.bodySemiBold, fontSize: 13.5 },
  cellText: { color: Colors.spaceDim, fontFamily: Fonts.bodyBold, fontSize: 14, fontVariant: ['tabular-nums'] },
  cellPlus: { color: Colors.gold },
  yes: { color: GOOD },
  no: { color: Colors.spaceFaint },
  tapHint: { color: Colors.spaceFaint, fontFamily: Fonts.body, fontSize: 12, textAlign: 'center', marginTop: -Spacing.two },
  fair: { borderRadius: 16, borderWidth: 1, borderColor: 'rgba(124,224,163,0.35)', backgroundColor: 'rgba(124,224,163,0.08)', padding: Spacing.three, gap: 4 },
  fairTitle: { color: GOOD, fontFamily: Fonts.bodyBold, fontSize: 15 },
  fairBody: { color: Colors.ink, fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 19 },
  gift: { borderRadius: 16, borderWidth: 1, borderColor: Colors.spaceLine, padding: Spacing.three, alignItems: 'center', gap: 2 },
  giftTitle: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  giftSub: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 12 },
  restore: { color: Colors.spaceDim, fontFamily: Fonts.bodySemiBold, fontSize: 13, textAlign: 'center', textDecorationLine: 'underline' },
  terms: { color: Colors.spaceFaint, fontFamily: Fonts.body, fontSize: 11, lineHeight: 15, textAlign: 'center' },
  links: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.two },
  link: { color: Colors.spaceDim, fontFamily: Fonts.bodySemiBold, fontSize: 12, textDecorationLine: 'underline' },
  linkDot: { color: Colors.spaceFaint },
  scrim: { flex: 1, backgroundColor: 'rgba(5,3,12,0.72)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#140d26',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    padding: Spacing.four,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
  },
  sheetTitle: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 18 },
  sheetArt: { alignItems: 'center', justifyContent: 'center', minHeight: 110, borderRadius: 16, backgroundColor: 'rgba(26,18,48,0.6)', padding: Spacing.three },
  sheetBody: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 14, lineHeight: 20 },
  artCol: { gap: Spacing.three, alignItems: 'center' },
  artRow: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' },
  appIcon: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: Colors.spaceLine },
  upgrade: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  upFrom: { color: Colors.spaceDim, fontFamily: Fonts.bodyBold, fontSize: 20, textDecorationLine: 'line-through' },
  upTo: { color: Colors.gold, fontFamily: Fonts.black, fontSize: 26 },
});
