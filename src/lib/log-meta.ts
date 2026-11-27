import type { AgoraItem } from '@/types/database';

// The v2 Log's one hook into post meta (campus spot + Afterglow flag). Every page the Log fetches
// passes through here. Identity until 0308's agora post meta exists; then this calls
// mergeAgoraMeta (src/lib/api/agora-meta.ts) and nothing else in the Log changes.
export async function withPostMeta(items: AgoraItem[]): Promise<AgoraItem[]> {
  return items;
}
