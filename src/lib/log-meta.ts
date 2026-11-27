import { mergeAgoraMeta } from '@/lib/api/agora-meta';
import type { AgoraItem } from '@/types/database';

// The v2 Log's one hook into post meta (campus spot + Afterglow flag). Every page the Log fetches
// passes through here. 0308's get_agora_post_meta fills place_label / afterglow; on a server
// without 0308 mergeAgoraMeta returns the page untouched, so the Log simply shows no chips.
export async function withPostMeta(items: AgoraItem[]): Promise<AgoraItem[]> {
  return mergeAgoraMeta(items);
}
