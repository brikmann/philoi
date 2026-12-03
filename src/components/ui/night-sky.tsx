import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

// THE AFTERGLOW NIGHT LAYER (FEED_AND_NAV §5): a starfield and a low purple/pink glow, laid over the
// screen background while Afterglow mode is on. Decorative only — pointerEvents none, no motion
// (it sits behind every screen, so a twinkle would be a battery cost on every frame).
//
// Stars are deterministic (a small LCG seeded once) so they don't jump between screens or renders.

function makeStars(n: number) {
  let s = 1337;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  return Array.from({ length: n }, () => ({
    x: rnd(),
    // Denser near the top, the way a night sky reads above a horizon of content.
    y: Math.pow(rnd(), 1.6),
    r: 0.5 + rnd() * 1.1,
    o: 0.25 + rnd() * 0.6,
  }));
}

const STARS = makeStars(70);

export function NightSky({ width, height }: { width: number; height: number }) {
  const uid = useId();
  const top = `nightTop-${uid}`;
  const low = `nightLow-${uid}`;
  if (width <= 0 || height <= 0) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id={top} cx="50%" cy="0%" rx="90%" ry="55%">
            <Stop offset="0" stopColor="#3a1f6e" stopOpacity="0.85" />
            <Stop offset="1" stopColor="#0b0718" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id={low} cx="50%" cy="100%" rx="80%" ry="35%">
            <Stop offset="0" stopColor="#ff8fc4" stopOpacity="0.16" />
            <Stop offset="1" stopColor="#ff8fc4" stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width={width} height={height} fill="#0b0718" opacity={0.55} />
        <Rect x="0" y="0" width={width} height={height} fill={`url(#${top})`} />
        <Rect x="0" y="0" width={width} height={height} fill={`url(#${low})`} />
        {STARS.map((st, i) => (
          <Circle key={i} cx={st.x * width} cy={st.y * height} r={st.r} fill="#f4f0ff" opacity={st.o} />
        ))}
      </Svg>
    </View>
  );
}
