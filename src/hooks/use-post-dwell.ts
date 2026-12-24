import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, type ViewabilityConfig, type ViewToken } from 'react-native';

import { logPostViews, type PostView } from '@/lib/api/live26';
import { useAuth } from '@/lib/auth/auth-context';

// POST DWELL (spec 26 §I, 27 §3 Agent 4): how long a post was actually on screen, for the For campus
// ranking's quality term. Owner: Agent 4. Agent 2 imports it in the posts viewer. Keep the signature.
//
// Rules:
//   · a post counts while it is ≥60% visible (FlatList viewability, itemVisiblePercentThreshold 60);
//   · only while the app is in the foreground AND the screen is focused (tabs stay mounted frozen,
//     so a Log left visible under another tab must not keep counting);
//   · views under 1 s are dropped (minimumViewTime 1000 holds the "viewable" report until then, and
//     the dwell is measured from when it first qualified: report time − 1 s);
//   · never your own posts;
//   · one dwell per post per batch (the longest view; the server keeps greatest(existing, new) per
//     viewer per post per day, capped at 120 s, so the client does the same);
//   · batched: flushed to log_post_views every 15 s, when the app backgrounds, when the screen
//     blurs, and when the last list using it unmounts. Fire-and-forget: a missing server is a no-op
//     (live26.logPostViews) and a failed batch is dropped, never retried into a loop.
//
// Wiring: spread both returned values onto the FlatList. They are stable for the hook's lifetime
// (FlatList throws if onViewableItemsChanged changes on the fly). Must be used inside a screen
// (it reads navigation focus).

export type DwellTarget = { postId: string; authorId: string };

const VIEWABILITY: ViewabilityConfig = { itemVisiblePercentThreshold: 60, minimumViewTime: 1000 };
const MIN_DWELL_MS = 1000;
const MAX_DWELL_MS = 120_000;
const FLUSH_MS = 15_000;

// ── the batch, shared by every list using the hook ──
const pending = new Map<string, number>();
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function enqueue(postId: string, ms: number) {
  if (!Number.isFinite(ms) || ms < MIN_DWELL_MS) return;
  pending.set(postId, Math.min(MAX_DWELL_MS, Math.max(pending.get(postId) ?? 0, ms)));
}

function flush() {
  if (pending.size === 0) return;
  const views: PostView[] = [...pending].map(([post_id, dwell_ms]) => ({ post_id, dwell_ms: Math.round(dwell_ms) }));
  pending.clear();
  logPostViews(views).catch(() => {
    // telemetry: a failed batch is dropped
  });
}

function retain() {
  users++;
  if (!timer) timer = setInterval(flush, FLUSH_MS);
}

function release() {
  users = Math.max(0, users - 1);
  if (users === 0) {
    if (timer) clearInterval(timer);
    timer = null;
    flush();
  }
}

export function usePostDwell<T>(getTarget: (item: T) => DwellTarget | null): {
  viewabilityConfig: ViewabilityConfig;
  onViewableItemsChanged: (info: { viewableItems: ViewToken<T>[]; changed: ViewToken<T>[] }) => void;
} {
  const { session } = useAuth();
  const myId = session?.user.id ?? null;

  // Latest values for the stable callback below (assigned after render, never during it).
  const getRef = useRef(getTarget);
  const myIdRef = useRef(myId);
  useEffect(() => {
    getRef.current = getTarget;
    myIdRef.current = myId;
  });

  /** Posts on screen right now (≥60%, ≥1 s, not mine), whether or not we're counting. */
  const visible = useRef(new Set<string>());
  /** Open intervals: post → when its current counted stretch began. */
  const open = useRef(new Map<string, number>());
  const focused = useRef(false);
  const appActive = useRef(AppState.currentState === 'active');

  const close = useCallback((postId: string, now: number) => {
    const start = open.current.get(postId);
    if (start == null) return;
    open.current.delete(postId);
    enqueue(postId, now - start);
  }, []);
  const pause = useCallback(() => {
    const now = Date.now();
    for (const id of [...open.current.keys()]) close(id, now);
  }, [close]);
  const resume = useCallback(() => {
    const now = Date.now();
    for (const id of visible.current) if (!open.current.has(id)) open.current.set(id, now);
  }, []);

  useEffect(() => {
    retain();
    const sub = AppState.addEventListener('change', (st) => {
      const active = st === 'active';
      if (active === appActive.current) return;
      appActive.current = active;
      if (active) {
        if (focused.current) resume();
      } else {
        pause();
        flush();
      }
    });
    return () => {
      sub.remove();
      pause();
      release();
    };
  }, [pause, resume]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      if (appActive.current) resume();
      return () => {
        focused.current = false;
        pause();
        flush();
      };
    }, [pause, resume])
  );

  const onViewableItemsChanged = useCallback(
    ({ changed }: { viewableItems: ViewToken<T>[]; changed: ViewToken<T>[] }) => {
      const now = Date.now();
      const counting = focused.current && appActive.current;
      for (const token of changed) {
        const target = token.item == null ? null : getRef.current(token.item);
        if (!target || !target.postId) continue;
        if (myIdRef.current && target.authorId === myIdRef.current) continue;
        const id = target.postId;
        if (token.isViewable) {
          visible.current.add(id);
          // the viewable report arrives minimumViewTime after it qualified: count from then
          if (counting && !open.current.has(id)) open.current.set(id, now - (VIEWABILITY.minimumViewTime ?? 0));
        } else {
          visible.current.delete(id);
          close(id, now);
        }
      }
    },
    [close]
  );

  return { viewabilityConfig: VIEWABILITY, onViewableItemsChanged };
}
