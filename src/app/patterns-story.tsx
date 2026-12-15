import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { ShareComposer, type ComposerLayout } from '@/components/share-overlay/composer';
import { UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts } from '@/constants/theme';
import { useEntitlement } from '@/hooks/use-entitlement';
import { usePatterns } from '@/hooks/use-patterns';
import { dailyMinutes, daysPerWeek, domainSplit, heatStats, heatThresholds, weekGrid } from '@/lib/patterns';
import { termByKey, termOf } from '@/lib/term';

// /patterns-story?kind=term|balance&term=F26 — the Philoi+ term + balance shares (PHILOI_PLUS_SPEC
// §3d, SHARE-1 plus-term / plus-balance). Since SHARE-1 this is the shared overlay composer: the
// student's own photo or video (or Sticker only), the transparent sticker placed on it, Light /
// Dark / Flame ink with the equipped flame's accent, and Term / Balance as the layout row. The
// composer itself also checks usePhiloiPlus() before offering a plus-* template.
//
// Plus only, gated in place rather than by Redirect: membership (and the __DEV__ override) resolve a
// beat after mount, and a redirect on that first "no" would bounce a real member to the paywall.

export default function PatternsStoryScreen() {
  const { isMember } = useEntitlement();
  if (!UI_V2) return <Redirect href="/" />;
  return isMember ? <PatternsStory /> : <PlusOnly />;
}

function PlusOnly() {
  const router = useRouter();
  return (
    <View style={[styles.root, styles.stage]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Text style={styles.label}>Term shares are part of Philoi+.</Text>
      <Pressable onPress={() => router.replace('/paywall')} accessibilityRole="button" style={styles.cta}>
        <Text style={styles.ctaText}>See Philoi+</Text>
      </Pressable>
    </View>
  );
}

function PatternsStory() {
  const router = useRouter();
  const params = useLocalSearchParams<{ kind?: string; term?: string }>();
  const kind = params.kind === 'balance' ? 'balance' : 'term';

  const [now] = useState(() => new Date());
  const term = useMemo(() => termByKey(params.term ?? '') ?? termOf(now), [params.term, now]);
  const current = term.end > now;
  // The current term only counts up to now, so a future day never draws as an empty one.
  const shown = useMemo(() => ({ start: term.start, end: current ? new Date(now.getTime() + 1) : term.end }), [term, now, current]);
  const { sessions } = usePatterns(shown);

  const daily = useMemo(() => dailyMinutes(sessions ?? [], shown), [sessions, shown]);
  const thresholds = useMemo(() => heatThresholds(daily.values()), [daily]);
  const weeks = useMemo(() => weekGrid(term), [term]);
  const stats = useMemo(() => heatStats(daily), [daily]);
  const split = useMemo(() => domainSplit(sessions ?? [], shown), [sessions, shown]);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/patterns'));

  if (sessions === null) {
    return (
      <View style={[styles.root, styles.stage]}>
        <Stack.Screen options={{ headerShown: false }} />
        <ActivityIndicator color={Colors.ink} />
      </View>
    );
  }

  const termLayout: ComposerLayout | null =
    stats.daysActive > 0
      ? {
          key: 'term',
          label: 'Term',
          spec: {
            template: 'plus-term',
            data: {
              termLabel: term.label,
              current,
              weeks,
              daily,
              thresholds,
              inRange: (d) => d >= shown.start && d < shown.end,
              daysActive: stats.daysActive,
              totalMinutes: stats.totalMinutes,
              longestRun: stats.longestRun,
              perWeek: daysPerWeek(stats.daysActive, shown),
            },
          },
        }
      : null;
  const balanceLayout: ComposerLayout | null =
    split.total > 0 ? { key: 'balance', label: 'Balance', spec: { template: 'plus-balance', data: { termLabel: term.label, split } } } : null;
  const ordered = kind === 'balance' ? [balanceLayout, termLayout] : [termLayout, balanceLayout];
  const layouts = ordered.filter((l): l is ComposerLayout => l !== null);

  if (layouts.length === 0) {
    return (
      <View style={[styles.root, styles.stage]}>
        <Stack.Screen options={{ headerShown: false }} />
        <Text style={styles.empty}>Nothing logged this term yet.</Text>
        <Pressable onPress={close} accessibilityRole="button" style={styles.cta}>
          <Text style={styles.ctaText}>Back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <ShareComposer
        visible
        onClose={close}
        title={kind === 'balance' ? 'Share balance' : 'Share term'}
        dialogTitle={kind === 'balance' ? 'Share your balance' : 'Share your term'}
        layouts={layouts}
        analytics={{ surface: 'patterns' }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060414' },
  label: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  empty: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  cta: { marginTop: 14, backgroundColor: V2.ember2, borderRadius: V2_RADIUS.pill, paddingHorizontal: 18, paddingVertical: 9 },
  ctaText: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 13.5 },
});
