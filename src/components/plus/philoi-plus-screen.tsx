import { LinearGradient as ExpoLinearGradient } from '@/components/ui/linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';

import { FLAME_MIRROR_TRANSFORM, FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { Icon } from '@/components/ui/icon';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { usePhiloiPlus } from '@/hooks/use-philoi-plus';
import { fetchProductQuotes, isBillingConfigured, purchaseProduct, restorePurchases, type ProductQuote } from '@/lib/billing';
import { getItem } from '@/lib/economy/catalog';
import { rampFor, type FlameRamp } from '@/lib/economy/flame-ramp';
import { PHILOI_PLUS_PLANS, plusSavingsPercent, type PhiloiPlusPlan } from '@/lib/economy/iap';
import { getErrorMessage } from '@/lib/errors';
import { shippedBenefitBuckets } from '@/lib/plus-benefits';

// ── PHILOI+ PAYWALL (B1_DECISIONS §9, mock "9 PAYWALL" in LAUNCH_REDESIGN_v2.html) ──
//
// Top to bottom: close X, a flame preview with a colourway carousel (swipe the flame or tap a dot),
// "Philoi+", the two benefit buckets (PHILOI_PLUS_SPEC §2: only SHIPPED lines render, see
// lib/plus-benefits.ts), three plans (Semester preselected), a white Continue, and the fine print
// (never pay-to-win · restore · terms · privacy).
//
// 🔴 SAVE N%. Worked out from the LIVE store prices of Monthly vs the plan (rounded down), and hidden
// whenever either price is missing: a fallback list price never backs a savings claim.
//
// 🔴 OPAQUE. `paywall` is an iOS native modal, which is NOT layered over the root ScreenBackground —
// a transparent screen shows the modal's default white under white text (QA B2.1). This screen
// paints its own twilight gradient over a solid base, so it is readable whatever the route config.
//
// 🔴 PRICES. The store's localized priceString (RevenueCat current offering) is the price. The list
// prices in PHILOI_PLUS_PLANS show ONLY when the store can't answer for a plan (no keys in this
// build, offering failed or timed out, or the product isn't in the offering yet), and then the
// screen says "Prices confirmed at checkout" — the store sheet always shows the real charge.
//
// 🔴 FAILURE IS EXPECTED until the products exist in the stores + RevenueCat (QA A1). An
// 'unavailable' purchase is a calm inline line under Continue, the button goes back to idle, and
// nothing is charged. A cleared purchase (or a Restore that finds Philoi+) refreshes the shared
// usePhiloiPlus store and replaces this screen with /plus-success.

const BASE = '#0E0A1C';
const TOP = '#1d1338';
const SEL = '#FFB05A';
const BEN = '#C9BFE6';
const X_INK = '#A99CBD';

/**
 * Below this window height the hero tightens (less top air, smaller flame) so all three plans clear
 * the sticky footer on first paint. Device audit D: on a 360x800dp Android the Annual row sat
 * half-hidden under Continue, and a swipe on the flame pages the carousel instead of the screen, so
 * people never found the third plan. Taller phones keep the full mock hero.
 */
const COMPACT_HERO_BELOW = 860;

/** How long the offering gets before the screen falls back to list prices. */
const PRICE_TIMEOUT_MS = 8000;

// The preview recolours the flame with REAL colourways from the catalog (the same ramp the live
// flame draws via rampFor), led by the stock ember everyone has. A missing id just drops out.
const COLOURWAY_IDS = ['flame-solar-flare', 'flame-electric-cyan', 'flame-cosmic-purple'];
type Colourway = { key: string; name: string; ramp: FlameRamp; dot: string };
const STOCK: Colourway = {
  key: 'stock',
  name: 'Ember',
  ramp: { outer: '#E0612C', mid: '#F2A33C', core: '#FFD27A' },
  dot: '#FF7A2F',
};
const COLOURWAYS: Colourway[] = [
  STOCK,
  ...COLOURWAY_IDS.flatMap((id) => {
    const item = getItem(id);
    if (!item || item.art.kind !== 'flame') return [];
    const ramp = rampFor(item as { art: { from: string; to: string } });
    return [{ key: id, name: item.name, ramp, dot: ramp.mid }];
  }),
];

const BENEFIT_BUCKETS = shippedBenefitBuckets();

type PriceState = { status: 'loading' | 'done'; prices: Record<string, ProductQuote> };

/** The store's quote for a plan. Android subscription ids can come back as `productId:basePlan`. */
function storeQuote(prices: Record<string, ProductQuote>, productId: string): ProductQuote | undefined {
  if (prices[productId]) return prices[productId];
  const key = Object.keys(prices).find((k) => k.startsWith(`${productId}:`));
  return key ? prices[key] : undefined;
}

function storePrice(prices: Record<string, ProductQuote>, productId: string): string | undefined {
  return storeQuote(prices, productId)?.priceString;
}

function useStorePrices(): PriceState {
  // No keys in this build → there is nothing to wait for; go straight to the fallbacks.
  const [state, setState] = useState<PriceState>(() =>
    isBillingConfigured() ? { status: 'loading', prices: {} } : { status: 'done', prices: {} }
  );

  useEffect(() => {
    if (!isBillingConfigured()) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) setState((s) => (s.status === 'loading' ? { status: 'done', prices: {} } : s));
    }, PRICE_TIMEOUT_MS);
    fetchProductQuotes()
      .then((p) => {
        if (!cancelled) setState({ status: 'done', prices: p });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'done', prices: {} });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return state;
}

export function PhiloiPlusScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const compact = windowHeight < COMPACT_HERO_BELOW;
  const { status: priceStatus, prices } = useStorePrices();
  const { isPlus: active, refresh } = usePhiloiPlus();
  const [selected, setSelected] = useState<PhiloiPlusPlan['key']>('semester');
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const plan = PHILOI_PLUS_PLANS.find((p) => p.key === selected) ?? PHILOI_PLUS_PLANS[1];
  const loading = priceStatus === 'loading';
  const usingFallback = !loading && PHILOI_PLUS_PLANS.some((p) => !storePrice(prices, p.productId));
  const quotes = Object.fromEntries(PHILOI_PLUS_PLANS.map((p) => [p.productId, storeQuote(prices, p.productId)]));

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  async function onContinue() {
    if (busy) return;
    setNotice(null);
    if (!isBillingConfigured()) {
      // WEB-2: the web build has no store; Philoi+ is bought in the app and shows up here.
      setNotice(
        Platform.OS === 'web'
          ? 'Get Philoi+ in the Philoi app on your phone. It works here as soon as it’s on.'
          : 'Purchases aren’t available in this build yet.'
      );
      return;
    }
    setBusy(true);
    try {
      const outcome = await purchaseProduct(plan.productId);
      switch (outcome.status) {
        case 'granted':
          await refresh();
          router.replace({ pathname: '/plus-success', params: { plan: plan.key } });
          return;
        case 'pending':
          Alert.alert('Almost there', 'Your purchase is pending. Philoi+ turns on as soon as it clears.');
          break;
        case 'already-owned':
          Alert.alert('Already yours', 'You already have Philoi+. Try Restore purchases if it isn’t showing.');
          break;
        case 'unavailable':
          // Expected until the plans exist in the store + RevenueCat offering (QA A1).
          setNotice(`${plan.label} isn’t available from the store just yet. You haven’t been charged.`);
          break;
        case 'cancelled':
          break;
      }
    } catch (e) {
      setNotice(getErrorMessage(e, 'Something went wrong. You haven’t been charged.'));
    } finally {
      setBusy(false);
    }
  }

  async function onRestore() {
    if (restoring) return;
    setRestoring(true);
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
    } finally {
      setRestoring(false);
    }
  }

  return (
    <View style={styles.root}>
      <ExpoLinearGradient colors={[TOP, BASE]} locations={[0, 0.7]} style={StyleSheet.absoluteFill} pointerEvents="none" />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + (compact ? 14 : 46) }]}
        showsVerticalScrollIndicator={false}>
        <ColourwayCarousel compact={compact} />

        <Text style={styles.title} accessibilityRole="header">
          Philoi+
        </Text>

        <View style={styles.benefits}>
          {BENEFIT_BUCKETS.map((g) => (
            <View key={g.bucket} style={styles.bucket}>
              <Text style={styles.bucketTitle} accessibilityRole="header">
                {g.title.toUpperCase()}
              </Text>
              {g.items.map((b) => (
                <View key={b.key} style={styles.benefitRow}>
                  <Icon name={b.icon} size={15} color={SEL} />
                  <Text style={styles.benefit}>{b.label}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>

        {active ? (
          <Text style={styles.member}>You’re a member. Thank you for keeping the fire lit.</Text>
        ) : (
          <View style={styles.plans} accessibilityRole="radiogroup">
            {PHILOI_PLUS_PLANS.map((p) => {
              const on = p.key === selected;
              const price = storePrice(prices, p.productId) ?? (loading ? null : p.listPrice);
              const save = plusSavingsPercent(p, quotes);
              const badge = save ? `Save ${save}%` : null;
              return (
                <Pressable
                  key={p.key}
                  onPress={() => {
                    setSelected(p.key);
                    setNotice(null);
                  }}
                  style={({ pressed }) => [styles.plan, on && styles.planSel, pressed && !on && styles.planPressed]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={[p.label, badge, p.caption, price ? `${price} ${p.period}` : null].filter(Boolean).join(', ')}>
                  <View style={styles.planLeft}>
                    <View style={styles.planTop}>
                      <Text style={styles.planLabel}>{p.label}</Text>
                      {badge ? (
                        <View style={styles.badge}>
                          <Text style={styles.badgeText}>{badge}</Text>
                        </View>
                      ) : null}
                    </View>
                    {p.caption ? <Text style={styles.caption}>{p.caption}</Text> : null}
                  </View>
                  {price ? (
                    <Text style={styles.planPrice}>{price}</Text>
                  ) : (
                    <ActivityIndicator size="small" color={Colors.spaceDim} />
                  )}
                </Pressable>
              );
            })}
            {usingFallback ? <Text style={styles.confirm}>Prices confirmed at checkout</Text> : null}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + Spacing.three }]}>
        {notice ? (
          <Text style={styles.notice} accessibilityLiveRegion="polite">
            {notice}
          </Text>
        ) : null}
        {active ? (
          <WhiteButton label="Customize your look" onPress={() => router.push('/loadout')} />
        ) : (
          <WhiteButton label="Continue" onPress={() => void onContinue()} busy={busy} />
        )}
        <Text style={styles.fine}>Never pay-to-win. XP and the Board are the same for everyone.</Text>
        <View style={styles.links}>
          <Text style={styles.link} onPress={() => void onRestore()} accessibilityRole="button">
            {restoring ? 'Restoring…' : 'Restore purchases'}
          </Text>
          <Text style={styles.fineDot}>·</Text>
          <Text
            style={styles.link}
            onPress={() => router.push({ pathname: '/legal', params: { page: 'terms' } })}
            accessibilityRole="link">
            Terms
          </Text>
          <Text style={styles.fineDot}>·</Text>
          <Text
            style={styles.link}
            onPress={() => router.push({ pathname: '/legal', params: { page: 'privacy' } })}
            accessibilityRole="link">
            Privacy
          </Text>
        </View>
        {!active ? (
          // Semester is a NON-RENEWING 4-month pass (revenuecat-webhook SEMESTER_PASS_MS), so "every
          // plan renews" was untrue — and inaccurate subscription terms are a 3.1.2 rejection.
          <Text style={styles.renew}>
            Monthly and Annual renew automatically until cancelled in your App Store / Google Play settings.
            Semester is a one-time 4-month pass and does not renew.
          </Text>
        ) : null}
      </View>

      <Pressable
        style={[styles.close, { top: insets.top + Spacing.three }]}
        onPress={close}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel="Close">
        <Icon name="close" size={18} color={X_INK} />
      </Pressable>
    </View>
  );
}

/** The flame preview: swipe the flame sideways or tap a dot to try each colourway. */
function ColourwayCarousel({ compact }: { compact: boolean }) {
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollView>(null);
  const [index, setIndex] = useState(0);

  function onSettle(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const i = Math.round(e.nativeEvent.contentOffset.x / width);
    setIndex(Math.max(0, Math.min(COLOURWAYS.length - 1, i)));
  }

  function go(i: number) {
    setIndex(i);
    scroller.current?.scrollTo({ x: i * width, animated: true });
  }

  return (
    <View>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onSettle}
        style={styles.carousel}
        accessibilityLabel={`Flame colour preview: ${COLOURWAYS[index]?.name ?? ''}`}>
        {COLOURWAYS.map((c) => (
          <View key={c.key} style={[styles.page, compact && styles.pageCompact, { width }]}>
            <PreviewFlame ramp={c.ramp} size={compact ? 64 : 84} />
          </View>
        ))}
      </ScrollView>
      <View style={styles.dots}>
        {COLOURWAYS.map((c, i) => (
          <Pressable
            key={c.key}
            onPress={() => go(i)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`${c.name} flame`}
            accessibilityState={{ selected: i === index }}
            style={[styles.dotRing, i === index && { borderColor: c.dot }]}>
            <View style={[styles.dot, { backgroundColor: c.dot }]} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** The brand flame (FLAME_PATH, mirrored once at the source transform) on a colourway's ramp. */
function PreviewFlame({ ramp, size }: { ramp: FlameRamp; size: number }) {
  const grad = `plusFlame-${useId()}`;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
      <Defs>
        <LinearGradient id={grad} x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={ramp.outer} />
          <Stop offset="0.55" stopColor={ramp.mid} />
          <Stop offset="1" stopColor={ramp.core} />
        </LinearGradient>
      </Defs>
      <G transform={FLAME_MIRROR_TRANSFORM}>
        <Path d={FLAME_PATH} fill={`url(#${grad})`} />
      </G>
    </Svg>
  );
}

function WhiteButton({ label, onPress, busy = false }: { label: string; onPress: () => void; busy?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => [styles.cont, pressed && styles.contPressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}>
      {busy ? <ActivityIndicator color="#111" /> : <Text style={styles.contText}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BASE },
  scroll: { flex: 1 },
  content: { paddingBottom: Spacing.four },
  close: {
    position: 'absolute',
    right: 18,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },

  carousel: { flexGrow: 0 },
  page: { alignItems: 'center', justifyContent: 'center', height: 92 },
  pageCompact: { height: 70 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 5, marginTop: 10 },
  dotRing: {
    width: 17,
    height: 17,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 9, height: 9, borderRadius: 5 },

  title: {
    color: Colors.ink,
    fontFamily: Fonts.black,
    fontSize: 30,
    letterSpacing: -0.6,
    textAlign: 'center',
    marginTop: 12,
  },
  benefits: { marginTop: 12, marginBottom: 14, marginHorizontal: 30, gap: 12 },
  bucket: { gap: 2 },
  bucketTitle: { color: Colors.spaceDim, fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1.2, marginBottom: 2 },
  benefitRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  benefit: { color: BEN, fontFamily: Fonts.bodySemiBold, fontSize: 14, lineHeight: 25, flexShrink: 1 },
  member: {
    color: BEN,
    fontFamily: Fonts.bodySemiBold,
    fontSize: 14,
    lineHeight: 20,
    marginHorizontal: 30,
    marginTop: Spacing.two,
  },

  plans: { marginHorizontal: 20, gap: 8 },
  plan: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  planSel: { borderColor: SEL, backgroundColor: 'rgba(255,176,90,0.10)' },
  planPressed: { backgroundColor: 'rgba(255,255,255,0.04)' },
  planLeft: { flexShrink: 1 },
  planTop: { flexDirection: 'row', alignItems: 'center' },
  caption: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 11.5, marginTop: 2 },
  planLabel: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 14.5 },
  badge: { backgroundColor: SEL, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 6 },
  badgeText: { color: '#2a1206', fontFamily: Fonts.black, fontSize: 10 },
  planPrice: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 14.5, fontVariant: ['tabular-nums'] },
  confirm: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 11.5, textAlign: 'center', marginTop: 4 },

  footer: { paddingHorizontal: 20, paddingTop: Spacing.two, gap: 6 },
  notice: {
    color: BEN,
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12.5,
    lineHeight: 17,
    textAlign: 'center',
    marginBottom: 4,
  },
  cont: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    minHeight: 50,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contPressed: { opacity: 0.85 },
  contText: { color: '#111111', fontFamily: Fonts.bodyBold, fontSize: 15 },
  fine: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 11.5, textAlign: 'center', marginTop: 6 },
  links: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  link: { color: Colors.spaceDim, fontFamily: Fonts.bodySemiBold, fontSize: 11.5, textDecorationLine: 'underline', paddingVertical: 4 },
  fineDot: { color: Colors.spaceDim, fontSize: 11.5 },
  renew: { color: Colors.spaceFaint, fontFamily: Fonts.body, fontSize: 10, lineHeight: 14, textAlign: 'center' },
});
