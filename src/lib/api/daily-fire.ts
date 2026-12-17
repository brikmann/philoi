import { supabase } from '@/lib/supabase';

// The daily fire itself is retired (0329). What is left is the read for the old "I completed my
// fire today" cards still sitting in campfire chains.

export type FlameCompletionFeedItem = {
  id: string;
  user_id: string;
  display_name: string;
  day: string;
  posted_at: string;
};

type FlameCompletionCircleRow = {
  posted_at: string;
  flame_completion_posts: { id: string; user_id: string; day: string; profiles: { display_name: string } } | null;
};

// The published "I completed my fire today" card in a campfire's chain (§5: "like a
// lock-in") — merged client-side into circle-timeline.tsx's rows, same pattern already used
// there for live lock-in sessions.
export async function fetchFlameCompletionFeed(circleId: string): Promise<FlameCompletionFeedItem[]> {
  const { data, error } = await supabase
    .from('flame_completion_circles')
    .select('posted_at, flame_completion_posts(id, user_id, day, profiles(display_name))')
    .eq('circle_id', circleId)
    .order('posted_at', { ascending: false })
    .limit(20);
  if (error) throw error;

  return ((data ?? []) as unknown as FlameCompletionCircleRow[])
    .filter((row): row is FlameCompletionCircleRow & { flame_completion_posts: NonNullable<FlameCompletionCircleRow['flame_completion_posts']> } =>
      Boolean(row.flame_completion_posts)
    )
    .map((row) => ({
      id: row.flame_completion_posts.id,
      user_id: row.flame_completion_posts.user_id,
      display_name: row.flame_completion_posts.profiles.display_name,
      day: row.flame_completion_posts.day,
      posted_at: row.posted_at,
    }));
}
