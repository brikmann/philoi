import { LinearGradient } from '@/components/ui/linear-gradient';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

// THE AFTERGLOW NIGHTSCAPE (B1_DECISIONS §7). Laid over every ScreenBackground while Afterglow mode
// is on: a deep indigo gradient (#05030C → #120A2A) and a sparse starfield, so the app reads as one
// night sky. Decorative only (pointerEvents none).
//
// Low density on purpose: at most 40 stars per screen. The twinkle is three slow phase groups (one
// animated opacity each), not a value per star, so a screen costs three UI-thread loops at most.
// Reduce Motion holds every star still.
//
// Stars are deterministic (a small LCG seeded once) so they don't jump between screens or renders.

const STAR_COUNT = 40;
const GROUPS = 3;

function makeStars(n: number) {
  let s = 1337;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  return Array.from({ length: n }, (_, i) => ({
    x: rnd(),
    // Denser near the top, the way a night sky reads above a horizon of content.
    y: Math.pow(rnd(), 1.5),
    size: rnd() < 0.25 ? 2 : 1.4,
    o: 0.35 + rnd() * 0.55,
    tint: rnd() < 0.3 ? '#E6D4FF' : '#FFFFFF',
    group: i % GROUPS,
  }));
}

const STARS = makeStars(STAR_COUNT);

export function NightSky({ width, height }: { width: number; height: number }) {
  if (width <= 0 || height <= 0) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={['#05030C', '#120A2A']} style={StyleSheet.absoluteFill} />
      {Array.from({ length: GROUPS }, (_, g) => (
        <StarGroup key={g} group={g} width={width} height={height} />
      ))}
    </View>
  );
}

function StarGroup({ group, width, height }: { group: number; width: number; height: number }) {
  const reduceMotion = useReducedMotion();
  const twinkle = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) {
      twinkle.value = 1;
      return;
    }
    // 4–6s per breath, offset per group, dipping only to 45%: a gentle shimmer, never a blink.
    twinkle.value = withDelay(
      group * 1300,
      withRepeat(withTiming(0.45, { duration: 4200 + group * 900, easing: Easing.inOut(Easing.sin) }), -1, true)
    );
    return () => cancelAnimation(twinkle);
  }, [group, reduceMotion, twinkle]);

  const style = useAnimatedStyle(() => ({ opacity: twinkle.value }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      {STARS.filter((st) => st.group === group).map((st, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: st.x * width,
            top: st.y * height,
            width: st.size,
            height: st.size,
            borderRadius: st.size,
            backgroundColor: st.tint,
            opacity: st.o,
          }}
        />
      ))}
    </Animated.View>
  );
}
