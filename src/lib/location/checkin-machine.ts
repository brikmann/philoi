// The auto check-in state machine (spec 21 §B). PURE: a reducer over location samples with an
// explicit clock, so scripts/check-checkin.mts can drive it with a fake one.
//
//   IN:  inside a venue for >= 15 s (two fixes in a row), each counted one at accuracy <= 50 m → check in
//   OUT: checked in, and either outside it for >= 90 s, or > 150 m past its edge → check out
//
// Near-instant on purpose (Noah, 2026-12-15: "make check-ins with the GPS nearly instant"). The
// dwell is no longer a "did they stay" test, only "two fixes agree", so one stray fix can't check
// anyone in. The cost: cutting through a building can check you in briefly, and 90 s later out.
//
// There is no manual Leave (Noah's call): walking out is the only check-out, and Ghost mode is the
// instant way to disappear. Ghost pauses this machine (the engine stops feeding it).

/** Dwell before an automatic check-in: two fixes ~15 s apart (foreground watch is every 10 s). */
export const CHECKIN_DWELL_MS = 15_000;
/** A sample counts toward a check-in only at this accuracy (68% radius, metres) or better. */
export const CHECKIN_MAX_ACCURACY_M = 50;
/** Outside the checked-in venue for this long → check out. */
export const CHECKOUT_AFTER_MS = 90_000;
/** This far past the checked-in venue's edge → check out at once. */
export const CHECKOUT_PAST_EDGE_M = 150;
/** Exit evidence needs at least this accuracy: a 400 m cell-tower fix must not check anyone out. */
export const CHECKOUT_MAX_ACCURACY_M = 100;

export type CheckInState = {
  /** The venue we checked the user in to (or adopted from the server), or null. */
  checkedIn: string | null;
  /** A venue we're dwelling in, and since when. */
  candidate: { id: string; since: number } | null;
  /** When we first saw the user outside `checkedIn`. */
  outsideSince: number | null;
};

export type Sample = {
  /** ms epoch */
  t: number;
  /** metres; null = unknown (never good enough to check in) */
  accuracy: number | null;
  /** The venue containing the fix, or null. */
  insideId: string | null;
  /** Signed distance past the CHECKED-IN venue's edge (<= 0 inside). null when not checked in. */
  pastCheckedInEdgeM: number | null;
};

export type CheckInAction = { type: 'check_in'; placeId: string } | { type: 'check_out'; placeId: string } | null;

export const INITIAL_CHECKIN_STATE: CheckInState = { checkedIn: null, candidate: null, outsideSince: null };

export function step(state: CheckInState, s: Sample): { state: CheckInState; action: CheckInAction } {
  const precise = s.accuracy != null && s.accuracy <= CHECKIN_MAX_ACCURACY_M;
  const usable = s.accuracy != null && s.accuracy <= CHECKOUT_MAX_ACCURACY_M;
  let { checkedIn, candidate, outsideSince } = state;

  // ── exit ──
  if (checkedIn && usable) {
    const stillIn = s.insideId === checkedIn || (s.pastCheckedInEdgeM != null && s.pastCheckedInEdgeM <= 0);
    if (stillIn) {
      outsideSince = null;
    } else {
      outsideSince = outsideSince ?? s.t;
      const farOut = s.pastCheckedInEdgeM != null && s.pastCheckedInEdgeM > CHECKOUT_PAST_EDGE_M;
      if (farOut || s.t - outsideSince >= CHECKOUT_AFTER_MS) {
        const left = checkedIn;
        // A precise fix already inside another venue keeps dwelling there (its clock is untouched).
        const keep = candidate && precise && s.insideId === candidate.id ? candidate : null;
        // ...and if that dwell is already complete, go straight there: set_presence overwrites the
        // place, so checking in at the new venue IS leaving the old one (no empty gap between).
        if (keep && s.t - keep.since >= CHECKIN_DWELL_MS) {
          return {
            state: { checkedIn: keep.id, candidate: null, outsideSince: null },
            action: { type: 'check_in', placeId: keep.id },
          };
        }
        return { state: { checkedIn: null, candidate: keep, outsideSince: null }, action: { type: 'check_out', placeId: left } };
      }
    }
  }

  // ── dwell ──
  if (precise) {
    if (!s.insideId || s.insideId === checkedIn) {
      candidate = null;
    } else {
      if (!candidate || candidate.id !== s.insideId) candidate = { id: s.insideId, since: s.t };
      if (s.t - candidate.since >= CHECKIN_DWELL_MS) {
        // Moving straight from one venue to another: set_presence simply overwrites the place.
        return {
          state: { checkedIn: candidate.id, candidate: null, outsideSince: null },
          action: { type: 'check_in', placeId: candidate.id },
        };
      }
    }
  }
  // An imprecise sample neither starts nor breaks a dwell: it just doesn't advance it to a check-in
  // (the clock still runs, and the next precise sample inside completes it).

  return { state: { checkedIn, candidate, outsideSince }, action: null };
}

/** The app went to the background: we stop observing, so no dwell or exit clock may span the gap. */
export function pause(state: CheckInState): CheckInState {
  return { checkedIn: state.checkedIn, candidate: null, outsideSince: null };
}

/** Adopt the server's view of where the user is checked in (resume, manual check-in elsewhere). */
export function adopt(state: CheckInState, placeId: string | null): CheckInState {
  if (placeId === state.checkedIn) return state;
  return { checkedIn: placeId, candidate: null, outsideSince: null };
}
