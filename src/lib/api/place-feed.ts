import type { SupabaseClient } from '@supabase/supabase-js';

import type { PlaceCategory } from '@/components/v2/tokens';
import { fetchPlaceLiveCounts, type LivePlace, type PlaceLevel } from '@/lib/api/presence';
import { supabase } from '@/lib/supabase';
import type { AgoraCursor, AgoraItem } from '@/types/database';

// HOME · PLACES (21_FIX_map_nav_v4 §E2): the place tiles under the Home pill and the per-place feed.
//
// Server: migration 0327 — get_place_tiles() and get_place_feed(place, before, limit, before_id).
// get_place_feed returns get_agora_feed's exact row shape (AgoraItem) and its visibility rules (each
// post's own dial, no room posts, blocks, verified-campus 'campus' posts).
//
// DEGRADES on a server without 0327 (it is not in prod yet):
//   · tiles → the campus_places registry for your campus, live counts from place_live_counts (0308)
//     when that answers; no 24 h post counts;
//   · the place feed → `null` ("unavailable"), which the Log shows as a quiet empty state.

export type PlaceTile = {
  place_id: string;
  key: string;
  name: string;
  /** "Library", "AC", "Concourse" — never empty. */
  short_label: string;
  category: PlaceCategory;
  /** Posts at this place in the last 24 h that you can see (0 when the server can't say). */
  posts_24h: number;
  /** null under the server's privacy threshold — never render a number for it. */
  live_count: number | null;
  level: PlaceLevel;
  friends_here: number;
};

// 0327's RPCs are not in the generated Database types; an untyped handle scoped to these calls.
const db = supabase as unknown as SupabaseClient;

function isMissingServer(error: { code?: string } | null): boolean {
  // PGRST202 = no such RPC; 42883 = undefined function; 42P01/PGRST205 = no such table.
  return error?.code === 'PGRST202' || error?.code === '42883' || error?.code === '42P01' || error?.code === 'PGRST205';
}

const STRIP_PREFIX = /^the\s+/i;
const STRIP_SUFFIX = /\s+(library|building|hall|centre|center|complex|dining|academic)$/i;

/**
 * A tile label from a place name when the registry has none: "The Terrace" → "Terrace",
 * "Athletic Complex" → "Athletic", "Dana Porter Library" → "Dana Porter". Initials when still long.
 * (A name that IS the suffix, like "Library", is kept.)
 */
export function shortLabelFor(name: string, given?: string | null): string {
  const set = given?.trim();
  if (set) return set;
  const base = name.trim();
  let s = base.replace(STRIP_PREFIX, '');
  const stripped = s.replace(STRIP_SUFFIX, '');
  if (stripped.length > 0) s = stripped;
  if (s.length <= 12) return s || base;
  const initials = s
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return initials.length >= 2 ? initials : s.slice(0, 10);
}

type TileRow = Omit<PlaceTile, 'short_label'> & { short_label: string | null };

/** Your campus's place tiles, most posted-at (24 h) first, then busiest. Never throws. */
export async function fetchPlaceTiles(campus: string | null | undefined): Promise<PlaceTile[]> {
  const { data, error } = await db.rpc('get_place_tiles');
  if (!error) {
    return ((data ?? []) as TileRow[]).map((t) => ({ ...t, short_label: shortLabelFor(t.name, t.short_label) }));
  }
  if (!isMissingServer(error)) console.warn('[place-feed] get_place_tiles failed', error.message);
  return fallbackTiles(campus);
}

/** Pre-0327: the registry + 0308's live counts (if those answer). */
async function fallbackTiles(campus: string | null | undefined): Promise<PlaceTile[]> {
  const live = await fetchPlaceLiveCounts().catch(() => [] as LivePlace[]);
  const liveById = new Map(live.map((p) => [p.place_id, p]));
  const { data, error } = await db
    .from('campus_places')
    .select('id, key, name, category, campus, sort_order')
    .eq('active', true)
    .order('sort_order', { ascending: true });
  if (error || !data) {
    // No registry read: place_live_counts alone (already your campus, busiest first).
    return live.map((p) => ({ ...p, short_label: shortLabelFor(p.name), posts_24h: 0 }));
  }
  type Row = { id: string; key: string; name: string; category: PlaceCategory; campus: string; sort_order: number };
  const rows = data as Row[];
  // place_live_counts knows your campus (verified first); otherwise your self-declared university.
  const want = live.length > 0 ? null : (campus ?? '').trim().toLowerCase();
  const mine = rows.filter((r) => (want === null ? liveById.has(r.id) : r.campus === want));
  return mine
    .map((r, i) => {
      const l = liveById.get(r.id);
      return {
        tile: {
          place_id: r.id,
          key: r.key,
          name: r.name,
          short_label: shortLabelFor(r.name),
          category: r.category,
          posts_24h: 0,
          live_count: l?.live_count ?? null,
          level: l?.level ?? 'quiet',
          friends_here: l?.friends_here ?? 0,
        } satisfies PlaceTile,
        i,
      };
    })
    .sort((a, b) => (b.tile.live_count ?? 0) - (a.tile.live_count ?? 0) || b.tile.friends_here - a.tile.friends_here || a.i - b.i)
    .map(({ tile }) => tile);
}

/**
 * Posts made at one place, newest first, each by its own audience. `null` = the server can't filter
 * by place yet (no 0327) — show the quiet empty state, never a crash.
 */
export async function fetchPlaceFeed(placeId: string, cursor: AgoraCursor | null = null, limit = 30): Promise<AgoraItem[] | null> {
  const { data, error } = await db.rpc('get_place_feed', {
    p_place_id: placeId,
    p_before: cursor?.created_at ?? null,
    p_limit: limit,
    p_before_id: cursor?.id ?? null,
  });
  if (isMissingServer(error)) return null;
  if (error) throw error;
  return (data ?? []) as AgoraItem[];
}
