import * as Haptics from 'expo-haptics';
import LottieView, { type AnimationObject } from 'lottie-react-native';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';

import { getRewardPreferencesSync } from '@/lib/reward-settings';

// The one burst the app still plays: 'settle' — a challenge cleared. Animation + haptic only; the
// app plays no reward sounds.
type BurstCue = 'settle';

const LOTTIE_SOURCES: Record<BurstCue, AnimationObject> = {
  settle: require('../../assets/lottie/bloom.json'),
};

// expo-haptics degrades gracefully on its own when its native module is missing (throws a
// plain UnavailabilityError only when called, never at import) — the .catch() here just
// prevents that rejection from surfacing as an unhandled-rejection warning on an unawaited call.
const HAPTIC_BY_CUE: Record<BurstCue, () => void> = {
  settle: () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}),
};

export type RewardBurstHandle = { fire: () => void };

// Animation + haptic fired together, peaking on the same frame — neither waits on an async
// preference read (see reward-settings.ts). Mount this once per screen and call `ref.fire()` at
// the moment of success; it doesn't render eagerly.
export const RewardBurst = forwardRef<RewardBurstHandle, { cue: BurstCue }>(function RewardBurst({ cue }, ref) {
  const lottieRef = useRef<LottieView>(null);
  const reduceMotionRef = useRef(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      reduceMotionRef.current = enabled;
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      reduceMotionRef.current = enabled;
    });
    return () => subscription.remove();
  }, []);

  useImperativeHandle(ref, () => ({
    fire: () => {
      if (getRewardPreferencesSync().haptics) HAPTIC_BY_CUE[cue]();
      if (!reduceMotionRef.current) lottieRef.current?.play();
    },
  }));

  return (
    <View style={styles.lottie} pointerEvents="none">
      <LottieView ref={lottieRef} source={LOTTIE_SOURCES[cue]} loop={false} autoPlay={false} style={styles.fill} />
    </View>
  );
});

const styles = StyleSheet.create({
  lottie: {
    position: 'absolute',
    alignSelf: 'center',
    top: '30%',
    width: 220,
    height: 220,
    // 🐛 "The burst doesn't play." It played — behind the screen.
    //
    // Every call site mounts this ABOVE its content in the tree (challenges.tsx says so outright:
    // hoisted above the empty/populated branch so the layout swap can't unmount it mid-animation),
    // and React Native paints siblings in document order with no implicit stacking. So a 220pt
    // Lottie positioned at 30% sat underneath the FlatList, the reward screen and every opaque card
    // that came after it — visible only in whatever gap happened to be behind. On Android the
    // opaque `elevation` on Card/Screen surfaces buried it completely, which is exactly the
    // "renders broken / blank" half of the report.
    //
    // 50, not 100: the rank-up watcher's full-screen overlay is 100 and has to stay on top of this.
    zIndex: 50,
    // Android composites by elevation FIRST and only falls back to zIndex to break ties, so the
    // web-shaped fix alone changes nothing there. Kept equal to zIndex so the two orderings agree.
    elevation: 50,
  },
  fill: {
    width: '100%',
    height: '100%',
  },
});
