import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SpaceButton, SpaceEmpty, SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { bandedGradeTier, createScopedGoals, type ScopedGoalInput } from '@/lib/api/challenges';
import { TIER_COLOR } from '@/lib/challenge-tier';
import { getErrorMessage } from '@/lib/errors';
import type { DifficultyTier } from '@/types/database';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// CINDY'S VERDICT ON A WHOLE ASK — "90% in every class", scoped course by course.
//
// The sibling of challenge/verdict.tsx and deliberately NOT a mode of it. That screen is a hero:
// one goal, one tier, one halo, sized to be the only thing on the page. Five goals cannot be five
// heroes, and squeezing a list into that layout would have meant a `count > 1` branch around every
// element on it. So the shape that differs is its own file, and the two share the tier ramp through
// lib/challenge-tier rather than through a copy.
//
// 🔒 NOTHING IS WRITTEN ON THE WAY HERE, exactly as the single verdict promises. cindy.tsx routes a
// `create_goals` proposal to this screen with the parsed list; the CTA is what calls
// create_scoped_goals. The chip in the chat stays 'proposed' until then, because at this point the
// user has been shown the tiers and agreed to nothing yet.
// ══════════════════════════════════════════════════════════════════════════════════════════════

export default function VerdictBatchScreen() {
  const router = useRouter();
  const p = useLocalSearchParams<{ goals?: string; headline?: string }>();

  // The proposal, carried whole as JSON rather than as N parallel param arrays. Parsed defensively:
  // a malformed param is a screen that cannot do its job, and a blank list saying so is better than
  // a crash inside a render.
  const [goals] = useState<ScopedGoalInput[]>(() => {
    try {
      const parsed = JSON.parse(p.goals ?? '[]');
      return Array.isArray(parsed) ? (parsed as ScopedGoalInput[]) : [];
    } catch {
      return [];
    }
  });

  // 0210 — the tier each goal will actually be WRITTEN at. create_scoped_goals clamps a grade goal's
  // tier into its discipline band (a STEM "common" lands as rare), so showing Cindy's raw tier would
  // promise one tier and write another. Resolved by the server's own helper, never a local table.
  const [tiers, setTiers] = useState<DifficultyTier[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const raw = goals.map((g) => (g.tier ?? 'uncommon') as DifficultyTier);
      const bandKeys = new Map<string, Promise<DifficultyTier>>();
      const resolved = await Promise.all(
        goals.map((g, i) => {
          if (g.gradeTarget == null) return raw[i];
          const key = `${raw[i]}:${g.gradeDiscipline ?? ''}`;
          if (!bandKeys.has(key)) bandKeys.set(key, bandedGradeTier(raw[i], g.gradeDiscipline ?? null));
          return bandKeys.get(key)!;
        })
      );
      if (!alive) return;
      setTiers(resolved);
    })();
    return () => {
      alive = false;
    };
  }, [goals]);

  async function start() {
    setBusy(true);
    try {
      const receipts = await createScopedGoals(goals);
      const made = receipts.filter((r) => r.status === 'created');
      const existed = receipts.filter((r) => r.status === 'existed');
      // WHICH WERE MADE AND WHICH ALREADY EXISTED, said out loud (§A). A duplicate is not an error
      // — the server skips it and reports it so the other four still land — but it IS something the
      // user has to be told, or "start these five" quietly starts four and looks like a bug.
      const lines: string[] = [];
      if (existed.length > 0) {
        lines.push(
          `${existed.length === 1 ? 'You already had' : 'You already had these running:'} ${existed
            .map((r) => r.label ?? 'a goal')
            .join(', ')}${existed.length === 1 ? ' running already.' : '.'}`
        );
      }
      if (lines.length > 0) {
        Alert.alert(made.length > 0 ? `${made.length} set up` : 'Nothing new to add', lines.join('\n\n'), [
          { text: 'Got it', onPress: () => router.replace('/(tabs)/challenges') },
        ]);
        return;
      }
      router.replace('/(tabs)/challenges');
    } catch (e) {
      Alert.alert('That did not go through', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  if (goals.length === 0) {
    return (
      <SafeAreaView edges={['top']} style={styles.safe}>
        <Stack.Screen options={{ headerShown: false }} />
        <SpaceHeader title="Cindy's verdict" />
        <SpaceEmpty title="There was nothing to set up here — ask Cindy again?" />
      </SafeAreaView>
    );
  }

  return (
    // Headerless like its sibling verdict.tsx: the native bar was the one non-space strip left on
    // this flow, so the ‹ row every pushed page uses replaces it. Back behaviour is the same pop.
    <SafeAreaView edges={['top']} style={styles.safe}>
      <Stack.Screen options={{ headerShown: false }} />
      <SpaceHeader title="Cindy's verdict" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.kicker}>YOUR GOALS</Text>
        <Text style={styles.headline}>{p.headline?.trim() || `${goals.length} goals, scoped`}</Text>
        <Text style={styles.sub}>
          Cindy scored each one on its own. Here is what you are chasing.
        </Text>

        {goals.map((g, i) => {
          const tier = tiers[i] ?? ((g.tier ?? 'uncommon') as DifficultyTier);
          return (
            <View key={`${g.label}-${i}`} style={[styles.row, { borderColor: TIER_COLOR[tier] }]}>
              <View style={styles.rowMeta}>
                <Text style={styles.rowLabel} numberOfLines={1}>
                  {g.label}
                </Text>
                <Text style={styles.rowTarget} numberOfLines={1}>
                  {g.gradeTarget != null
                    ? `Target ${g.gradeTarget}%`
                    : `${g.target.toLocaleString('en-US')} ${g.unit || ''}`.trim()}
                </Text>
                <View style={styles.rowRewardLine}>
                  <Text style={[styles.rowTier, { color: TIER_COLOR[tier] }]}>
                    {tier.toUpperCase()}
                  </Text>
                </View>
              </View>
            </View>
          );
        })}

        <View style={styles.cta}>
          <SpaceButton
            label={`Start ${goals.length === 1 ? 'this goal' : `these ${goals.length} goals`}`}
            onPress={start}
            loading={busy}
            disabled={busy}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: 'transparent' },
  content: { paddingHorizontal: SPACE_GUTTER, paddingTop: Spacing.two, paddingBottom: Spacing.six, gap: Spacing.two },
  kicker: {
    fontFamily: Fonts.bodyBold,
    fontSize: 9.5,
    letterSpacing: 2.4,
    color: Colors.spaceFaint,
    textAlign: 'center',
  },
  headline: {
    fontFamily: Fonts.bodyBold,
    fontSize: 21,
    lineHeight: 26,
    color: Colors.ink,
    textAlign: 'center',
  },
  sub: {
    fontFamily: Fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.spaceDim,
    textAlign: 'center',
    marginBottom: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderWidth: 1,
    borderRadius: 14,
    padding: 11,
    backgroundColor: Colors.spacePanel,
  },
  rowMeta: { flex: 1, gap: 3 },
  rowLabel: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  rowTarget: { fontFamily: Fonts.body, fontSize: 11.5, color: Colors.spaceDim },
  rowRewardLine: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  rowUnlock: { marginTop: 3 },
  rowTier: { fontFamily: Fonts.bodyBold, fontSize: 10, letterSpacing: 1 },
  cta: { marginTop: Spacing.four },
});
