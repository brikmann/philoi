import type { ViewabilityConfig, ViewToken } from 'react-native';

// SHARED CONTRACT for spec 26 §I / 27 §3. Owner: Agent 4 (Feed + Map), who replaces this no-op with
// the real tracker (60% visible, ≥1 s, foreground only, never your own posts, batched to
// log_post_views every 15 s and on background). Agent 2 imports it in the posts viewer. Keep the
// signature.

export type DwellTarget = { postId: string; authorId: string };

export function usePostDwell<T>(getTarget: (item: T) => DwellTarget | null): {
  viewabilityConfig: ViewabilityConfig;
  onViewableItemsChanged: (info: { viewableItems: ViewToken<T>[]; changed: ViewToken<T>[] }) => void;
} {
  void getTarget;
  return {
    viewabilityConfig: { itemVisiblePercentThreshold: 60, minimumViewTime: 1000 },
    onViewableItemsChanged: () => {},
  };
}
