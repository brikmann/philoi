import type { PostgrestError } from '@supabase/supabase-js';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { Icon } from '@/components/ui/icon';
import { PrimaryButton } from '@/components/ui/primary-button';
import { SPACE_GUTTER } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, EMBER_GRADIENT, Fonts, Spacing } from '@/constants/theme';
import { usePhiloiPlus } from '@/hooks/use-philoi-plus';
import { useAuth } from '@/lib/auth/auth-context';
import { PHILOI_PLUS_PLANS, type PhiloiPlusPlan } from '@/lib/economy/iap';
import { PLUS_BENEFITS, shippedBenefitBuckets } from '@/lib/plus-benefits';
import { supabase } from '@/lib/supabase';

// ── PHILOI+ · WELCOME (PLUS-1 P1 2b; PLUS_UTILITY_MOCKS "Welcome A / B") ──
//
// Where a cleared Philoi+ purchase (or a Restore that finds it) lands. A settled flame — still, not
// flickering — "You're in.", and the SAME two groups the paywall shows, read from the same
// PLUS_BENEFITS list and its `shipped` flags, so this screen and the paywall can never disagree.
//
//   eyebrow   PHILOI+ · MONTHLY / ANNUAL / SEMESTER PASS — from the plan the paywall just bought
//             (?plan=), else the membership row's product (a Restore doesn't know which plan)
//   buttons   "See your patterns" → /patterns once Patterns ships; until then "Customize your look"
//             (→ /loadout) is primary. "Customize your look" is always there.
//   receipt   Monthly / Annual: renews · manage or cancel in the store's settings.
//             Semester: a one-time 4-month pass — "runs until {expires_at}", no auto-renew, and a
//             reminder a week before. Then for every plan: XP, rank and the Board are the same for all.
//
// It never claims a grant it hasn't seen: "Finishing up with the store…" stays until
// usePhiloiPlus() agrees.

const GOOD = '#7CE0A3';
const STORE_NAME = Platform.OS === 'ios' ? 'App Store' : 'Google Play';
const EYEBROW: Record<PhiloiPlusPlan['key'], string> = { monthly: 'MONTHLY', semester: 'SEMESTER PASS', annual: 'ANNUAL' };

/** Patterns is the useful part; it leads once its lines ship (P2). */
const PATTERNS_SHIPPED = PLUS_BENEFITS.some((b) => b.key === 'term-heatmap' && b.shipped);

type UntypedFrom = (table: string) => {
  select: (cols: string) => {
    eq: (col: string, v: string) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;
  };
};

type Membership = { product_id: string | null; expires_at: string | null; active: boolean; source: string };

function planOfProduct(productId: string | null | undefined): PhiloiPlusPlan['key'] | null {
  if (!productId) return null;
  // Google Play reports "<product>:<base plan>"; match on the product part.
  const id = productId.split(':')[0];
  return PHILOI_PLUS_PLANS.find((p) => p.productId === id)?.key ?? null;
}

function isPlanKey(v: unknown): v is PhiloiPlusPlan['key'] {
  return v === 'monthly' || v === 'semester' || v === 'annual';
}

/** The caller's own store membership row (RLS: own row only, 0313). Null until read or when absent. */
function useMembership(): Membership | null {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const [row, setRow] = useState<Membership | null>(null);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    (supabase.from as unknown as UntypedFrom)
      .call(supabase, 'plus_memberships')
      .select('product_id, expires_at, active, source')
      .eq('user_id', userId)
      .then(({ data, error }) => {
        if (!live || error) return;
        const rows = (data ?? []) as Membership[];
        setRow(rows.find((r) => r.source === 'store' && r.active) ?? rows.find((r) => r.active) ?? null);
      });
    return () => {
      live = false;
    };
  }, [userId]);
  return row;
}

function passEndLine(expiresAt: string | null | undefined): string {
  const d = expiresAt ? new Date(expiresAt) : null;
  const when = d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  return when
    ? `Your pass runs until ${when} · doesn’t auto-renew. We’ll remind you a week before it ends.`
    : 'Your pass runs for 4 months · doesn’t auto-renew. We’ll remind you a week before it ends.';
}

export function PlusSuccessScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ plan?: string }>();
  const { isPlus, loading } = usePhiloiPlus();
  const membership = useMembership();
  const plan: PhiloiPlusPlan['key'] | null = isPlanKey(params.plan) ? params.plan : planOfProduct(membership?.product_id);
  const groups = shippedBenefitBuckets();

  function done() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  const receipt =
    plan === 'semester'
      ? passEndLine(membership?.expires_at)
      : plan === 'annual'
        ? `Renews yearly · manage or cancel in ${STORE_NAME} settings.`
        : plan === 'monthly'
          ? `Renews monthly · manage or cancel in ${STORE_NAME} settings.`
          : `Manage or cancel in ${STORE_NAME} settings.`;

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.hero}>
        <SettledFlame size={96} />
        <Text style={styles.kicker}>{plan ? `PHILOI+ · ${EYEBROW[plan]}` : 'PHILOI+'}</Text>
        <Text style={styles.title} accessibilityRole="header">
          You’re in.
        </Text>
      </View>

      {groups.map((g) => (
        <View key={g.bucket} style={styles.group}>
          <Text style={styles.groupTitle}>{g.title}</Text>
          <View style={styles.list}>
            {g.items.map((b, i) => (
              <View key={b.key} style={[styles.row, i === g.items.length - 1 && styles.rowLast]}>
                <View style={styles.iconWrap}>
                  <Icon name={b.icon} size={16} color={Colors.gold} />
                </View>
                <Text style={styles.rowTitle}>{b.label}</Text>
                <UiGlyph name="check" size={14} color={GOOD} />
              </View>
            ))}
          </View>
        </View>
      ))}

      {!loading && !isPlus ? (
        <Text style={styles.landing}>Finishing up with the store — your extras switch on in a moment.</Text>
      ) : null}

      <View style={styles.actions}>
        {PATTERNS_SHIPPED ? (
          <>
            <PrimaryButton label="See your patterns" onPress={() => router.replace('/patterns' as Href)} />
            <PrimaryButton label="Customize your look" variant="ghost" onPress={() => router.replace('/loadout')} />
          </>
        ) : (
          <PrimaryButton label="Customize your look" onPress={() => router.replace('/loadout')} />
        )}
        <PrimaryButton label="Done" variant="ghost" onPress={done} />
      </View>

      <Text style={styles.receipt}>{receipt}</Text>
      <Text style={styles.receipt}>XP, rank and the Board stay the same for everyone.</Text>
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
  title: { color: Colors.ink, fontFamily: Fonts.black, fontSize: 32, lineHeight: 36, textAlign: 'center' },
  badge: {
    position: 'absolute',
    backgroundColor: GOOD,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: '#0E0A1C',
  },
  group: { gap: Spacing.two },
  groupTitle: { color: Colors.spaceDim, fontFamily: Fonts.bodyBold, fontSize: 12, letterSpacing: 0.4 },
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
  rowLast: { borderBottomWidth: 0 },
  iconWrap: { width: 28, height: 28, borderRadius: 8, backgroundColor: 'rgba(255,209,102,0.10)', alignItems: 'center', justifyContent: 'center' },
  rowTitle: { flex: 1, color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 14.5 },
  landing: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 12.5, textAlign: 'center' },
  actions: { gap: Spacing.two },
  receipt: { color: Colors.spaceFaint, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, textAlign: 'center' },
});
