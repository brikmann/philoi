import { StyleSheet, View } from 'react-native';

import { V2 } from '@/components/v2/tokens';

// THE online dot (CORE-1 §F, mocks 34/36). One component everywhere a friend's avatar appears:
// friends list, DM header, Room members, story rail, people search. Green #3BD16F, bottom-right,
// with a 2.5px ring in the surface's background colour so it reads on any avatar art.
//
// Place it inside a `position: relative` wrapper around the avatar (any plain View is). It draws
// nothing when `online` is false — an empty ring would only say "offline", which nobody needs told.
//
// NEVER on the Board or anything ranked (§F 27). Online status is friends-only and social; putting
// it next to a rank turns it into "who's grinding right now".

export const ONLINE_GREEN = '#3BD16F';

export function ActivityDot({
  online,
  avatarSize,
  ringColor = V2.bg,
}: {
  online: boolean | undefined;
  /** The avatar's diameter; the dot is 28% of it, never under 9px (mock .odot). */
  avatarSize: number;
  /** The colour behind the avatar — the row/panel, not always the screen. */
  ringColor?: string;
}) {
  if (!online) return null;
  const size = Math.max(9, Math.round(avatarSize * 0.28)) + 5; // + the ring on both sides
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      pointerEvents="none"
      style={[styles.dot, { width: size, height: size, borderRadius: size / 2, borderColor: ringColor }]}
    />
  );
}

const styles = StyleSheet.create({
  dot: { position: 'absolute', right: -1, bottom: -1, backgroundColor: ONLINE_GREEN, borderWidth: 2.5 },
});
