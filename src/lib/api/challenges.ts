import { track } from '@/lib/analytics';
import { canonicalGoalUnit } from '@/lib/goal-types';
import { formatLocalDate } from '@/lib/local-day';
import { supabase } from '@/lib/supabase';
import type {
  Challenge,
  ChallengeCountMode,
  CreatedGoalReceipt,
  DifficultyTier,
  GradeDiscipline,
  GradeReport,
  ScopedRewardPreview,
  ChallengeFeedEvent,
  ChallengePeriod,
  ChallengeType,
  UpdatedGoal,
} from '@/types/database';

export async function fetchMyChallenges(userId: string): Promise<Challenge[]> {
  const { data, error } = await supabase
    .from('challenges')
    .select('*')
    .eq('user_id', userId)
    // §4b — a RETIRED goal is one that was collapsed as a duplicate reading the same source as
    // another (migration 0156). It is frozen server-side: it accrues nothing and can never
    // complete, so it is over in every sense and has no business on the tab. Filtered rather than
    // deleted so the row — and its archived periods, which cascade — survive the collapse.
    .is('retired_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  // 0183's archive, applied HERE rather than as an `.is('hidden_at', null)` on the query above.
  // A filter names the column in the request, so a build that reached a phone before the migration
  // reached prod would get a 400 and an empty Challenges tab; reading a column that isn't there
  // yet just yields undefined, and undefined is not a timestamp, so every goal stays visible. The
  // ordering constraint between a migration and an APK is real (OTA is closed), and this is the
  // side of it that fails soft.
  return (data ?? []).filter((c) => !c.hidden_at);
}

/** A goal is the user's own — no campfire binding (migration 0059). Sharing the work behind it
 * is chosen per lock-in on the done screen, which can post to several circles at once. */
export async function createChallenge(input: {
  userId: string;
  type: ChallengeType;
  label: string | null;
  target: number;
  unit: string;
  period: ChallengePeriod;
  /** Custom goals only (0061) — 'lockin_time' accrues HOURS from lock-ins whose detail matches
   * `label`, which is what makes that name behave like its own lock-in type. Minutes until 0113;
   * the target has always been in hours, so the credit was 60x too generous. */
  countMode?: ChallengeCountMode;
  /**
   * The "Track it" choice (0198). Written explicitly either way, so the server default (true — kept
   * for server-minted goals and older builds) only ever applies to rows this function doesn't write.
   */
  autoTrack?: boolean;
}): Promise<Challenge> {
  const { data, error } = await supabase
    .from('challenges')
    .insert({
      user_id: input.userId,
      type: input.type,
      label: input.label,
      target: input.target,
      // 🔴 §4a — THE UNIT FOLLOWS THE METRIC, not the caller. "Cold plunges · 0 / 1 bath" got onto
      // the tab because `unit` is a free text column and Cindy's create_challenge tool hands the
      // model a freeform string for it. For every built-in metric the answer is fixed by the
      // metric itself, so it is decided here rather than trusted from whoever called. A custom
      // goal keeps its owner's own word — and falls back to the goal's name rather than to
      // nothing, which used to render as a bare "0 / 1".
      //
      // Migration 0157 enforces the same rule in a trigger, so this is the helpful half: a writer
      // that never loads this file still cannot store a steps goal counted in baths.
      unit: canonicalGoalUnit(input.type, input.unit, input.label),
      period: input.period,
      count_mode: input.countMode ?? 'manual',
      auto_track: input.autoTrack ?? true,
    })
    .select('*')
    .single();
  if (error) throw error;
  track('challenge_created', { type: input.type, target: input.target });
  return data;
}

/**
 * The one active goal already reading the source this new one would read, or null.
 *
 * 🔴 §B — THE STACKING EXPLOIT. Noah, on device: "you can set multiple 10,000-step goals for the
 * week which all have the same progress. They'd all give the same reward." Confirmed on prod: two
 * (steps, week, 10000) rows and two (steps, day, 10000) rows for one user. Auto-tracked metrics all
 * read a SHARED number — the health store, Strava, Whoop, or the user's own lock-ins — so N
 * identical goals fill from one walk and each bank their own drip.
 *
 * `goals_one_active_per_type_name` (0143) does not catch it because a personal goal is not a
 * `goals` row: this file writes it straight into `challenges`.
 *
 * THE KEY IS THE SOURCE, NOT THE TARGET. For a built-in metric the type IS the source
 * (getRealFitnessSourceForChallengeType returns one for every type except `custom`), so 8k weekly
 * steps and 12k weekly steps are still the same walk counted twice. For a custom goal the LABEL is
 * the source, because that is what both feeders match on — credit_lockin_time_goals_for (0116) and
 * the gym-set feeder (0149). Different cadences are legitimately different windows, so daily and
 * weekly versions of the same metric are fine and stay fine.
 *
 * 🔒 ADVISORY ONLY. Migration 0148's trigger is the enforcement — it refuses the insert whatever
 * this returns, so a stale read or a second device cannot get past it. This exists so the answer
 * arrives as a sentence in the form instead of as a failed round trip.
 */
export async function findDuplicateActiveGoal(input: {
  userId: string;
  type: ChallengeType;
  period: ChallengePeriod;
  /** The custom goal's name. Ignored for built-in types, which key on the type itself. */
  label: string | null;
}): Promise<Challenge | null> {
  let query = supabase
    .from('challenges')
    .select('*')
    .eq('user_id', input.userId)
    .eq('period', input.period)
    .is('completed_at', null)
    // Retired goals read no source and pay nothing, so they cannot be the other half of a stack —
    // and clashing against one would mean collapsing a duplicate silently forbade the user from
    // ever making that goal again. 0156's trigger applies the same rule server-side.
    .is('retired_at', null);

  if (input.type === 'custom') {
    const name = (input.label ?? '').trim();
    // An unnamed custom goal clashes with nothing — nothing can feed it by label either.
    if (!name) return null;
    query = query.eq('type', 'custom').ilike('label', name);
  } else {
    query = query.eq('type', input.type);
  }

  const { data, error } = await query.limit(1);
  // A failed read must not block creation: the server still refuses a real duplicate, and treating
  // "could not check" as "is a duplicate" would lock someone out of a goal they are allowed to have.
  if (error) return null;
  return data?.[0] ?? null;
}

/** What to put in front of the user when findDuplicateActiveGoal (or 0148) says no. */
export function duplicateGoalMessage(existing: Challenge): string {
  const cadence = existing.period === 'day' ? 'daily' : existing.period === 'once' ? 'one-time' : 'weekly';
  const name = existing.type === 'custom' ? (existing.label?.trim() || 'custom') : personalGoalMetricName(existing.type);
  return `You already have a ${cadence} ${name} goal running. Two goals reading the same source would both fill from one effort — finish or delete that one first.`;
}

/** Plain-English metric names for the message above. Deliberately not the picker's labels: those
 *  are written to be scanned in a list ("Run", "Sleep"), these have to read inside a sentence. */
function personalGoalMetricName(type: ChallengeType): string {
  switch (type) {
    case 'steps':
      return 'steps';
    case 'study_hours':
      return 'study time';
    case 'gym_visits':
      return 'gym visits';
    case 'run_distance':
      return 'running';
    case 'ride_distance':
      return 'riding';
    case 'workout_minutes':
      return 'workout minutes';
    case 'strain':
      return 'strain';
    case 'sleep_hours':
      return 'sleep';
    default:
      return 'custom';
  }
}

/**
 * Store Cindy's scoped tier on a goal, and get back what the server says it is worth.
 *
 * 🔒 THE TIER IS A PROPOSAL. This sends a tier and NOTHING ELSE — no verifiability, no ember
 * figure, no box. `set_goal_scope` (0160) validates the tier is one of six, derives the
 * verifiability from the goal's own metric, and returns the preview it just committed to. That is
 * why there is no `verifiability` parameter here to pass: the one field that decides whether a
 * goal can reach a top box is not the client's to name.
 *
 * Best-effort by design at the call site: a goal that fails to scope is a goal that pays what it
 * would have paid yesterday, which is a smaller reward and never a wrong one.
 */
export async function setGoalScope(goalId: string, tier: DifficultyTier): Promise<ScopedRewardPreview> {
  const { data, error } = await supabase.rpc('set_goal_scope', { p_goal_id: goalId, p_tier: tier });
  if (error) throw error;
  track('goal_scoped', { tier });
  return data as ScopedRewardPreview;
}

export async function logChallengeProgress(
  challengeId: string,
  amount: number,
  note?: string
): Promise<{ challenge: Challenge; justCompleted: boolean; settledDay: boolean }> {
  const { data, error } = await supabase.rpc('log_challenge_progress', {
    p_challenge_id: challengeId,
    p_amount: amount,
    p_note: note ?? null,
  });
  if (error) throw error;
  const row = (data ?? [])[0];
  if (!row) throw new Error('Could not log progress — try again.');
  const { just_completed, ...challenge } = row;
  track('challenge_logged', { challenge_id: challengeId, type: challenge.type, amount });
  if (just_completed) {
    track('challenge_completed', { challenge_id: challengeId, type: challenge.type });
  }
  return { challenge, justCompleted: just_completed, settledDay: just_completed ? await awardGoalDay(challengeId) : false };
}

/**
 * Settle the goal day for a completed personal goal (§B): economy_award_goal_day records the
 * (goal, local day) row in goal_day_awards that the goal's streak is counted from. Returns whether
 * the call went through.
 *
 * The ONLY thing sent is the goal and the device's local calendar date. Difficulty and streak are
 * derived server-side from the goal row and from goal_day_awards — 0085.
 *
 * The local date has to come from the device: the server cannot know the caller's calendar day,
 * which is the whole reason §A3 exists. It is bounded server-side to no-further-than-tomorrow.
 *
 * Never throws into the log path. A goal that completed but failed to settle is a support ticket, not
 * a reason to fail the progress write the user actually asked for — and the call is idempotent per
 * local day, so a later retry settles it.
 *
 * EXPORTED as of #167, because this was the whole bug. `logChallengeProgress` below calls it on
 * `just_completed`, and for a long time that read as "every completion pays". It does not: it is
 * every completion that goes through THIS MODULE. Three of the five auto-sync routes do not —
 * `sync_challenge_from_lock_ins` calls the SQL `log_challenge_progress` directly, and the
 * Strava/Whoop Edge Functions call it as the user from the server — so `just_completed` came back
 * true inside a function nobody had taught to settle. Idempotency is what makes a second caller
 * safe: the row is keyed on (goal, local day) server-side (0085), so calling this from the sync path
 * cannot double-settle a goal the manual path already settled today.
 */
export async function awardGoalDay(challengeId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('economy_award_goal_day', {
      p_goal_id: challengeId,
      p_local_day: formatLocalDate(new Date()),
    });
    if (error) throw error;
    const day = data as { already_awarded?: boolean; streak?: number } | null;
    if (day && !day.already_awarded) {
      track('goal_day_awarded', { challenge_id: challengeId, streak: day.streak ?? null });
    }
    return day != null;
  } catch (e) {
    console.warn('[goals] could not settle goal day:', e);
    return false;
  }
}

/**
 * The caller's live time-counted custom goals — the ones a lock-in can actually feed.
 *
 * Exists for the lock-in goal picker's chips. The credit matches lower(trim(label)) against the
 * session's free-text detail, so the ONLY reliable way to hit it was to retype the goal's name
 * exactly; the chips make the match a tap instead. Deliberately not routed through
 * useMyChallenges, which fires a device-fitness sync per focus — far too much work for a bottom
 * sheet that just needs a handful of names.
 */
export async function fetchLockinTimeGoals(userId: string): Promise<Challenge[]> {
  const { data, error } = await supabase
    .from('challenges')
    .select('*')
    .eq('user_id', userId)
    .eq('count_mode', 'lockin_time')
    .is('completed_at', null)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

/**
 * ⚠️ THE RAW DELETE. Kept because the create-screen error paths and the tests call it, but the
 * goal card must NOT: it will happily destroy a settled goal, and a settled goal's `reward_payload`
 * is the receipt for embers the ledger already moved. `deleteGoal` below is the guarded door.
 */
export async function deleteChallenge(challengeId: string): Promise<void> {
  const { error } = await supabase.from('challenges').delete().eq('id', challengeId);
  if (error) throw error;
}

/**
 * Delete a LIVE goal (0183). Refuses a settled one, with a sentence saying to hide it instead.
 *
 * The permission and the lifecycle rule both live server-side rather than in the menu that calls
 * this, for the same reason set_goal_scope's ownership check does: `security definer` bypasses RLS,
 * so a check the client skips is a check that did not happen.
 */
export async function deleteGoal(goalId: string): Promise<void> {
  const { error } = await supabase.rpc('delete_goal', { p_goal_id: goalId });
  if (error) throw error;
  track('goal_deleted', {});
}

/** Archive a finished goal out of History without destroying its reward receipt (0183). */
export async function hideGoal(goalId: string, hidden = true): Promise<void> {
  const { error } = await supabase.rpc('hide_goal', { p_goal_id: goalId, p_hidden: hidden });
  if (error) throw error;
}

/**
 * Create N goals from ONE ask, atomically, each already priced (0183).
 *
 * 🔒 STILL THE CLIENT PERFORMING, NOT THE SERVER ACTING. This is one RPC under the user's own JWT
 * rather than a service-role executor — the fan-out is server-side so the batch is a single
 * transaction, which is the only thing "server-side" means here. Cindy proposes the list; this
 * sends it; the server validates every tier, DERIVES every verifiability, and prices each row in
 * the same transaction that writes it.
 *
 * WHY NOT N calls to createChallenge + setGoalScope. Three reasons, in order of how much they hurt:
 * a half-written batch (three goals made, then a duplicate raises) is a state nobody can reason
 * about; set_goal_scope is a SECOND round trip that can fail on its own, leaving exactly the
 * rewardless goal §C exists to prevent; and 2N round trips over a phone connection is a visible
 * wait where one call is not.
 */
export async function createScopedGoals(goals: ScopedGoalInput[]): Promise<CreatedGoalReceipt[]> {
  const { data, error } = await supabase.rpc('create_scoped_goals', {
    // Sent as a jsonb array. Nulls are stripped rather than sent as null: the RPC reads every field
    // with `->>` and coalesces, so an absent key and a null key mean the same thing to it, and
    // omitting them keeps the payload readable in a log.
    p_goals: goals.map((g) => ({
      type: g.type ?? 'custom',
      label: g.label,
      target: g.target,
      unit: g.unit ?? '',
      period: g.period ?? 'once',
      count_mode: g.countMode ?? 'manual',
      ...(g.tier ? { difficulty_tier: g.tier } : {}),
      ...(g.gradeTarget != null ? { grade_target: g.gradeTarget } : {}),
      ...(g.courseId ? { course_id: g.courseId } : {}),
      ...(g.dueAt ? { due_at: g.dueAt } : {}),
      // 0210 — the ladder's band, the course's pass line, and the ask for a box slot. The server
      // clamps the tier into the band and holds the two-per-season cap itself.
      ...(g.gradeDiscipline ? { grade_discipline: g.gradeDiscipline } : {}),
      ...(g.passMark != null ? { pass_mark: g.passMark } : {}),
      ...(g.priority ? { priority: true } : {}),
    })),
  });
  if (error) throw error;
  const results = (data as { results: CreatedGoalReceipt[] } | null)?.results ?? [];
  track('goals_bulk_created', {
    asked: goals.length,
    created: results.filter((r) => r.status === 'created').length,
  });
  return results;
}

export type ScopedGoalInput = {
  type?: ChallengeType;
  label: string | null;
  target: number;
  unit?: string;
  period?: ChallengePeriod;
  countMode?: ChallengeCountMode;
  /** Cindy's scoped tier. Omitted only when she genuinely could not judge it — the server floors it
   *  to uncommon rather than writing a goal with no price. */
  tier?: DifficultyTier | null;
  /** Set to make this a grade goal. The server mirrors it onto `target` and forces period 'once'. */
  gradeTarget?: number | null;
  courseId?: string | null;
  dueAt?: string | null;
  /** 0210 — Cindy's stem/arts call on the course. Omitted = untagged, the conservative band. */
  gradeDiscipline?: GradeDiscipline | null;
  /** 0210 — the course's pass line; under it a reported grade is a miss. Server default 50. */
  passMark?: number | null;
  /** 0210 — ask for one of the season's two box slots for this goal's course. */
  priority?: boolean;
};

/**
 * Move a live goal's target or deadline, and get back its RE-SCORED reward (0183).
 *
 * 🔒 THE REWARD IS NOT A PARAMETER. There is no band, no box and no ember figure to pass — the
 * user moves the TARGET and Cindy re-judges the DIFFICULTY, and the server re-derives what that is
 * worth. That absence is the same firewall setGoalScope has, extended to the one function allowed
 * to re-price a goal that was already priced.
 *
 * The lifecycle and ownership rules (settled/claimed/retired refused, owner only, the leap gate)
 * are enforced in the RPC, not here — the sheet that calls this disables what it can, but a
 * disabled button is a courtesy and the server is the rule.
 */
export async function updateGoal(input: {
  goalId: string;
  target?: number | null;
  dueAt?: string | null;
  /** True clears the deadline. Distinct from `dueAt: null`, which means "leave it alone" — one
   *  parameter cannot mean both without making "remove the deadline" unexpressible. */
  clearDue?: boolean;
  tier?: DifficultyTier | null;
}): Promise<UpdatedGoal> {
  const { data, error } = await supabase.rpc('update_goal', {
    p_goal_id: input.goalId,
    p_target: input.target ?? null,
    p_due_at: input.dueAt ?? null,
    p_clear_due: input.clearDue ?? false,
    p_tier: input.tier ?? null,
  });
  if (error) throw error;
  const updated = data as UpdatedGoal;
  track('goal_edited', { changed: updated.changed.join(','), tier: updated.tier });
  return updated;
}

/**
 * Report the mark, and settle the goal on it (0183).
 *
 * SETS progress rather than adding to it — that is the whole reason this exists instead of
 * logChallengeProgress, which increments and stored 170 when a user reported 85 twice.
 *
 * A PASS needs nothing more from the client. A MISS is returned here and shown here, because it is
 * the only place it can honestly be shown.
 *
 * 0209 — A PASS IS A CLAIM. With `voucherIds` the goal waits up to 48h for two friends and then pays
 * its FULL band; without, it settles at honour now (The Furnace cap), exactly as before.
 * `proofPath` rides along to the vouchers and never settles anything by itself (0165). The server
 * ignores both on a miss.
 */
/**
 * The tier a grade goal is WRITTEN at (0210): Cindy's tier clamped into the discipline's band. Asked
 * of grade_effective_tier with the grade at the target — zero shortfall, so zero steps — which is
 * exactly create_scoped_goals' clamp. Falls back to the raw tier on error (a pre-0210 server has no
 * band, and wrote the raw tier).
 */
export async function bandedGradeTier(tier: DifficultyTier, discipline: GradeDiscipline | null): Promise<DifficultyTier> {
  const { data, error } = await supabase.rpc('grade_effective_tier', {
    p_scoped: tier,
    p_target: 100,
    p_grade: 100,
    p_discipline: discipline,
  });
  if (error || typeof data !== 'string') return tier;
  return data as DifficultyTier;
}

export async function reportGoalGrade(
  goalId: string,
  grade: number,
  opts?: { proofPath?: string | null; voucherIds?: string[] | null }
): Promise<GradeReport> {
  const { data, error } = await supabase.rpc('report_goal_grade', {
    p_goal_id: goalId,
    p_grade: grade,
    p_proof_path: opts?.proofPath ?? null,
    p_voucher_ids: opts?.voucherIds?.length ? opts.voucherIds : null,
  });
  if (error) throw error;
  const report = data as GradeReport;
  track('goal_grade_reported', { passed: report.passed, state: report.state ?? 'resolved' });
  return report;
}

export type FeedChallengeEvent = ChallengeFeedEvent & {
  profiles: { display_name: string; avatar_url: string | null; handle: string | null };
};

export async function fetchChallengeFeedEvents(groupId: string): Promise<FeedChallengeEvent[]> {
  const { data, error } = await supabase
    .from('challenge_feed_events')
    .select('*, profiles(display_name, avatar_url, handle)')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as FeedChallengeEvent[];
}

/**
 * Credits a finished lock-in's HOURS to any time-counted custom goal whose name matches the
 * session's detail (0061, repaired in 0113 — it used to credit minutes against a target the
 * create screen states in hours, so every such goal was 60x too easy).
 *
 * Now a retry rather than the primary path: 0113 moved the work onto an AFTER INSERT trigger on
 * check_ins, so the credit — and, since 0116, the goal-day drip that a completion earns — already
 * landed in the same transaction that created the check-in. This call almost always finds the work
 * done and returns 0, which is the point: a backgrounded app can no longer lose either one.
 */
export async function creditLockInTimeGoals(checkInId: string): Promise<number> {
  const { data, error } = await supabase.rpc('credit_lockin_time_goals', { p_check_in_id: checkInId });
  if (error) throw error;
  return data ?? 0;
}
