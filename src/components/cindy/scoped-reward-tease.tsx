import { StyleSheet, Text, View } from 'react-native';

import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import type { DifficultyTier } from '@/types/database';

// §3 — the tier Cindy scoped, BEFORE you commit to it. The moment you decide to try is where
// "most people never land a backflip" belongs, not four months later.

const TIER_LINE: Record<DifficultyTier, string> = {
  common: 'A daily habit.',
  uncommon: 'A solid push this week.',
  rare: 'A real training block.',
  epic: 'Most people never do this.',
  legendary: 'A genuine life feat.',
  mythic: 'Bragging rights for life.',
};

const TIER_COLOR: Record<DifficultyTier, string> = {
  common: Colors.muted,
  uncommon: Colors.green,
  rare: Colors.sky,
  epic: '#A06CD5',
  legendary: Colors.amber,
  mythic: Colors.coral,
};

export function ScopedRewardTease({ tier, rationale }: { tier: DifficultyTier; rationale?: string | null }) {
  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <Text style={[styles.tier, { color: TIER_COLOR[tier] }]}>CINDY SCOPED THIS: {tier.toUpperCase()}</Text>
      </View>
      <Text style={styles.line}>{rationale?.trim() || TIER_LINE[tier]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: Colors.scrim,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: 'rgba(242,163,60,0.22)',
    paddingVertical: Spacing.twelve,
    paddingHorizontal: Spacing.three,
    gap: 5,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tier: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 1.2,
  },
  line: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.ink,
  },
});
