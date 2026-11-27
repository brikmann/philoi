// v2 design tokens — PHILOI_v2_DIRECTION §9, verbatim. Mirrors src/components/v2/tokens.ts (P1's,
// same names and values) so these screens can switch to that import once the branches merge.
export const V2 = {
  bg: '#0E0A1C',
  bgDeep: '#0b0718',
  card: 'rgba(26,18,48,0.5)',
  cardSolid: '#1A1230',
  line: '#2E2348',
  ink: '#f4f0ff',
  dim: '#9a8fbf',
  faint: '#5F5680',
  ember: '#ff7a2f',
  ember2: '#ffb05a',
  gold: '#ffd166',
  legend: '#b98bff',
  onEmber: '#2a1206',
  afterglow: '#ff5fa2',
} as const;

export const V2_EMBER_GRADIENT = ['#ff7a2f', '#ffb05a', '#ffd166'] as const;

export const V2_RARITY = {
  common: '#8a80a8',
  rare: '#4f9bff',
  epic: '#b98bff',
  legendary: '#ffd166',
  mythic: '#ff5fa2',
} as const;

export const V2_CATEGORY = {
  study: '#4f9bff',
  gym: '#ff7a2f',
  social: '#b98bff',
  food: '#ffd166',
  night: '#ff5fa2',
} as const;

export const V2_RADIUS = { card: 18, tile: 12, pill: 999 } as const;
