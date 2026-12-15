import { useEffect, useState } from 'react';

import { useAuth } from '@/lib/auth/auth-context';
import { fetchMyPresence, fetchPlaceLiveCounts } from '@/lib/api/presence';
import { sessionLabel } from '@/lib/goal-types';
import { supabase } from '@/lib/supabase';
import type { GoalType, LockInCategory } from '@/types/database';

// Everything a lock-in share sticker prints (SHARE-1 lockin / workout templates): time, what for,
// when, and for a gym session the exercise and set counts. Nothing else is fetched on purpose —
// rank, Board position, XP, weight lifted and health metrics beyond time / exercises / sets are
// never on a sticker, so the old board-position and volume fetches are gone with the FIX-K card.

/** The finished session the sticker is about. */
export type StickerSession = {
  checkInId: string;
  goalType: GoalType;
  /** Deep Work is goal_type 'custom': the category is what names it (B2.3). */
  category?: LockInCategory | null;
  goalDetail: string | null;
  durationSeconds: number;
  /** Kept for callers; never printed (XP is not on a sticker). */
  xpEarned?: number;
  /** Kept for callers; never printed. */
  distanceM?: number | null;
  /** Kept for callers; the streak has its own template. */
  streakDays?: number;
  /** When the session ended (ISO). Defaults to now — the done screen shares a session that just ended. */
  endedAt?: string | null;
  /**
   * Look up the place the person is checked in at, for the Location toggle. Only true straight
   * after the session (the done screen): presence is "where I am now", which is wrong for an old one.
   */
  lookUpPlace?: boolean;
};

export type StickerModel = {
  /** "1h 42m" */
  time: string;
  /** "Study · KP344" */
  label: string;
  /** "Wed 9:40pm" */
  when: string;
  isGym: boolean;
  /** "Push day" / "Gym" — the workout template's accent label. */
  workoutTitle: string;
  exercises: number;
  sets: number;
  /** The place NAME the Location toggle may add (never shown unless the person turns it on). */
  place: string | null;
};

/** "1h 42m" / "42m" / "40s" — the overlay's time. */
export function overlayDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Wed 9:40pm" — the overlay's when. */
export function overlayWhen(d: Date): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${h % 12 === 0 ? 12 : h % 12}:${m}${h < 12 ? 'am' : 'pm'}`;
}

const UNIVERSITY_SHORT: Record<string, string> = {
  'Wilfrid Laurier University': 'Laurier',
  'Toronto Metropolitan University': 'TMU',
  'University of Toronto': 'UofT',
  "Queen's University": "Queen's",
};

/** "Wilfrid Laurier University" -> "Laurier" — the word people actually say. */
export function shortUniversityName(name: string): string {
  if (UNIVERSITY_SHORT[name]) return UNIVERSITY_SHORT[name];
  const words = name
    .replace(/\b(University|College|Institute|of|The)\b/gi, '')
    .split(/\s+/)
    .filter(Boolean);
  return words[words.length - 1] ?? name;
}

/**
 * The session's exercise and set counts from check_in_workout_sets (the per-exercise roll-up
 * stop_lock_in_session writes). Counts only: the weights in those rows are never read here.
 */
async function fetchWorkoutCounts(checkInId: string): Promise<{ exercises: number; sets: number }> {
  const { data, error } = await supabase.from('check_in_workout_sets').select('sets').eq('check_in_id', checkInId);
  if (error) throw error;
  const rows = (data ?? []) as { sets: number | null }[];
  return { exercises: rows.length, sets: rows.reduce((n, r) => n + Number(r.sets ?? 0), 0) };
}

/** The NAME of the place the person is checked in at right now, or null. */
async function fetchCurrentPlaceName(userId: string): Promise<string | null> {
  const me = await fetchMyPresence(userId);
  if (!me?.place_id) return null;
  const places = await fetchPlaceLiveCounts();
  return places.find((p) => p.place_id === me.place_id)?.name ?? null;
}

type Fetched = { forCheckIn: string | null; exercises: number; sets: number; place: string | null };

const EMPTY: Fetched = { forCheckIn: null, exercises: 0, sets: 0, place: null };

export function useStickerModel(session: StickerSession | null): { model: StickerModel | null } {
  const { profile } = useAuth();
  const [fetched, setFetched] = useState<Fetched>(EMPTY);
  // "Now", fixed at mount: render stays pure, and the done screen's share is about a session that
  // ended a moment ago.
  const [now] = useState(() => new Date());
  const userId = profile?.id ?? null;
  const checkInId = session?.checkInId ?? null;
  const isGym = session?.goalType === 'gym';
  const lookUpPlace = session?.lookUpPlace === true;

  useEffect(() => {
    if (!checkInId) return;
    let cancelled = false;
    const soft = <T,>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback);
    void Promise.all([
      isGym ? soft(fetchWorkoutCounts(checkInId), { exercises: 0, sets: 0 }) : Promise.resolve({ exercises: 0, sets: 0 }),
      lookUpPlace && userId ? soft(fetchCurrentPlaceName(userId), null) : Promise.resolve(null),
    ]).then(([counts, place]) => {
      if (cancelled) return;
      setFetched({ forCheckIn: checkInId, exercises: counts.exercises, sets: counts.sets, place });
    });
    return () => {
      cancelled = true;
    };
  }, [checkInId, userId, isGym, lookUpPlace]);

  if (!session) return { model: null };
  const same = fetched.forCheckIn === session.checkInId;
  const kind = sessionLabel(session.goalType, session.category);
  const detail = session.goalDetail?.trim() || null;
  const ended = session.endedAt ? new Date(session.endedAt) : now;

  return {
    model: {
      time: overlayDuration(session.durationSeconds),
      label: detail && detail !== kind ? `${kind} · ${detail}` : kind,
      when: overlayWhen(Number.isNaN(ended.getTime()) ? now : ended),
      isGym: session.goalType === 'gym',
      workoutTitle: detail ?? kind,
      exercises: same ? fetched.exercises : 0,
      sets: same ? fetched.sets : 0,
      place: same ? fetched.place : null,
    },
  };
}
