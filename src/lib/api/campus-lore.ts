// ── CAMPUS LORE (PHILOI_v2_DIRECTION §8) ──
//
// "This is who you are, and the community you're part of." On university select we show a lore
// screen themed in the school's own brand colours, with its mascot, heritage and the student-voice
// "known for". Since 0311 this is generated per school by the Anthropic API (the campus-lore edge
// function) and CACHED: one canonical campus_lore row per school, which every student at that
// school sees. Students suggest edits through campus_lore_suggestions; a human applies them.
//
// Read path: the cached row straight off campus_lore (RLS: any signed-in user can read) → on a miss,
// the edge function (generates, validates, caches) → on any failure, generic lore themed in
// Philoi's own colours, so the screen never breaks. The function's shape is unchanged.

import { supabase } from '@/lib/supabase';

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
  /** True for the fallback object (no lore yet): the screen shows "your lore is still being
   *  written" instead of a "You're a …" mascot line it can't fill honestly. */
  generic?: boolean;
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

function isLore(v: unknown): v is CampusLore {
  if (!v || typeof v !== 'object') return false;
  const l = v as Partial<CampusLore>;
  return (
    typeof l.school === 'string' &&
    typeof l.mascot === 'string' &&
    typeof l.heritage === 'string' &&
    typeof l.colors?.primary === 'string' &&
    typeof l.colors?.secondary === 'string' &&
    Array.isArray(l.knownFor)
  );
}

/**
 * Get the lore object for a school: cached → generated → generic. Never throws.
 */
export async function getCampusLore(school: string | null | undefined): Promise<CampusLore> {
  const name = (school ?? '').trim();
  if (!name) return genericLore('Your campus');
  try {
    // campus_lore (0311) isn't in the generated Database types until they're regenerated.
    const { data: row } = await supabase
      .from('campus_lore' as never)
      .select('lore')
      .eq('school_key', normalize(name))
      .maybeSingle();
    const cached = (row as { lore?: unknown } | null)?.lore;
    if (isLore(cached)) return cached;

    const { data, error } = await supabase.functions.invoke('campus-lore', { body: { school: name } });
    const generated = (data as { lore?: unknown } | null)?.lore;
    if (!error && isLore(generated)) return generated;
  } catch {
    // fall through to the generic lore
  }
  return genericLore(name);
}

/** A student's suggested correction to their school's lore. Reviewed by a human before it lands. */
export async function suggestLoreEdit(school: string, field: keyof CampusLore, suggestion: string): Promise<void> {
  const { error } = await supabase
    .from('campus_lore_suggestions' as never)
    .insert({ school_key: normalize(school), field, suggestion: suggestion.trim() } as never);
  if (error) throw error;
}
