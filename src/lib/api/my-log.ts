import { agoraPhotoUrl } from '@/lib/api/agora';
import { supabase } from '@/lib/supabase';

// YOUR LOG — the posts you've put on the Log (Agora posts, 0128), for the Profile grid and the
// Archive's Posts tab. Read straight off agora_posts: its only SELECT policy is own-rows (0280's
// assertion), so this can only ever return the signed-in user's posts — never anyone else's.
//
// Read-only; nothing here touches the economy (the Agora firewall, lib/api/agora.ts).

export type MyLogPost = {
  id: string;
  body: string | null;
  photoUrl: string | null;
  createdAt: string;
};

/** Free keeps ~8 weeks of Archive; Philoi+ keeps everything (PHILOI_v2_DIRECTION §10). */
export const FREE_ARCHIVE_WEEKS = 8;

export async function fetchMyLogPosts(userId: string, opts: { limit?: number; sinceWeeks?: number | null } = {}): Promise<MyLogPost[]> {
  let q = supabase
    .from('agora_posts')
    .select('id, body, photo_path, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(opts.limit ?? 60);
  if (opts.sinceWeeks) {
    q = q.gte('created_at', new Date(Date.now() - opts.sinceWeeks * 7 * 86_400_000).toISOString());
  }
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((r: { id: string; body: string | null; photo_path: string | null; created_at: string }) => ({
    id: r.id,
    body: r.body,
    photoUrl: agoraPhotoUrl(r.photo_path),
    createdAt: r.created_at,
  }));
}
