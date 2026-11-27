import type { PostgrestError } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

// 0311's RPC isn't in the generated Database types until they're regenerated against a migrated
// schema, so this module types its own boundary (same as discover.ts / rooms.ts).
type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: PostgrestError | null; status: number }>;

// ── WEEKLY LOG (PHILOI_v2_DIRECTION §2) ──
//
// The campus-week aggregate behind src/app/weekly-log.tsx, from get_campus_week_log (0311). Counts
// only, never rows, and k-anonymity thresholded server-side: any number fewer than k people
// contributed to comes back null, and a campus with fewer than k active people that week is
// `quiet`. A null here means "too few to show", never zero — the screen must not render it as 0.

export type WeeklyLog = {
  weekRange: string;
  /** True when the campus had too few active people this week to show anything. */
  quiet: boolean;
  moments: number | null;
  photos: number | null;
  gymHours: number | null;
  studyHours: number | null;
  otherHours: number | null;
  topClub: { name: string; hours: number } | null;
  afterglowMoments: number | null;
};

type Row = {
  school: string;
  week_start: string;
  week_end: string;
  quiet: boolean;
  moments: number | null;
  photos: number | null;
  gym_hours: number | null;
  study_hours: number | null;
  other_hours: number | null;
  top_club: { name: string; hours: number } | null;
  afterglow_moments: number | null;
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function formatRange(startIso: string, endIso: string, school: string): string {
  // Dates arrive as plain YYYY-MM-DD; parse as local calendar days, not UTC instants.
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const s = new Date(sy, sm - 1, sd);
  const e = new Date(ey, em - 1, ed);
  const mon = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' });
  const range = s.getMonth() === e.getMonth() ? `${mon(s)} ${sd} – ${ed}` : `${mon(s)} ${sd} – ${mon(e)} ${ed}`;
  return `${range} · ${school}`;
}

/** This week on the caller's campus, or null when they have no campus set / aren't signed in. */
export async function getWeeklyLog(weekOffset = 0): Promise<WeeklyLog | null> {
  const { data, error } = await (supabase.rpc as unknown as UntypedRpc).call(supabase, 'get_campus_week_log', {
    p_week_offset: weekOffset,
  });
  if (error) throw error;
  const row = data as Row | null;
  if (!row) return null;
  return {
    weekRange: formatRange(row.week_start, row.week_end, row.school),
    quiet: Boolean(row.quiet),
    moments: num(row.moments),
    photos: num(row.photos),
    gymHours: num(row.gym_hours),
    studyHours: num(row.study_hours),
    otherHours: num(row.other_hours),
    topClub: row.top_club && typeof row.top_club.name === 'string' ? { name: row.top_club.name, hours: num(row.top_club.hours) ?? 0 } : null,
    afterglowMoments: num(row.afterglow_moments),
  };
}
