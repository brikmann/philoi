import { Image } from 'expo-image';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  ZoomIn,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Path, RadialGradient, Stop } from 'react-native-svg';

import { FlameLogo } from '@/components/ui/flame-logo';
import { Fonts } from '@/constants/theme';

import { V2 } from './tokens';

// "Finding your people" (agents/17 step 7): a radar sweep with pulsing rings, and the people + clubs
// the suggestion RPCs found popping in around your flame. Reduce motion → a still radar with every
// blip already placed.

export type RadarBlip = {
  key: string;
  label: string;
  kind: 'friend' | 'club';
  avatarUrl?: string | null;
};

const SIZE = 270;
const R = SIZE / 2;

// Fixed polar slots so blips never land on each other or on the centre flame.
const SLOTS: { angle: number; dist: number }[] = [
  { angle: -60, dist: 0.62 },
  { angle: 25, dist: 0.78 },
  { angle: 140, dist: 0.6 },
  { angle: 200, dist: 0.8 },
  { angle: 300, dist: 0.82 },
  { angle: 95, dist: 0.42 },
  { angle: 250, dist: 0.45 },
  { angle: -10, dist: 0.4 },
];

function Ring({ index, progress }: { index: number; progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const t = (progress.value + index / 3) % 1;
    return { opacity: 0.55 * (1 - t), transform: [{ scale: 0.25 + t * 0.75 }] };
  });
  return <Animated.View style={[styles.pulse, style]} />;
}

function initials(label: string) {
  return label
    .replace(/^@/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
}

export function OnboardingRadar({ blips, reduceMotion }: { blips: RadarBlip[]; reduceMotion: boolean }) {
  const sweep = useSharedValue(0);
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) return;
    sweep.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.linear }), -1, false);
    pulse.value = withDelay(200, withRepeat(withTiming(1, { duration: 3000, easing: Easing.out(Easing.quad) }), -1, false));
  }, [reduceMotion, sweep, pulse]);

  const sweepStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${sweep.value * 360}deg` }] }));

  return (
    <View style={styles.wrap} accessibilityLabel="Finding your people" accessibilityRole="image">
      {[0.33, 0.66, 1].map((f) => (
        <View
          key={f}
          style={[styles.ring, { width: SIZE * f, height: SIZE * f, borderRadius: (SIZE * f) / 2, left: R - (R * f), top: R - (R * f) }]}
        />
      ))}

      {!reduceMotion ? [0, 1, 2].map((i) => <Ring key={i} index={i} progress={pulse} />) : null}

      {!reduceMotion ? (
        <Animated.View style={[StyleSheet.absoluteFill, sweepStyle]} pointerEvents="none">
          <Svg width={SIZE} height={SIZE}>
            <Defs>
              <RadialGradient id="onbRadarSweep" cx={R} cy={R} r={R} gradientUnits="userSpaceOnUse">
                <Stop offset="0" stopColor={V2.ember2} stopOpacity="0.5" />
                <Stop offset="1" stopColor={V2.ember} stopOpacity="0.05" />
              </RadialGradient>
            </Defs>
            {/* A 50° wedge from 12 o'clock, clockwise. */}
            <Path
              d={`M${R},${R} L${R},0 A${R},${R} 0 0 1 ${R + R * Math.sin((50 * Math.PI) / 180)},${R - R * Math.cos((50 * Math.PI) / 180)} Z`}
              fill="url(#onbRadarSweep)"
            />
          </Svg>
        </Animated.View>
      ) : null}

      <View style={styles.center}>
        <FlameLogo size={40} />
      </View>

      {blips.slice(0, SLOTS.length).map((b, i) => {
        const slot = SLOTS[i];
        const rad = (slot.angle * Math.PI) / 180;
        const x = R + Math.cos(rad) * R * slot.dist;
        const y = R + Math.sin(rad) * R * slot.dist;
        const club = b.kind === 'club';
        return (
          <Animated.View
            key={b.key}
            entering={reduceMotion ? undefined : ZoomIn.delay(500 + i * 420).springify()}
            style={[styles.blip, { left: x - 44, top: y - 20 }]}>
            {club ? (
              <View style={styles.clubChip}>
                <Text style={styles.clubText} numberOfLines={1}>
                  {b.label}
                </Text>
              </View>
            ) : (
              <>
                {b.avatarUrl ? (
                  <Image source={{ uri: b.avatarUrl }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback]}>
                    <Text style={styles.avatarText}>{initials(b.label) || '?'}</Text>
                  </View>
                )}
                <Text style={styles.blipLabel} numberOfLines={1}>
                  {b.label}
                </Text>
              </>
            )}
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: SIZE, height: SIZE, alignSelf: 'center' },
  ring: { position: 'absolute', borderWidth: 1, borderColor: V2.line },
  pulse: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: SIZE,
    height: SIZE,
    borderRadius: R,
    borderWidth: 1.5,
    borderColor: V2.ember,
  },
  center: {
    position: 'absolute',
    left: R - 32,
    top: R - 32,
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: 'rgba(255,122,47,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  blip: { position: 'absolute', width: 88, alignItems: 'center' },
  avatar: { width: 30, height: 30, borderRadius: 15, borderWidth: 1.5, borderColor: V2.ember2 },
  avatarFallback: { backgroundColor: V2.cardSolid, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: Fonts.bodyBold, fontSize: 11, color: V2.ink },
  blipLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 10, color: V2.ink, marginTop: 3, maxWidth: 88 },
  clubChip: {
    maxWidth: 88,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(185,139,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,0.5)',
    marginTop: 8,
  },
  clubText: { fontFamily: Fonts.bodyBold, fontSize: 10, color: V2.legend },
});
