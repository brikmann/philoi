import type { PostgrestError } from '@supabase/supabase-js';

import type { Range, SessionRow } from '@/lib/patterns';
import { supabase } from '@/lib/supabase';

// YOUR SESSIONS, for /patterns (PHILOI_PLUS_SPEC §3). Read-only; nothing here touches the economy.
//
// check_ins RLS lets circle-mates read each other's rows, so every query filters user_id to the
// signed-in user explicitly: Patterns is about YOU, and must never count a friend's lock-in.
// Completed sessions only (duration_seconds set), never removed ones (removed_at null).

const PAGE = 1000;
/** Sessions are placed at their START, which can be up to a day before created_at (the end). */
const EDGE_MS = 86_400_000;

export async function fetchMySessions(userId: string, range: Range): Promise<SessionRow[]> {
  const out: SessionRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('check_ins')
      .select('id, created_at, duration_seconds, category, goal_type')
      .eq('user_id', userId)
      .is('removed_at', null)
      .not('duration_seconds', 'is', null)
      .gte('created_at', range.start.toISOString())
      .lt('created_at', new Date(range.end.getTime() + EDGE_MS).toISOString())
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as SessionRow[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** When you first locked in, for the term switcher's oldest term. null = never. */
export async function fetchFirstSessionAt(userId: string): Promise<Date | null> {
  const { data, error } = await supabase
    .from('check_ins')
    .select('created_at')
    .eq('user_id', userId)
    .is('removed_at', null)
    .not('duration_seconds', 'is', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? new Date((data as { created_at: string }).created_at) : null;
}

// check_in_places arrives with 0316 and isn't in the generated Database types yet.
type PlacesQuery = {
  eq: (c: string, v: string) => PlacesQuery;
  gte: (c: string, v: string) => PlacesQuery;
  lt: (c: string, v: string) => PlacesQuery;
  order: (c: string, o: { ascending: boolean }) => PlacesQuery;
  range: (a: number, b: number) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;
};
type UntypedFrom = (table: string) => { select: (cols: string) => PlacesQuery };

/**
 * Where your sessions ended (0316 check_in_places: own rows only, stamped only with location on), for
 * "Where you lock in best". Resolves empty on any error, including before 0316 exists: the card just
 * doesn't show. Returns check_in id -> place id, and place id -> name.
 */
export async function fetchMyPlaces(
  userId: string,
  range: Range
): Promise<{ byCheckIn: Map<string, string>; names: Map<string, string> }> {
  const byCheckIn = new Map<string, string>();
  const names = new Map<string, string>();
  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await (supabase.from as unknown as UntypedFrom)
        .call(supabase, 'check_in_places')
        .select('check_in_id, place_id, campus_places(name)')
        .eq('user_id', userId)
        .gte('created_at', range.start.toISOString())
        .lt('created_at', new Date(range.end.getTime() + EDGE_MS).toISOString())
        .order('created_at', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as { check_in_id: string; place_id: string; campus_places: { name: string } | { name: string }[] | null }[];
      for (const r of rows) {
        byCheckIn.set(r.check_in_id, r.place_id);
        const place = Array.isArray(r.campus_places) ? r.campus_places[0] : r.campus_places;
        if (place?.name) names.set(r.place_id, place.name);
      }
      if (rows.length < PAGE) break;
    }
  } catch (e) {
    console.warn('[patterns] places unavailable:', e);
    byCheckIn.clear();
    names.clear();
  }
  return { byCheckIn, names };
}
