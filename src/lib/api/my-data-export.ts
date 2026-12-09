import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { agoraPhotoUrl } from '@/lib/api/agora';
import { exportBaseName, timelineCsv, type ExportBundle, type ExportPost, type ExportSession } from '@/lib/export-format';
import { supabase } from '@/lib/supabase';

// EXPORT YOUR DATA (PHILOI_PLUS_SPEC §4). Free for everyone, never gated: your data is yours.
//
// Reads only the signed-in user's own rows, each filtered by user_id explicitly. check_ins RLS is
// wider than own-rows (circle-mates can read each other's check-ins), so the filter is what keeps a
// friend's session out of your file, not RLS. agora_posts is own-rows RLS (0280), filtered anyway.
//
// The export is the WHOLE history, whatever the Archive shows: the free Archive's term window is a
// display limit, not a deletion, and an export that silently dropped old rows would not be "yours".
//
// Read-only. Nothing here touches the economy, XP or rank.

export type ExportFormat = 'json' | 'csv';

const PAGE = 1000;

/** Every row of a query, a page at a time (PostgREST caps a response at 1000 rows). */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export async function collectMyData(userId: string): Promise<ExportBundle> {
  const [profile, sessions, posts] = await Promise.all([
    supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) throw error;
        return (data ?? null) as Record<string, unknown> | null;
      }),
    allRows<ExportSession>((from, to) =>
      supabase
        .from('check_ins')
        .select('id, created_at, category, activity, goal_type, goal_label, goal_detail, duration_seconds, distance_m, caption, status, source')
        .eq('user_id', userId)
        .is('removed_at', null)
        .order('created_at', { ascending: true })
        .range(from, to)
    ),
    allRows<{ id: string; created_at: string; body: string | null; photo_path: string | null }>((from, to) =>
      supabase
        .from('agora_posts')
        .select('id, created_at, body, photo_path')
        .eq('user_id', userId)
        .order('created_at', { ascending: true })
        .range(from, to)
    ).then((rows): ExportPost[] =>
      rows.map((r) => ({ id: r.id, created_at: r.created_at, body: r.body, photo_url: agoraPhotoUrl(r.photo_path) }))
    ),
  ]);
  return { exported_at: new Date().toISOString(), app: 'Philoi', profile, sessions, posts };
}

/**
 * Build the export, write it to the cache and open the system share sheet (save to Files, AirDrop,
 * mail it to yourself). Resolves once the sheet closes. Throws if sharing isn't available here.
 */
export async function exportMyData(userId: string, format: ExportFormat): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing isn’t available on this device.');
  }
  const bundle = await collectMyData(userId);
  const base = exportBaseName(new Date());
  const file = new File(Paths.cache, format === 'json' ? `${base}.json` : `${base}.csv`);
  file.create({ overwrite: true });
  file.write(format === 'json' ? JSON.stringify(bundle, null, 2) : timelineCsv(bundle));
  await Sharing.shareAsync(
    file.uri,
    format === 'json'
      ? { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Export your Philoi data' }
      : { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: 'Export your Philoi data' }
  );
}
