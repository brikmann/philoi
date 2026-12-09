import type { PostgrestError } from '@supabase/supabase-js';

import { dayKey } from '@/lib/patterns';
import { supabase } from '@/lib/supabase';

// Friends' patterns (PHILOI_PLUS_SPEC §3f, mocks F1–F3; 0316 §2c).
//
// Sharing is free, seeing needs Plus, and paying never gets past someone's setting:
//   friendSharesPatterns  true = they share (you'll see rows with Plus, a locked preview without).
//                         false = private, not a friend, blocked, or 0316 not applied: no paywall.
//   fetchFriendPatterns   rows only when they share AND you're Plus; up to yesterday in their zone;
//                         no Strava, no places, no Health detail, no calendar. Nothing logs the view.

type UntypedRpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;
const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as unknown as UntypedRpc).call(supabase, fn, args);

export type PatternsShare = 'off' | 'friends';

export type FriendDay = {
  day: string;
  minutes: number;
  study: number;
  training: number;
  other: number;
};

export type FriendPatterns = {
  days: FriendDay[];
  /** 0–5 into BANDS; null below 5 sessions. */
  peakBand: number | null;
  /** 0 = Monday … 6 = Sunday. */
  peakWeekday: number | null;
};

export async function friendSharesPatterns(friendId: string): Promise<boolean> {
  const { data, error } = await rpc('friend_shares_patterns', { p_friend: friendId });
  // Before 0316 the function doesn't exist: read as "private", the state with no paywall.
  if (error) return false;
  return data === true;
}

type Row = {
  day: string;
  minutes: number;
  study_minutes: number;
  training_minutes: number;
  other_minutes: number;
  peak_band: number | null;
  peak_weekday: number | null;
};

export async function fetchFriendPatterns(friendId: string, from: Date, to: Date): Promise<FriendPatterns> {
  const { data, error } = await rpc('friend_patterns', { p_friend: friendId, p_from: dayKey(from), p_to: dayKey(to) });
  if (error) throw error;
  const rows = (data as Row[] | null) ?? [];
  return {
    days: rows.map((r) => ({
      day: String(r.day).slice(0, 10),
      minutes: r.minutes,
      study: r.study_minutes,
      training: r.training_minutes,
      other: r.other_minutes,
    })),
    peakBand: rows[0]?.peak_band ?? null,
    peakWeekday: rows[0]?.peak_weekday ?? null,
  };
}

export async function fetchMyPatternsShare(userId: string): Promise<PatternsShare> {
  // Untyped until database.ts learns 0316's column; 'off' before it exists.
  const { data } = await (supabase.from('profiles') as unknown as {
    select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => PromiseLike<{ data: { patterns_share?: string } | null }> } };
  })
    .select('patterns_share')
    .eq('id', userId)
    .maybeSingle();
  return data?.patterns_share === 'friends' ? 'friends' : 'off';
}

export async function setMyPatternsShare(share: PatternsShare): Promise<PatternsShare> {
  const { data, error } = await rpc('set_patterns_share', { p_share: share });
  if (error) throw error;
  return data === 'friends' ? 'friends' : 'off';
}
