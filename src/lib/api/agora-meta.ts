import type { SupabaseClient } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';
import type { AgoraItem } from '@/types/database';

// A post's campus spot + Afterglow flag (0308). These live in their own columns, written by
// set_agora_post_meta right after create_agora_post, because restating create_agora_post /
// get_agora_feed from this tree would revert prod's 0303–0307 bodies. Reads are one batched call
// per feed page, gated server-side by the same per-post check the feed uses (can_see_agora_post).

// 0308's RPCs are not in the generated Database types yet; untyped handle scoped to this file.
const db = supabase as unknown as SupabaseClient;

type MetaRow = { post_id: string; place_id: string | null; place_label: string | null; afterglow: boolean; off_campus?: boolean };

function isMissingServer(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42P01';
}

/** Tag a just-created post. Throws the server's message (e.g. the Afterglow window) on refusal. */
export async function setAgoraPostMeta(postId: string, meta: { placeId: string | null; afterglow: boolean }): Promise<void> {
  if (!meta.placeId && !meta.afterglow) return;
  const { error } = await db.rpc('set_agora_post_meta', {
    p_post_id: postId,
    p_place_id: meta.placeId,
    p_afterglow: meta.afterglow,
  });
  if (isMissingServer(error)) return;
  if (error) throw error;
}

/** Fill place_label / afterglow / off_campus (0344) on a page of feed items. Never throws: a failed read = no chips. */
export async function mergeAgoraMeta(items: AgoraItem[]): Promise<AgoraItem[]> {
  const ids = items.filter((i) => i.item_type === 'post').map((i) => i.id);
  if (ids.length === 0) return items;
  try {
    const { data, error } = await db.rpc('get_agora_post_meta', { p_post_ids: ids.slice(0, 200) });
    if (error || !data) return items;
    const byId = new Map((data as MetaRow[]).map((r) => [r.post_id, r]));
    return items.map((i) => {
      const m = i.item_type === 'post' ? byId.get(i.id) : undefined;
      return m ? { ...i, place_label: m.place_label, afterglow: m.afterglow, off_campus: m.off_campus ?? false } : i;
    });
  } catch {
    return items;
  }
}
