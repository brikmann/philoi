// NAME ACCENTS (PHILOI_PLUS_SPEC §5b) — six brand colours a Philoi+ member can wear on their name.
// Every one is ≥ 4.5:1 on twilight #0E0A1C. The keys are the server's allowlist (0316's
// profiles_name_accent_allowed CHECK and set_name_accent), so keep the two in step.
//
// Shows in Rooms chat, DMs and your own profile header. NEVER on Board rows, leaderboards or anything
// ranked, and never as a badge: it's how you look, not a way to stand out in a standing.

export const NAME_ACCENTS = [
  { key: 'ember', label: 'Ember', color: '#FFB05A' },
  { key: 'gold', label: 'Gold', color: '#FFD166' },
  { key: 'legend', label: 'Legend', color: '#B98BFF' },
  { key: 'sky', label: 'Sky', color: '#7CC4FF' },
  { key: 'mint', label: 'Mint', color: '#6FE3B4' },
  { key: 'rose', label: 'Rose', color: '#FF8FB1' },
] as const;

export type NameAccentKey = (typeof NAME_ACCENTS)[number]['key'];

export function isNameAccentKey(v: unknown): v is NameAccentKey {
  return NAME_ACCENTS.some((a) => a.key === v);
}

/** The colour for a stored key; null for none / anything unknown (an old build meeting a new key). */
export function accentColor(key: string | null | undefined): string | null {
  return NAME_ACCENTS.find((a) => a.key === key)?.color ?? null;
}
