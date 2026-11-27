// Philoi v2 design tokens — PHILOI_v2_DIRECTION.md §9, verbatim. P2 mirrors these in
// src/components/identity-v2/tokens.ts; keep the two identical until they merge.

export const V2 = {
  bg: '#0E0A1C',
  bgDeep: '#0b0718',
  card: 'rgba(26,18,48,0.5)',
  cardSolid: '#1a1230',
  line: '#2E2348',
  ink: '#f4f0ff',
  dim: '#9a8fbf',
  ember: '#ff7a2f',
  ember2: '#ffb05a',
  gold: '#ffd166',
  legend: '#b98bff',
  ctaInk: '#2a1206',
  navTop: '#171029',
  navBottom: '#0e0920',
  ring: '#120B22',
} as const;

export const V2_EMBER_GRADIENT = ['#ff7a2f', '#ffb05a', '#ffd166'] as const;

export type PlaceCategory = 'study' | 'gym' | 'social' | 'food' | 'night';

export const V2_CATEGORY: Record<PlaceCategory, string> = {
  study: '#4f9bff',
  gym: '#ff7a2f',
  social: '#b98bff',
  food: '#ffd166',
  night: '#ff5fa2',
};

export const V2_CATEGORY_LABEL: Record<PlaceCategory, string> = {
  study: 'Study',
  gym: 'Gym',
  social: 'Social',
  food: 'Food',
  night: 'Night',
};

export const V2_RARITY = {
  common: '#8a80a8',
  rare: '#4f9bff',
  epic: '#b98bff',
  legendary: '#ffd166',
  mythic: '#ff5fa2',
} as const;

/** Section label: 10.5 / 800 / uppercase / dim. */
export const V2_LABEL = { fontSize: 10.5, fontWeight: '800' as const, letterSpacing: 1, color: V2.dim, textTransform: 'uppercase' as const };

export function isPlaceCategory(x: string | null | undefined): x is PlaceCategory {
  return x === 'study' || x === 'gym' || x === 'social' || x === 'food' || x === 'night';
}
