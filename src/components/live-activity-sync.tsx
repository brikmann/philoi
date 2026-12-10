import { useEffect } from 'react';

import { useActiveSession } from '@/lib/active-session-context';
import { useEquipped } from '@/lib/economy/loadout';
import { GOAL_TYPE_META } from '@/lib/goal-types';
import { endLiveActivity, startLiveActivity, updateLiveActivity } from '@/lib/live-activity';
import { clockAnchorMs } from '@/lib/lock-in-clock';

// Renders nothing. Drives the out-of-app live surfaces (#87) — the iOS Live Activity and the
// Android ongoing notification — off the one active-session store.
//
// Mounted in _layout rather than on the lock-in screen, for the same reason LoadoutSync is: the
// session outlives that screen. You can minimize the lock-in, wander to the valley, and background
// the app entirely, and the Lock Screen card has to keep counting through all of it. Anchoring this
// to a screen would tear the card down the moment you navigated away.

export function LiveActivitySync() {
  const { session, loading } = useActiveSession();
  // No rank on the out-of-app surfaces (rank is not shown anywhere, QA3 #4). An empty rankLabel
  // makes both natives drop the rank line and bar (Android rankLine/setProgress, iOS hasRank).
  // The flare is a lock-in cosmetic now (punchlist 15.2), so the session's out-of-app surfaces are
  // the only place the flex is visible to anyone but the owner. null for the empty slot, which is
  // most users, and which leaves both surfaces on their default styling.
  const flareHex = useEquipped('flare')?.flare?.colour ?? null;

  const sessionId = session?.id ?? null;
  // Prefer the user's own detail over the generic goal label — "Push day" is a better thing to read
  // on a lock screen than "Gym". Falls back to the label, then to nothing at all.
  const sessionName = session ? session.goalDetail?.trim() || GOAL_TYPE_META[session.goalType]?.label || '' : '';
  const startedAtMs = session ? session.startedAt.getTime() : 0;
  // Pause (0218). The anchor moves on each resume; pausedAtMs freezes the clock where it stands.
  // Both go through update(), never a restart — restarting would rebuild the card on every tap.
  const clockStartMs = session ? clockAnchorMs(session) : 0;
  const pausedAtMs = session?.pausedAt ? session.pausedAt.getTime() : null;

  // START / END. Keyed on the session's IDENTITY, not the session object — the context replaces that
  // object on every touchConfirmedAt() tick, and restarting the activity each time would reset the
  // Lock Screen card (and its timer) every few minutes.
  useEffect(() => {
    // The initial fetch hasn't resolved yet, so `null` here means "don't know", not "nothing
    // running". Acting on it would end and immediately re-create the card on every cold start.
    if (loading) return;

    if (!sessionId) {
      // Deliberately unconditional, and deliberately NOT in a cleanup function. This is the cold-
      // start reconciliation: an activity that outlived its session is the worst failure this
      // feature has — a lock screen insisting you're locked in, with a timer climbing through hours
      // you never did. So every resolution to "no session" sweeps the surface, whether that's a
      // Stop, a sign-out, or a launch that found nothing running.
      endLiveActivity();
      return;
    }

    // The card goes up immediately with the wordmark and clock; it never carries a rank line.
    startLiveActivity({
      sessionName,
      startedAtMs,
      // A cold start into a PAUSED session puts the card up paused, on the right frozen time.
      clockStartMs,
      pausedAtMs,
      tier: 'bronze',
      rankRatio: 0,
      rankLabel: '',
      projection: null,
      flareHex,
    });

    // NO cleanup teardown on purpose. Cleanup runs on every dep change, not just unmount, so
    // ending the activity there would kill the card whenever `sessionName` resolved a moment late —
    // the same class of bug as the `mounted` flag that froze the gym lock-in. Teardown is the
    // `!sessionId` branch above, which is reached when the session actually ends.
    //
    // `flareHex` is deliberately NOT a dep: the loadout store hydrates a beat after launch, and
    // re-running this on it would restart the activity and reset the Lock Screen clock. The update
    // effect below repaints the tint instead, which is what update() is for. Same for
    // clockStartMs / pausedAtMs — a pause is an update, not a new card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, sessionId, sessionName, startedAtMs]);

  // UPDATE: the flare tint and pause. The rank fields stay empty, so no rank line is ever drawn.
  useEffect(() => {
    if (!sessionId) return;
    updateLiveActivity({
      sessionName,
      startedAtMs,
      clockStartMs,
      pausedAtMs,
      tier: 'bronze',
      rankRatio: 0,
      rankLabel: '',
      projection: null,
      flareHex,
    });
  }, [sessionId, sessionName, startedAtMs, clockStartMs, pausedAtMs, flareHex]);

  return null;
}
