import type { SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';

import { agoraPhotoUrl } from '@/lib/api/agora';
import { campfireUrl } from '@/lib/api/discover';
import { useAuth } from '@/lib/auth/auth-context';
import { sessionLabel } from '@/lib/goal-types';
import { supabase } from '@/lib/supabase';
import { WEEK_MS, weekStart } from '@/lib/time/week';
import type { GoalType } from '@/types/database';

// ── SOUVENIRS (SOUVENIRS.md §1–§3) ────────────────────────────────────────────────────────────────
//
// A souvenir is MINE: my lock-ins and my posts, never a friend's photo. That is the consent line
// Afterglow already draws ("consented faces only"): a weekend collage that someone posts to their
// own Instagram can only be made of pictures they took and chose to put into Philoi. So every read
// here is an own-row read (agora_posts_own / check_ins own RLS), not the feed.
//
// The week is the app's one week: Sunday 00:00 UTC (src/lib/time/week.ts). The Monday-morning
// souvenir is the week that just closed, so "this souvenir" = [weekStart - 7d, weekStart).

// agora_posts and 0308's place_label / afterglow columns are not in the generated Database types;
// untyped handle scoped to this file, same as agora-meta.ts.
const db = supabase as unknown as SupabaseClient;
const LOCKIN_BUCKET = 'check-in-photos';

export type Moment = {
  id: string;
  kind: 'lockin' | 'post';
  /** Display URL (public agora photo, or a signed check-in photo good for an hour). */
  photoUrl: string | null;
  at: string;
  /** "Library", "Wilf's" — the spot it was tagged at, when it was. */
  place: string | null;
  /** "Study", "Gym" — what a lock-in was for. Null on a post. */
  what: string | null;
  durationSeconds: number | null;
  afterglow: boolean;
};

export type WeekWindow = { fromMs: number; toMs: number; index: number };

/** The week that most recently CLOSED — what Monday's souvenir is about. `back` = weeks further back. */
export function lastClosedWeek(now: number = Date.now(), back = 0): WeekWindow {
  const toMs = weekStart(now) - back * WEEK_MS;
  return { fromMs: toMs - WEEK_MS, toMs, index: Math.round(toMs / WEEK_MS) };
}

/** "Nov 22 – 28". The window ends at Sunday 00:00, so the last day shown is the Saturday before it. */
export function formatWeekRange(w: WeekWindow): string {
  const fmt = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${fmt(w.fromMs)} – ${fmt(w.toMs - 1)}`;
}

/** Every moment of mine in [fromMs, toMs), newest first. Photos first-class; text-only posts dropped. */
export async function fetchMyMoments(userId: string, fromMs: number, toMs: number): Promise<Moment[]> {
  const from = new Date(fromMs).toISOString();
  const to = new Date(toMs).toISOString();

  const [lockins, posts] = await Promise.all([
    supabase
      .from('check_ins')
      .select('id, goal_type, category, duration_seconds, photo_url, created_at')
      .eq('user_id', userId)
      .gt('duration_seconds', 0)
      .is('removed_at', null)
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at', { ascending: false })
      .limit(60),
    db
      .from('agora_posts')
      .select('id, photo_path, place_label, afterglow, created_at')
      .eq('user_id', userId)
      .not('photo_path', 'is', null)
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at', { ascending: false })
      .limit(60),
  ]);
  if (lockins.error) throw lockins.error;
  // A server without 0308 has no place_label/afterglow columns; the souvenir still works without posts.
  const postRows = posts.error ? [] : ((posts.data ?? []) as PostRow[]);

  const lockinRows = lockins.data ?? [];
  const paths = lockinRows.map((r) => r.photo_url).filter((p): p is string => Boolean(p));
  const { data: signed } = paths.length > 0 ? await supabase.storage.from(LOCKIN_BUCKET).createSignedUrls(paths, 60 * 60) : { data: null };
  const urlByPath = new Map(signed?.map((s) => [s.path, s.signedUrl]));

  const out: Moment[] = [
    ...lockinRows.map((r) => ({
      id: r.id,
      kind: 'lockin' as const,
      photoUrl: r.photo_url ? (urlByPath.get(r.photo_url) ?? null) : null,
      at: r.created_at,
      place: null,
      what: sessionLabel(r.goal_type as GoalType, r.category),
      durationSeconds: r.duration_seconds,
      afterglow: false,
    })),
    ...postRows.map((r) => ({
      id: r.id,
      kind: 'post' as const,
      photoUrl: agoraPhotoUrl(r.photo_path),
      at: r.created_at,
      place: r.place_label ?? null,
      what: null,
      durationSeconds: null,
      afterglow: r.afterglow === true,
    })),
  ];
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

type PostRow = { id: string; photo_path: string | null; place_label: string | null; afterglow: boolean | null; created_at: string };

export type SouvenirStats = { lockIns: number; hours: number; topPlace: string | null; photos: number };

/** Counts about ME, for my souvenir. Never a rank, never a comparison (FEED_AND_NAV §1). */
export function souvenirStats(moments: Moment[]): SouvenirStats {
  const lockIns = moments.filter((m) => m.kind === 'lockin');
  const seconds = lockIns.reduce((sum, m) => sum + (m.durationSeconds ?? 0), 0);
  const places = new Map<string, number>();
  for (const m of moments) if (m.place) places.set(m.place, (places.get(m.place) ?? 0) + 1);
  const topPlace = [...places.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    lockIns: lockIns.length,
    hours: Math.round((seconds / 3600) * 10) / 10,
    topPlace,
    photos: moments.filter((m) => m.photoUrl).length,
  };
}

/** "1:40am" — the Afterglow overlay's time. */
export function afterglowTimeLabel(at: Date): string {
  return at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '').toLowerCase();
}

/** The watermark on every share (§2): philoi.app/username. Null until a handle exists. */
export function storyWatermark(handle: string | null | undefined): string | null {
  return handle ? campfireUrl(handle) : null;
}

/** My moments in a window, loaded once per window. `null` while loading. */
export function useMyMoments(win: { fromMs: number; toMs: number } | null): { moments: Moment[] | null; error: boolean } {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [state, setState] = useState<{ key: string; moments: Moment[] | null; error: boolean }>({ key: '', moments: null, error: false });
  const key = win && userId ? `${userId}:${win.fromMs}:${win.toMs}` : '';

  useEffect(() => {
    if (!win || !userId) return;
    let alive = true;
    fetchMyMoments(userId, win.fromMs, win.toMs)
      .then((moments) => alive && setState({ key, moments, error: false }))
      .catch((e) => {
        console.warn('[souvenirs] could not load moments:', e);
        if (alive) setState({ key, moments: [], error: true });
      });
    return () => {
      alive = false;
    };
    // `key` encodes win + user; the object identity of `win` is irrelevant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state.key === key ? { moments: state.moments, error: state.error } : { moments: null, error: false };
}

/**
 * This weekend's Afterglow window, for "share your night": from the most recent Friday 20:00 local
 * until now. Wide enough to hold Fri–Sun nights; the moments themselves are filtered by `afterglow`.
 */
export function thisWeekendWindow(now: Date = new Date()): { fromMs: number; toMs: number } {
  const d = new Date(now);
  // Back to the Friday that opened this weekend (Mon 00:00–03:59 is still Sunday night's tail).
  const back = (d.getDay() + 2) % 7; // Fri→0, Sat→1, Sun→2, Mon→3 …
  d.setDate(d.getDate() - back);
  d.setHours(20, 0, 0, 0);
  if (d.getTime() > now.getTime()) d.setDate(d.getDate() - 7);
  return { fromMs: d.getTime(), toMs: now.getTime() + 60_000 };
}
