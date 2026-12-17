import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Screen } from '@/components/ui/screen';
import { SpaceButton } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { claimGoalComplete } from '@/lib/api/vouch';
import type { DifficultyTier } from '@/types/database';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// "You landed a backflip?" — the honour path's "I did it".
//
// WHEN THIS FIRES: not at creation. An honour goal is scoped by Cindy and then sits ACTIVE with
// nothing able to finish it — there is no data source for "learn a backflip". It waits for the owner
// to tap "Mark complete" on the card, which opens this screen. An auto-tracked goal never arrives
// here: its data completes it through log_challenge_progress and it goes straight to the reveal.
//
// ── BUILD 10 · VOUCHING REMOVED (migration 0221) ───────────────────────────────────────────────
//
// A self-reported feat settles directly at the Unvouched tier now — one confirmation, no proof
// clip, no friend-vouch, no 48h window. This screen makes the one call.
//
// 🔒 NOTHING HERE DECIDES ANYTHING. The level and the completion belong to claim_goal_complete,
// which settles at honour.
// ══════════════════════════════════════════════════════════════════════════════════════════════

export default function GoalClaimScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ goalId: string; label?: string; tier?: string }>();
  const goalId = params.goalId;
  const label = params.label?.trim() || 'your goal';
  const tier = (params.tier as DifficultyTier | undefined) ?? null;

  const [claiming, setClaiming] = useState(false);

  const claim = () => {
    Alert.alert(
      'Mark it complete?',
      "It settles on your word. You can't do this one again afterwards.",
      [
        { text: 'Back', style: 'cancel' },
        {
          text: 'Claim it',
          onPress: async () => {
            setClaiming(true);
            try {
              await claimGoalComplete({ goalId });
              router.back();
            } catch (e) {
              Alert.alert('That did not go through', getErrorMessage(e, 'Try again in a moment.'));
            } finally {
              setClaiming(false);
            }
          },
        },
      ]
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Complete goal', headerShown: true }} />

      {tier ? (
        <View style={styles.tierTag}>
          <Text style={styles.tierTagText}>{tier.toUpperCase()} GOAL</Text>
        </View>
      ) : null}
      <Text style={styles.goalName}>You did it?</Text>
      <Text style={styles.claimLine}>&ldquo;{label}&rdquo;</Text>
      <Text style={styles.question}>Mark it complete and it settles on your word.</Text>

      <View style={styles.note}>
        <UiGlyph name="info" size={16} color={Colors.legend} />
        <Text style={styles.noteText}>
          App-tracked goals (steps, workouts, focus time) complete automatically — nothing to claim
          there.
        </Text>
      </View>

      <View style={styles.spacer} />

      {/* The kit's primary carries the in-flight spinner itself (it was a separate indicator above
          the button); disabled the whole time, exactly as before. */}
      <SpaceButton label="Mark it complete" onPress={claim} loading={claiming} />
      <SpaceButton label="Not yet" variant="ghost" onPress={() => router.back()} disabled={claiming} style={styles.cancelWrap} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Legend purple: the tier is secondary context, not the action.
  tierTag: {
    alignSelf: 'center',
    marginTop: Spacing.three,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: '#3A2D5A',
    backgroundColor: 'rgba(185,139,255,0.08)',
  },
  tierTagText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 9.5,
    letterSpacing: 1.6,
    color: Colors.legend,
  },
  goalName: {
    fontFamily: Fonts.black,
    fontSize: 26,
    color: Colors.ink,
    textAlign: 'center',
    marginTop: 6,
  },
  claimLine: {
    fontFamily: Fonts.body,
    fontSize: 15,
    color: Colors.ink,
    textAlign: 'center',
    marginTop: 6,
  },
  question: {
    fontFamily: Fonts.body,
    fontSize: 13,
    lineHeight: 19,
    color: Colors.spaceDim,
    textAlign: 'center',
    marginTop: 8,
  },
  // SpaceCard's legend tone — an informational aside.
  note: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: 'rgba(185,139,255,0.08)',
    borderWidth: 1,
    borderColor: '#3A2D5A',
    borderRadius: 14,
    padding: 14,
    marginTop: Spacing.four,
  },
  noteText: {
    flex: 1,
    fontFamily: Fonts.body,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.spaceDim,
  },
  spacer: { flex: 1, minHeight: Spacing.four },
  cancelWrap: { marginTop: Spacing.two, marginBottom: Spacing.two },
});
