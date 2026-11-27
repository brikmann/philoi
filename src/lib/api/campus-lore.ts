// ── CAMPUS LORE (PHILOI_v2_DIRECTION §8) ──
//
// "This is who you are, and the community you're part of." On university select we show a lore
// screen themed in the school's own brand colours, with its mascot, heritage and the student-voice
// "known for". In production this is generated per school by the Anthropic API and CACHED (one
// canonical object per campus, editable by students over time) — see TODO below. For now this
// module returns a small built-in table so the screen works offline with no backend or migration.

export type CampusLore = {
  school: string;
  /** Colloquial / mascot name, e.g. "Golden Hawk", "Mustang", "Gael", "Lion". */
  mascot: string;
  /** The two brand colours that re-theme the whole lore screen (crest, headings, accents). */
  colors: { primary: string; secondary: string };
  founded: number;
  location: string;
  /** Short line, e.g. "Sir Wilfrid Laurier, Canada's 7th PM". */
  namesake: string | null;
  /** 1–2 sentence heritage blurb grounded in the official site. */
  heritage: string;
  /** Student-voice culture lines — what the place is actually known for. */
  knownFor: string[];
  /** True for the fallback object (no built-in lore yet): the screen shows "your lore is still
   *  being written" instead of a "You're a …" mascot line it can't fill honestly. */
  generic?: boolean;
};

// Built-in lore. Keyed by a normalized school name. Facts for Laurier verified Nov 2026.
const BUILT_IN: Record<string, CampusLore> = {
  'wilfrid laurier university': {
    school: 'Wilfrid Laurier University',
    mascot: 'Golden Hawk',
    colors: { primary: '#6a2fa0', secondary: '#ffd166' },
    founded: 1911,
    location: 'Waterloo, Ontario',
    namesake: "Sir Wilfrid Laurier, Canada's 7th prime minister",
    heritage:
      'Laurier began in 1911 as the Evangelical Lutheran Seminary of Canada, grew through Waterloo College and Waterloo Lutheran University, and in 1973 took the name of Sir Wilfrid Laurier. A century on it is one of the country’s most spirited mid-size universities — home to the Lazaridis School of Business and a nationally respected Faculty of Music.',
    knownFor: [
      'Laurier Love — maybe the loudest school spirit in the country.',
      'Purple-and-gold game days and a Homecoming that takes over the city.',
      'Ezra Ave — the street that becomes a sea of purple on the big weekends.',
      'Business & finance energy pouring out of Lazaridis.',
      'Tight-knit campus — nights at the Turret, pints at Wilf’s, everyone knows everyone.',
    ],
  },
};

// A safe, generic default for any school we do not yet have lore for — themed in Philoi's own
// ember/gold so the screen never looks broken while the API path is unwired.
function genericLore(school: string): CampusLore {
  return {
    school,
    mascot: 'student',
    colors: { primary: '#6a2fa0', secondary: '#ffd166' },
    founded: 0,
    location: '',
    namesake: null,
    heritage: `${school} — your campus, your people, your fire. Your lore is still being written.`,
    knownFor: [],
    generic: true,
  };
}

function normalize(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Get the lore object for a school.
 *
 * TODO (production): replace the built-in lookup with a cached API call —
 *   1. On first request for a school, call the Anthropic API with the school name to generate a
 *      CampusLore object (mascot, brand colours, heritage grounded in the official site, knownFor).
 *   2. Cache it server-side (one canonical row per campus) so every student sees the same lore.
 *   3. Allow student-suggested edits so it stays true to the culture.
 * Keep this function's shape (async, returns CampusLore) so the screen does not change.
 */
export async function getCampusLore(school: string | null | undefined): Promise<CampusLore> {
  const name = (school ?? '').trim();
  if (!name) return genericLore('Your campus');
  const key = normalize(name);
  // Exact key first, then a loose match so "Laurier", "WLU" or "Wilfrid Laurier University (Waterloo)"
  // still find Laurier's lore rather than falling through to the generic "student" card.
  const hit =
    BUILT_IN[key] ??
    Object.entries(BUILT_IN).find(([k]) => k.includes(key) || key.includes(k))?.[1] ??
    (/(wlu|laurier)/.test(key) ? BUILT_IN['wilfrid laurier university'] : undefined);
  return hit ?? genericLore(name);
}
