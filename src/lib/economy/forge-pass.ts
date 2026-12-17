// Season 1 · Emberfall — the season window. The Flame Pass track, its levels and its rewards are
// gone from the app; what is left is the season the Emberfall cosmetics were stamped in.
//
// economy_config('season') is authoritative. The client's copy exists to render without a round
// trip, never to decide whether something is allowed.

export const SEASON = {
  id: 'S1',
  name: 'Emberfall',
  /**
   * Oct 1 → Dec 23, both at EASTERN local midnight (0187): Oct 1 is EDT (−4), Dec 23 is EST (−5). A
   * UTC-midnight value would open the season at 8pm the evening before. Must match
   * economy_config('season') to the second — this constant renders the countdown on installed
   * builds, which OTA cannot reach.
   */
  startsAt: Date.UTC(2026, 9, 1, 4),
  endsAt: Date.UTC(2026, 11, 23, 5),
  /**
   * After `endsAt` the track freezes but already-earned rewards stay claimable for a week. Without
   * it, anyone who finished the season on the last day and didn't open the app that evening would
   * lose everything they earned — the freeze is meant to stop further progress, not to confiscate.
   */
  claimWindowDays: 7,
} as const;

export type SeasonPhase = 'upcoming' | 'live' | 'claim-window' | 'closed';

/**
 * Where the season is right now. Used to show the Emberfall chip on season cosmetics while the
 * season (and its claim week) runs.
 */
export function seasonPhase(now: number = Date.now()): SeasonPhase {
  if (now < SEASON.startsAt) return 'upcoming';
  if (now < SEASON.endsAt) return 'live';
  if (now < SEASON.endsAt + SEASON.claimWindowDays * 86_400_000) return 'claim-window';
  return 'closed';
}
