import type { SupabaseClient } from '@supabase/supabase-js';

import { agoraPhotoUrl, fetchAgoraFeed, fetchAgoraItem } from '@/lib/api/agora';
import { mergeAgoraMeta } from '@/lib/api/agora-meta';
import { isTimelapsePost, itemVideo } from '@/lib/api/agora-video';
import { supabase } from '@/lib/supabase';
import type { AgoraAttachKind, AgoraAttachment, AgoraAttachSnapshot, AgoraCursor, AgoraItem } from '@/types/database';

// YOUR LOG — the posts you've put on the Log (Agora posts, 0128), for the Profile grid and the
// Archive's Posts tab. Read straight off agora_posts: its only SELECT policy is own-rows (0280's
// assertion), so this can only ever return the signed-in user's posts — never anyone else's.
//
// 26 §F · each row now says what KIND of tile it is (photo / video / timelapse / carousel / text),
// with the poster key, clip length and the lock-in's XP, so the grid can draw a clip as its poster
// frame with a play badge instead of a square of caption text. The same derivation runs over a
// feed row (postTileOfItem), so a friend's grid and your own are one component.
//
// Read-only; nothing here touches the economy (the Agora firewall, lib/api/agora.ts).

export type PostTileKind = 'photo' | 'video' | 'timelapse' | 'carousel' | 'text';

export type MyLogPost = {
  id: string;
  body: string | null;
  photoUrl: string | null;
  createdAt: string;
  /** Every frozen attachment, in composed order (0140). */
  attachments: AgoraAttachment[];
  kind: PostTileKind;
  /** The clip's poster frame in R2. Draw it through getAgoraVideoUrls(id), which signs it. */
  posterKey: string | null;
  durationS: number | null;
  /** XP from the lock-in snapshot; null when the post carries none (or 0). */
  xp: number | null;
  /** Carries a lock-in (the Lock-ins tab). */
  lockin: boolean;
  /** "Studying · 1h 52m" — what a bare lock-in tile says when there's no caption and no media. */
  lockinLine: string | null;
};

type PostRow = {
  id: string;
  body: string | null;
  photo_path: string | null;
  created_at: string;
  attachments: AgoraAttachment[] | null;
  attach_kind: AgoraAttachKind | null;
  attach_ref_id: string | null;
  attach_key: string | null;
  attach_snapshot: AgoraAttachSnapshot | null;
};

/** The raw column, normalised like agora_attachments_json: a pre-0140 row carries only the triple. */
function normaliseAttachments(row: PostRow): AgoraAttachment[] {
  if (Array.isArray(row.attachments) && row.attachments.length > 0) return row.attachments;
  if (!row.attach_kind) return [];
  return [{ kind: row.attach_kind, ref_id: row.attach_ref_id, key: row.attach_key, snapshot: row.attach_snapshot ?? {} }];
}

function durationLabel(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
}

/** One tile's facts, from the parts every post has. Pure. */
export function postTileOf(post: {
  id: string;
  body: string | null;
  photo_path: string | null;
  created_at: string;
  attachments: AgoraAttachment[];
}): MyLogPost {
  const attachments = post.attachments ?? [];
  const video = itemVideo({ attachments });
  const lock = attachments.find((a) => a?.kind === 'lockin');
  const snap: AgoraAttachSnapshot = lock?.snapshot ?? {};
  const extraPhotos = attachments.flatMap((a) => (a?.kind === 'lockin' ? (a.snapshot?.photos ?? []) : []));
  const photoCount = (post.photo_path ? 1 : 0) + extraPhotos.length;
  const kind: PostTileKind = video
    ? isTimelapsePost({ attachments })
      ? 'timelapse'
      : 'video'
    : photoCount > 1
      ? 'carousel'
      : photoCount === 1
        ? 'photo'
        : 'text';
  const xp = Number(snap.xp_earned) > 0 ? Math.round(Number(snap.xp_earned)) : null;
  const lockinLine = lock
    ? [snap.goal_label?.trim() || 'Locked in', snap.duration_seconds ? durationLabel(snap.duration_seconds) : null]
        .filter(Boolean)
        .join(' · ')
    : null;
  return {
    id: post.id,
    body: post.body,
    // A carousel's cover is its first photo; a lock-in that only carried extra photos leads with them.
    photoUrl: agoraPhotoUrl(post.photo_path ?? extraPhotos[0] ?? null),
    createdAt: post.created_at,
    attachments,
    kind,
    posterKey: video?.poster_key ?? null,
    durationS: video ? video.duration_s : null,
    xp,
    lockin: Boolean(lock),
    lockinLine,
  };
}

/** The same tile, from a feed row (get_agora_feed / get_agora_item shape). */
export function postTileOfItem(item: AgoraItem): MyLogPost {
  return postTileOf({
    id: item.id,
    body: item.body,
    photo_path: item.photo_path,
    created_at: item.created_at,
    attachments: item.attachments ?? [],
  });
}

/** Free keeps the current term (never under 8 weeks, lib/term.ts freeArchiveSince); Philoi+ keeps
 *  everything (PHILOI_PLUS_SPEC §4). `since` null = no window. A display window, not a deletion. */
export async function fetchMyLogPosts(userId: string, opts: { limit?: number; since?: Date | null } = {}): Promise<MyLogPost[]> {
  let q = supabase
    .from('agora_posts')
    .select('id, body, photo_path, created_at, attachments, attach_kind, attach_ref_id, attach_key, attach_snapshot')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(opts.limit ?? 60);
  if (opts.since) {
    q = q.gte('created_at', opts.since.toISOString());
  }
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as unknown as PostRow[]).map((r) =>
    postTileOf({ id: r.id, body: r.body, photo_path: r.photo_path, created_at: r.created_at, attachments: normaliseAttachments(r) })
  );
}

// ───────────────────────────── a profile's posts, as feed rows ─────────────────────────────

// The posts viewer (app/posts/[userId]) draws LogPostCard, so it needs whole feed rows (author,
// comment count, audience), not tiles. agora_posts is own-rows RLS, so someone else's posts can only
// come through a SECURITY DEFINER read that applies can_see_agora_post per row.
//
// `get_profile_posts(p_user_id, p_before_at, p_before_id, p_limit)` is that read (handed to the DB
// agent: same row shape and gates as get_agora_feed, one author, newest first). Until a server has
// it, this falls back to the Log's own read — get_agora_feed('log'), which already applies every
// audience and block rule — filtered to the author. The fallback can only ever show what the
// viewer's Log could show; it just may not reach far back.

const db = supabase as unknown as SupabaseClient;

function isMissingServer(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

const SCAN_PAGE = 50;
const SCAN_PAGES = 4;

export async function fetchProfilePosts(userId: string, opts: { limit?: number } = {}): Promise<AgoraItem[]> {
  const limit = opts.limit ?? 30;
  const { data, error } = await db.rpc('get_profile_posts', {
    p_user_id: userId,
    p_before_at: null,
    p_before_id: null,
    p_limit: limit,
  });
  if (!error) return mergeAgoraMeta(((data ?? []) as AgoraItem[]).filter((r) => r.item_type === 'post'));
  if (!isMissingServer(error)) throw error;

  const out: AgoraItem[] = [];
  let cursor: AgoraCursor | null = null;
  for (let page = 0; page < SCAN_PAGES && out.length < limit; page++) {
    const rows: AgoraItem[] = await fetchAgoraFeed('log', cursor, SCAN_PAGE);
    for (const r of rows) if (r.item_type === 'post' && r.user_id === userId) out.push(r);
    if (rows.length < SCAN_PAGE) break;
    const last = rows[rows.length - 1];
    cursor = { created_at: last.created_at, id: last.id };
  }
  return mergeAgoraMeta(out.slice(0, limit));
}

/**
 * The viewer's list: the author's posts, newest first, ALWAYS containing the tapped post (it may
 * sit past the fallback's reach). For your own profile, `ownIds` (the grid's ids) are filled in one
 * by one where the batch read missed them, so the viewer holds exactly what the grid shows.
 */
export async function fetchViewerPosts(
  userId: string,
  opts: { startId?: string | null; ownIds?: string[] | null; limit?: number } = {}
): Promise<AgoraItem[]> {
  const items = await fetchProfilePosts(userId, { limit: opts.limit });
  const have = new Set(items.map((i) => i.id));
  const wanted = [...(opts.startId ? [opts.startId] : []), ...(opts.ownIds ?? [])].filter((id) => !have.has(id));
  const missing = [...new Set(wanted)].slice(0, 30);
  if (missing.length > 0) {
    const extra = await Promise.all(missing.map((id) => fetchAgoraItem(id, 'post').catch(() => null)));
    const found = extra.filter((x): x is AgoraItem => x != null && x.user_id === userId);
    items.push(...(await mergeAgoraMeta(found)));
  }
  return items.sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));
}

// ───────────────────────────── the place chip (26 §H) ─────────────────────────────

/** The chip's words for a post tagged off campus (0344's agora_posts.off_campus). */
export const OFF_CAMPUS_LABEL = 'Off-campus';

/**
 * The location chip a post wears, everywhere a post is drawn: the tagged spot (0308) when there is
 * one; else "Off-campus" when the composer saw a precise fix outside every campus spot (0344);
 * else NOTHING. Never the poster's university — the school lives on the profile, and a post from a
 * bedroom used to read "Wilfrid Laurier". Lives here, not in log-post-card, so home-feed can use it
 * without a require cycle (log-post-card imports home-feed).
 */
export function postPlaceLabel(item: { place_label?: string | null; off_campus?: boolean | null }): string | null {
  if (item.place_label) return item.place_label;
  if (item.off_campus) return OFF_CAMPUS_LABEL;
  return null;
}
