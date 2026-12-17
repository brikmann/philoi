import { awardGoalDay, fetchMyChallenges, logChallengeProgress } from '@/lib/api/challenges';
import { getDeviceSleepHoursBetween, getDeviceStepsBetween, getPlatformFitnessSource } from '@/lib/fitness-sync';
import { requestRankRecheck } from '@/lib/rank-watch';
import { syncChallengeFromStrava } from '@/lib/strava';
import { supabase } from '@/lib/supabase';
import { syncChallengeFromWhoop } from '@/lib/whoop';
import type { Challenge } from '@/types/database';

/** What a sync did. */
export type ChallengeSyncOutcome = {
  /** Progress units this sync submitted. 0 for every no-op path. */
  synced: number;
  /** True when the route already settled the goal day itself (it logged through logChallengeProgress). */
  settledDay: boolean;
};

const nothing = (synced = 0): ChallengeSyncOutcome => ({ synced, settledDay: false });

const SYNC_NOTE_BY_SOURCE: Record<string, string> = {
  apple_health: 'Auto-synced from Apple Health',
  health_connect: 'Auto-synced from Health Connect',
};

// Sleep gets its OWN note per source, distinct from the steps notes above. The note is how each
// sync reads back what it specifically contributed, so sharing a string between two metrics on the
// same challenge would make both deltas wrong.
const SLEEP_NOTE_BY_SOURCE: Record<string, string> = {
  apple_health: 'Sleep auto-synced from Apple Health',
  health_connect: 'Sleep auto-synced from Health Connect',
};

/**
 * The absolute instant a challenge's CURRENT period opened.
 *
 * `challenges.period_start` is a Postgres `date` — a bare 'YYYY-MM-DD' carrying no zone at all.
 * `new Date('2026-08-23')` parses that as **UTC** midnight, which is exactly right for a WEEKLY
 * goal (week_start() is Sunday 00:00 UTC by deliberate design — see src/lib/time/week.ts and
 * migration 0071) and wrong for a DAILY one, because migration 0084 rolls daily goals over at the
 * OWNER'S LOCAL midnight.
 *
 * That mismatch is the "weekly totals are right, daily totals are wrong" bug. A daily steps goal
 * asked the health store for [UTC midnight, now]:
 *
 *   - West of Greenwich (Toronto, UTC-4) UTC midnight is 8pm the previous LOCAL evening, so
 *     yesterday evening's steps got counted into today.
 *   - East of it (Tokyo, UTC+9) UTC midnight is 9am local, so everything walked before 9am was
 *     never counted at all — and never could be, since the window only ever moves forward.
 *
 * Weekly hid it because the same offset lands in the small hours of Sunday, where there are
 * almost no steps to misplace and a week's total swamps whatever few there are.
 *
 * Both the health-store window and the already-synced log filter below are derived from this one
 * value, so they stay the same window whichever branch is taken.
 */
function periodStartInstant(challenge: Challenge): Date {
  const periodStart = periodOpenedAt(challenge);
  // 🔴 A GOAL COUNTS FROM WHEN IT WAS SET (Noah, 2026-09-21 — same rule as migration 0199 and the
  // Strava/Whoop syncs). The window opens at the LATER of the period start and the goal's creation.
  //
  // The repro: a weekly 10,000-step goal created at 00:31:36.028 was complete at 00:31:36.329, off
  // one log of 19,779 steps — the whole week so far, because this window used to open at Sunday
  // 00:00 regardless of when the goal was made. The celebration fired over a card reading 0/10,000.
  //
  // In the period the goal was created in, it counts from creation; in every later period,
  // period_start is the later of the two and the full period counts exactly as before.
  const created = new Date(challenge.created_at);
  return Number.isNaN(created.getTime()) || created <= periodStart ? periodStart : created;
}

function periodOpenedAt(challenge: Challenge): Date {
  if (challenge.period !== 'day') return new Date(challenge.period_start);
  // Local midnight of that calendar date. Split rather than `new Date(str)` because the
  // date-only form is the one the spec pins to UTC; a y/m/d constructor is the local one.
  const [y, m, d] = challenge.period_start.split('-').map(Number);
  // Anything that isn't a bare date (a full timestamp from an older server, say) already carries
  // its own zone — leave it to Date to interpret rather than guessing at it.
  if (!y || !m || !d) return new Date(challenge.period_start);
  return new Date(y, m - 1, d);
}

// A device-fitness sync never gates participation (§17/18) — it's purely additive on top of the
// existing manual-log flow, which always keeps working regardless of connection state.
//
// Delta-tracked so a repeated sync never double-counts: log_challenge_progress() ADDS its
// amount to challenge.progress (same as a manual log), so re-submitting the device's cumulative
// total for the whole window every time would compound. Instead this reads back what THIS sync
// mechanism has already logged (tagged with its own per-source note) and only submits the
// difference — through the exact same RPC a manual log uses, never a second, parallel progress
// field.
async function syncStepsFromDevice(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  const source = getPlatformFitnessSource();
  if (!source) return nothing();
  const note = SYNC_NOTE_BY_SOURCE[source];

  // Scope already-synced to the CURRENT period, not all-time. `total` below is the device's step
  // count for [period_start, now]; alreadySynced must cover the SAME window or the delta desyncs.
  // Weekly goals have one fixed period so it never mattered, but a daily goal that resets each day
  // accumulates prior-day logs whose all-time sum exceeds today's device total → negative delta →
  // daily progress silently stops counting. Filtering logs to this period keeps the delta like-for-like.
  const periodStart = periodStartInstant(challenge);
  const { data, error } = await supabase
    .from('challenge_logs')
    .select('amount')
    .eq('challenge_id', challenge.id)
    .eq('note', note)
    .gte('created_at', periodStart.toISOString());
  if (error) throw error;
  const alreadySynced = (data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);

  const total = await getDeviceStepsBetween(periodStart, new Date());
  const delta = Math.round(total - alreadySynced);
  if (delta <= 0) return nothing();

  const result = await logChallengeProgress(challenge.id, delta, note);
  return {
    synced: delta,
    settledDay: result.settledDay,
  };
}

// Strava's token refresh + activity fetch + reduction all happen server-side
// (supabase/functions/strava-sync) — this just invokes it, same delta-tracking logic lives there.
//
// Reports only how much it synced — the Edge Function calls the SQL `log_challenge_progress` as
// the user and throws `just_completed` away, so a completion here pays nothing on its own. That is
// settled centrally by `settleGoalDay` below rather than per route (#167).
async function syncRunOrRideFromStrava(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  return nothing(await syncChallengeFromStrava(challenge.id));
}

// Whoop's token refresh + record fetch + reduction all happen server-side
// (supabase/functions/whoop-sync), same delta-tracking logic as Strava's. `needsScope` comes back
// when the connection was made for a different Whoop metric and doesn't cover this one — treated
// as "nothing synced" here rather than an error, since the manual log is still right there and
// Settings → Connected apps can widen the grant (§18: never gate participation).
async function syncWhoopMetric(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  const { synced } = await syncChallengeFromWhoop(challenge.id);
  return nothing(synced);
}

// study_hours and gym_visits credit from the user's OWN lock-ins. Computed entirely server-side so
// the qualification rules (≥20 min, and a gym check-in needs a photo or logged sets) can't be
// argued with by a client — see sync_challenge_from_lock_ins in migration 0068.
async function syncFromLockIns(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  const { data, error } = await supabase.rpc('sync_challenge_from_lock_ins', { p_challenge_id: challenge.id });
  if (error) throw error;
  return nothing(Number(data ?? 0));
}

// Sleep from the phone's own health store. Same delta-tracking shape as steps: the health total is
// cumulative for the window, so only the difference from what this source already logged is sent.
async function syncSleepFromDevice(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  const source = getPlatformFitnessSource();
  if (!source) return nothing();
  const note = SLEEP_NOTE_BY_SOURCE[source];

  const periodStart = periodStartInstant(challenge);
  const { data, error } = await supabase
    .from('challenge_logs')
    .select('amount')
    .eq('challenge_id', challenge.id)
    .eq('note', note)
    .gte('created_at', periodStart.toISOString());
  if (error) throw error;
  const alreadySynced = (data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);

  const total = await getDeviceSleepHoursBetween(periodStart, new Date());
  // Hours are fractional, so round rather than truncate — and 2dp keeps float noise from logging
  // vanishing amounts on every sync.
  const delta = Math.round((total - alreadySynced) * 100) / 100;
  if (delta <= 0) return nothing();

  const result = await logChallengeProgress(challenge.id, delta, note);
  return {
    synced: delta,
    settledDay: result.settledDay,
  };
}

/** Whether this account has a live Whoop connection — decides who owns the sleep metric. */
async function isWhoopConnected(): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('get_my_whoop_connection_status');
    if (error) return false;
    return Boolean(data?.[0]?.connected);
  } catch {
    // A failed status check must not block the sync — fall back to health data, which needs no
    // third party and is the default anyway.
    return false;
  }
}

/** One entry point for every auto-tracked challenge type — routes to whichever source is real for
 * it (steps → the platform pedometer, run/ride → Strava, study/gym → your own lock-ins, sleep →
 * health data unless Whoop is connected, workouts/strain → Whoop) and no-ops for everything else. */
/**
 * 🐛 #167 — settle the goal day for a completion this module did not personally log.
 *
 * `awardGoalDay` fires from `logChallengeProgress` (lib/api/challenges.ts), so only the two routes
 * that go through that wrapper — steps and sleep — ever settled. The other three reach
 * `log_challenge_progress` by a different door:
 *
 *   · study_hours / gym_visits → `sync_challenge_from_lock_ins`, which `perform`s the SQL function
 *     and returns a bare numeric;
 *   · run_distance / ride_distance → the strava-sync Edge Function, which calls the RPC as the user
 *     and returns `{ synced }`;
 *   · workout_minutes / strain / sleep-via-Whoop → whoop-sync, same shape.
 *
 * All three drop `just_completed` on the floor, so a goal finished that way never recorded its
 * goal day (goal_day_awards, which the goal's streak is counted from).
 *
 * Settled here, once, rather than in each route: the routes disagree about what they return and two
 * of them are Edge Functions we would have to change in lockstep, whereas "did this sync finish the
 * goal?" is one question with one answer — re-read the row.
 *
 * 🔒 SAFE TO CALL TWICE. `economy_award_goal_day` is keyed on (goal, local day) server-side (0085),
 * so a manual log and a sync that both complete the same goal on the same day settle once. The
 * re-read costs one
 * small select and only runs on the completion edge — `routeChallengeSync` has already returned
 * early for anything with a `completed_at`, so an established goal never reaches this.
 */
async function settleGoalDay(challenge: Challenge): Promise<void> {
  try {
    const { data, error } = await supabase
      .from('challenges')
      .select('completed_at')
      .eq('id', challenge.id)
      .maybeSingle();
    if (error || !data?.completed_at) return;
    await awardGoalDay(challenge.id);
  } catch {
    // Best-effort, like every other sync in this file (§18 — a sync must never gate participation).
    // Idempotent per local day, so the next focus settles what this attempt missed.
  }
}

export async function syncChallengeFromDevice(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  const outcome = await routeChallengeSync(challenge);
  // Logged progress can finish a challenge, and finishing one pays XP out server-side — which can
  // cross a rank with no lock-in and therefore no done screen (RANKUP_SPEC §6: the moment must fire
  // for EVERY XP source, challenge payouts included). The watcher de-dupes against the rank it last
  // actually showed, so an extra nudge that didn't cross anything costs one query and shows nothing.
  if (outcome.synced > 0) requestRankRecheck();

  // The routes that log through a door this module does not own still owe a goal-day settle (#167).
  // Only asked when this sync actually moved something AND the route did not already settle it.
  if (outcome.synced > 0 && !outcome.settledDay) await settleGoalDay(challenge);
  return outcome;
}

/**
 * Every metric a device or a connected service fills on its own.
 *
 * Lifted out of use-my-challenges.ts so the Challenges tab is no longer the only thing that knows
 * the list — see syncAllDeviceChallenges below for why a second caller needed it.
 */
export const DEVICE_METRIC_TYPES: Challenge['type'][] = [
  'steps',
  'run_distance',
  'ride_distance',
  'workout_minutes',
  'strain',
  'sleep_hours',
];

/**
 * Catch up every open device-metric goal this user has, and report how much moved.
 *
 * §A — WHY THIS IS NOT JUST useMyChallenges' JOB ANY MORE. Until now the only thing that ever
 * noticed a goal being finished by the phone was the Challenges tab coming into focus. A 10k-step
 * goal completed mid-walk only settled when the user happened to open that one tab.
 */
export async function syncAllDeviceChallenges(userId: string): Promise<number> {
  const all = await fetchMyChallenges(userId);
  const open = all.filter((c) => DEVICE_METRIC_TYPES.includes(c.type) && !c.completed_at);
  if (open.length === 0) return 0;
  const outcomes = await Promise.all(open.map((c) => syncChallengeFromDevice(c).catch(() => null)));
  return outcomes.reduce((total, o) => total + (o?.synced ?? 0), 0);
}

async function routeChallengeSync(challenge: Challenge): Promise<ChallengeSyncOutcome> {
  if (challenge.completed_at) return nothing();
  // 0198 — "Log it myself" means it. Every auto route (device, Strava, Whoop, lock-ins) passes
  // through here, so this one check is what stops Health Connect stacking steps on top of a
  // hand-logged goal. `=== false`, not falsy: a row from a server older than 0198 carries no flag
  // and keeps syncing exactly as it always did.
  if (challenge.auto_track === false) return nothing();
  if (challenge.type === 'steps') return syncStepsFromDevice(challenge);
  if (challenge.type === 'run_distance' || challenge.type === 'ride_distance') return syncRunOrRideFromStrava(challenge);
  if (challenge.type === 'study_hours' || challenge.type === 'gym_visits') return syncFromLockIns(challenge);
  if (challenge.type === 'sleep_hours') {
    // Whoop wins only when it's actually the connected source; otherwise the phone's health store.
    return (await isWhoopConnected()) ? syncWhoopMetric(challenge) : syncSleepFromDevice(challenge);
  }
  // Strain is a Whoop-native concept with no health-store equivalent, and workout_minutes stays on
  // Whoop for now. Both no-op harmlessly until a Whoop connection exists (#39).
  if (challenge.type === 'workout_minutes' || challenge.type === 'strain') return syncWhoopMetric(challenge);
  return nothing();
}
