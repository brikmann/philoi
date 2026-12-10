import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

// CORE-1 §E — the reads and writes behind the integration detail screens (mocks 27–33) and the
// profile blocks they feed (migration 0324). Every integration is FREE: nothing in this file reads
// Philoi+, and nothing may.

// ───────────────────────────── profile "This week" + "Going" (mock 33) ─────────────────────────────

export type ProfileWeek = {
  lockedInSeconds: number;
  workouts: number;
  /** Null unless the subject turned on "Show weekly steps on my profile" and synced this week. */
  steps: number | null;
  nextEvent: { id: string; title: string; startsAt: string; club: string; place: string | null } | null;
};

type ProfileWeekRow = {
  locked_in_seconds: number | null;
  workouts: number | null;
  steps: number | null;
  next_event_id: string | null;
  next_event_title: string | null;
  next_event_starts_at: string | null;
  next_event_club: string | null;
  next_event_place: string | null;
};

/**
 * Self, or an accepted friend. Anyone else gets null (the RPC returns no row). The server already
 * applied every switch: a friend never gets Strava-sourced time (§B), and steps only with show_steps.
 */
export async function fetchProfileWeek(userId: string): Promise<ProfileWeek | null> {
  const { data, error } = await supabase.rpc('get_profile_week', { p_user_id: userId });
  if (error) throw error;
  const r = ((data ?? []) as ProfileWeekRow[])[0];
  if (!r) return null;
  return {
    lockedInSeconds: r.locked_in_seconds ?? 0,
    workouts: r.workouts ?? 0,
    steps: r.steps,
    nextEvent:
      r.next_event_id && r.next_event_title && r.next_event_starts_at
        ? {
            id: r.next_event_id,
            title: r.next_event_title,
            startsAt: r.next_event_starts_at,
            club: r.next_event_club ?? '',
            place: r.next_event_place,
          }
        : null,
  };
}

// ───────────────────────────── steps on profile (mock 32) ─────────────────────────────

/** Off also deletes the stored weekly total server-side. */
export async function setShowSteps(on: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_my_show_steps', { p_on: on });
  if (error) throw error;
}

/** A no-op server-side while show_steps is off — nothing is stored then. */
export async function pushWeekSteps(weekStart: Date, steps: number): Promise<void> {
  const ymd = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, '0')}-${String(weekStart.getDate()).padStart(2, '0')}`;
  const { error } = await supabase.rpc('set_my_week_steps', { p_week_start: ymd, p_steps: Math.max(0, Math.round(steps)) });
  if (error) throw error;
}

// ───────────────────────────── Spotify "On my profile" (§F owns the column) ─────────────────────────────

/**
 * profiles.show_now_playing is created by §F's migration (0323), not this branch's. Until that lands
 * the column doesn't exist: the read returns false and the write throws, which the screen reports.
 * Typed as unknown on purpose so this compiles before the generated types know the column.
 */
export async function getShowNowPlaying(userId: string): Promise<boolean> {
  const { data, error } = await supabase.from('profiles').select('show_now_playing').eq('id', userId).maybeSingle();
  if (error || !data) return false;
  return (data as unknown as { show_now_playing?: unknown }).show_now_playing === true;
}

export async function setShowNowPlaying(userId: string, on: boolean): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ show_now_playing: on } as unknown as Partial<Profile>)
    .eq('id', userId);
  if (error) throw error;
}

// ───────────────────────────── lock-in music chip (mock 28) ─────────────────────────────

export type LockInMusic = { title: string; artist: string | null; url: string };

export function spotifyTrackUrl(trackId: string): string {
  return `https://open.spotify.com/track/${trackId}`;
}

/** Best-effort: the chip is a nicety, so nothing here may ever block or fail a lock-in. */
export async function setLockInMusic(sessionId: string, music: LockInMusic): Promise<void> {
  await supabase.rpc('set_lock_in_music', {
    p_session_id: sessionId,
    p_title: music.title,
    p_artist: music.artist,
    p_url: music.url,
  });
}

/** The song you started to, for a finished lock-in's Done card. Owner only. */
export async function fetchLockInMusic(checkInId: string): Promise<LockInMusic | null> {
  const { data, error } = await supabase.rpc('get_lockin_music', { p_check_in_id: checkInId });
  if (error) return null;
  const r = ((data ?? []) as { title: string; artist: string | null; url: string }[])[0];
  return r ? { title: r.title, artist: r.artist, url: r.url } : null;
}

/** The song you started to, while the session is still running. Owner only (own-rows RLS). */
export async function fetchSessionMusic(sessionId: string): Promise<LockInMusic | null> {
  const { data, error } = await supabase.from('lock_in_music').select('title, artist, url').eq('session_id', sessionId).maybeSingle();
  if (error || !data) return null;
  const r = data as { title: string; artist: string | null; url: string };
  return { title: r.title, artist: r.artist, url: r.url };
}

// ───────────────────────────── Strava sync log (mock 30) ─────────────────────────────

export type StravaSyncOutcome = 'lock_in' | 'too_short' | 'duplicate' | 'not_counted' | 'error';

export type StravaSyncEvent = {
  externalId: string;
  outcome: StravaSyncOutcome;
  name: string | null;
  sportType: string | null;
  startedAt: string | null;
  movingSeconds: number | null;
  distanceM: number | null;
  checkInId: string | null;
  duplicateOf: 'healthkit' | 'health_connect' | null;
  at: string;
};

type StravaSyncRow = {
  external_id: string;
  outcome: StravaSyncOutcome;
  name: string | null;
  sport_type: string | null;
  started_at: string | null;
  moving_seconds: number | null;
  distance_m: number | null;
  check_in_id: string | null;
  duplicate_of: 'healthkit' | 'health_connect' | null;
  at: string;
};

/** The last 20 activities and what happened to each. Owner-only by RLS (Strava API Agreement). */
export async function fetchStravaSyncLog(): Promise<StravaSyncEvent[]> {
  const { data, error } = await supabase
    .from('strava_sync_events')
    .select('external_id, outcome, name, sport_type, started_at, moving_seconds, distance_m, check_in_id, duplicate_of, at')
    .order('started_at', { ascending: false, nullsFirst: false })
    .limit(20);
  if (error) throw error;
  return ((data ?? []) as StravaSyncRow[]).map((r) => ({
    externalId: r.external_id,
    outcome: r.outcome,
    name: r.name,
    sportType: r.sport_type,
    startedAt: r.started_at,
    movingSeconds: r.moving_seconds,
    distanceM: r.distance_m == null ? null : Number(r.distance_m),
    checkInId: r.check_in_id,
    duplicateOf: r.duplicate_of,
    at: r.at,
  }));
}

/** "Sync now": walks the last 7 days through strava-backfill, which writes the log as it goes. */
export async function syncStravaNow(): Promise<{ processed: number }> {
  const { data, error } = await supabase.functions.invoke('strava-backfill', { body: { lookbackDays: 7 } });
  if (error) throw error;
  return { processed: typeof data?.processed === 'number' ? data.processed : 0 };
}

// ───────────────────────────── Health workouts → lock-ins (mock 32) ─────────────────────────────

export type HealthImportOutcome = 'lock_in' | 'duplicate' | 'too_short' | 'skipped';

export type HealthWorkoutInput = {
  id: string;
  kind: 'cardio' | 'strength';
  startedAt: Date;
  durationSeconds: number;
  distanceM: number | null;
  title: string | null;
};

export async function importHealthWorkouts(
  source: 'healthkit' | 'health_connect',
  workouts: HealthWorkoutInput[]
): Promise<Map<string, { outcome: HealthImportOutcome; checkInId: string | null }>> {
  const out = new Map<string, { outcome: HealthImportOutcome; checkInId: string | null }>();
  if (workouts.length === 0) return out;
  const { data, error } = await supabase.rpc('import_health_workouts', {
    p_source: source,
    p_workouts: workouts.slice(0, 50).map((w) => ({
      id: w.id,
      kind: w.kind,
      started_at: w.startedAt.toISOString(),
      duration_seconds: Math.round(w.durationSeconds),
      distance_m: w.distanceM,
      title: w.title,
    })),
  });
  if (error) throw error;
  for (const r of (data ?? []) as { external_id: string; outcome: HealthImportOutcome; check_in_id: string | null }[]) {
    out.set(r.external_id, { outcome: r.outcome, checkInId: r.check_in_id });
  }
  return out;
}

export type HealthLockIn = { id: string; title: string; startedAt: string; durationSeconds: number };

/** This week's workouts that became lock-ins (own check_ins, own-rows RLS). */
export async function fetchHealthLockIns(userId: string, since: Date): Promise<HealthLockIn[]> {
  const { data, error } = await supabase
    .from('check_ins')
    .select('id, goal_type, goal_detail, created_at, duration_seconds, source')
    // check_ins RLS also lets circle-mates' rows through: pin to the caller's own.
    .eq('user_id', userId)
    .in('source', ['healthkit', 'health_connect'])
    .is('removed_at', null)
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return ((data ?? []) as { id: string; goal_type: string; goal_detail: string | null; created_at: string; duration_seconds: number | null }[]).map(
    (r) => ({
      id: r.id,
      title: r.goal_detail || (r.goal_type === 'gym' ? 'Strength workout' : 'Workout'),
      startedAt: r.created_at,
      durationSeconds: r.duration_seconds ?? 0,
    })
  );
}
