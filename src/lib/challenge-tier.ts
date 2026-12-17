import { Colors } from '@/constants/theme';
import type { DifficultyTier } from '@/types/database';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// HOW A SCOPED TIER LOOKS AND READS — in ONE place.
//
// These lived inside challenge/verdict.tsx while that screen was the only thing that drew a tier.
// It is not any more: the batch verdict (0183 · §A), the goal card and the Goal info sheet all name
// the same six tiers, and four copies of a colour ramp is four places for `epic` to drift to a
// different violet. What lives here is what a tier is CALLED and what colour it is.
// ══════════════════════════════════════════════════════════════════════════════════════════════

/** The one-line "reads as" column from DIFFICULTY_SCOPING.md's grid, used when Cindy supplied no
 *  rationale of her own. Hers is always preferred — it is the thing that makes a tier feel judged
 *  rather than rolled. */
export const TIER_LINE: Record<DifficultyTier, string> = {
  common: 'A daily habit.',
  uncommon: 'A solid push this week.',
  rare: 'A real training block.',
  epic: 'Most people never do this.',
  legendary: 'A genuine life feat.',
  mythic: 'Bragging rights for life.',
};

export const TIER_COLOR: Record<DifficultyTier, string> = {
  common: Colors.muted,
  uncommon: Colors.green,
  rare: Colors.sky,
  epic: '#A06CD5',
  legendary: Colors.amber,
  mythic: Colors.coral,
};
