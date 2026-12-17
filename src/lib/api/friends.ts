import type { SupabaseClient } from '@supabase/supabase-js';

import { track } from '@/lib/analytics';
import { supabase } from '@/lib/supabase';
import type { PingResult, RankTierName } from '@/types/database';

const DAY_MS = 24 * 60 * 60 * 1000;

// A "friend" is a real, mutually-accepted connection (migration 0031_real_friend_graph.sql —
// see src/lib/api/friend-requests.ts for the send/accept/decline flow), not campfire
// co-membership. shared_circle_id is one circle you BOTH happen to belong to, if any — used only
// as optional challenge-creation context; two real friends may share no campfire at all.
export type Friend = {
  friend_id: string;
  display_name: string;
  avatar_url: string | null;
  /** Null when the friend's season rank is on Private (0217) — they stay your friend; the rank goes. */
  tier: RankTierName | null;
  division: number | null;
  current_streak: number;
  /** Their last real lock-in — for the "Last locked in Nd ago" status line. Null = never locked in. */
  last_lockin_at: string | null;
  shared_circle_id: string | null;
  shared_circle_name: string | null;
};

export async function fetchMyFriends(): Promise<Friend[]> {
  // get_my_friends doesn't drop blocked pairs (spec 24 N3: the server fix needs a migration), so a
  // friend you blocked stayed in Friends with a Message button that no longer works. Filter here
  // until it lands. A failed block read keeps the list rather than emptying it.
  const [{ data, error }, blocks] = await Promise.all([
    supabase.rpc('get_my_friends'),
    supabase.from('blocked_users').select('blocker_id, blocked_id'),
  ]);
  if (error) throw error;
  const hidden = new Set((blocks.data ?? []).flatMap((b) => [b.blocker_id, b.blocked_id]));
  return (data ?? []).filter((f: Friend) => !hidden.has(f.friend_id));
}

// The row/sheet status line (design-mocks/21): "Locked in now · Gym" while active, else the streak
// or when they last locked in — "5-day streak", "Last locked in 3d ago", "Getting started".
// goalLabel is the live goal when locked in, else null.
//
// No rank, and no "going cold" (copy/declutter pass): a friend's tier is a personal belt, not a
// comparison you're shown by default (that lives in opt-in Standings), and a friend's quiet week is
// not something to guilt either of you about.
export function friendStatusLine(friend: Friend, goalLabel: string | null): string {
  if (goalLabel) return `Locked in now · ${goalLabel}`;
  if (friend.current_streak > 0) return `${friend.current_streak}-day streak`;
  if (friend.last_lockin_at) {
    const days = Math.floor((Date.now() - new Date(friend.last_lockin_at).getTime()) / DAY_MS);
    return days < 1 ? 'Locked in today' : days === 1 ? 'Last locked in yesterday' : `Last locked in ${days}d ago`;
  }
  return 'Getting started';
}

/**
 * One-tap nudge to a friend — now the same shape as the campfire ping (migration 0207).
 *
 * It lands in BOTH places: a bell row and a push. The bell row used to be written with no route,
 * because notify_push infers the route by sniffing the payload and has no 'lock_in_nudge' branch —
 * so the row rendered disabled and the one gesture meant to get you to the goal picker couldn't.
 * 0207 states the route instead of hoping it is inferred.
 *
 * Returns what actually happened, rather than void. "No exception" was never the same as
 * "delivered": only about 4 in 10 profiles have a registered device, and a repeat inside ten
 * minutes is now refused. The sheet shows the difference instead of claiming a send either way —
 * this is the same correction 0172 made to the campfire ping, for the same reason.
 *
 * A build talking to a pre-0207 database gets `undefined` back and falls through to 'sent', which
 * is exactly the (optimistic) behaviour it has today rather than a crash.
 *
 * ONE KIND, NOT TWO. This briefly took a `kind` so the sheet could also send 0207's 'fire' praise
 * ping — but the two sat as separate rows that both read as "send them something", and the second
 * was reported as a duplicate of the first. The nudge is the only send the friend sheet offers
 * now, so `p_kind` is omitted entirely: that is also what keeps this call resolving against a
 * pre-0207 database, where the function takes one parameter and an unknown second fails the
 * request outright rather than falling back. The server still has the 'fire' branch if praise
 * earns a surface of its own later.
 */
export async function nudgeToLockIn(userId: string): Promise<PingResult> {
  const { data, error } = await supabase.rpc('nudge_to_lock_in', { p_user_id: userId });
  if (error) throw error;
  const result = (data as PingResult | null) ?? 'sent';
  // `kind` stays in the payload as a literal: the event's shape predates this change and the
  // dashboards reading it should not have to learn about a field that went missing.
  track('friend_nudged', { friend_id: userId, kind: 'nudge', result });
  return result;
}

/**
 * Unfriend (0337 remove_friend). Either side can; the other isn't told. Live-location shares between
 * you end with it. False when there was no friendship to remove. remove_friend is newer than the
 * generated Database types, hence the untyped handle.
 */
export async function removeFriend(userId: string): Promise<boolean> {
  const { data, error } = await (supabase as unknown as SupabaseClient).rpc('remove_friend', { p_friend: userId });
  if (error) throw error;
  return data === true;
}
