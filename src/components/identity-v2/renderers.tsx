// THE THREE COSMETIC RENDERERS (PHILOI_v2_DIRECTION §9 "Cosmetics (how they render)").
//
//   <FlameBadge ramp>        — flame colour = a ramp swap on the brand flame glyph.
//   <FlareAura behavior …>   — flare = an aura behaviour around the avatar, tinted to the flame.
//   <CardThemeBackdrop theme>— card theme = the profile-card background gradient.
//
// All three take exactly what useEquippedCosmetics() returns, so Profile, the Locker's live card
// and Session Done draw the same person the same way. <IdentityAvatar> stacks the first two on a
// photo/initial disc — the one avatar every v2 identity surface uses.
//
// HARD CONSTRAINT carried over from flame-ramp.ts: a cosmetic changes colour and decoration only —
// never the size or intensity of anything that carries real activity.

import { useEffect, useId, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { FLAME_MIRROR_TRANSFORM, FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { Fonts } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import type { FlameRamp } from '@/lib/economy/flame-ramp';

import type { Loadout } from '@/lib/economy/loadout';

import { resolveCosmetics, useEquippedCosmetics, type CardTheme, type EquippedCosmetics, type FlareBehavior } from './equipped';
import { V2 } from './tokens';

// ───────────────────────────── flame colour ─────────────────────────────

/** The brand flame in the equipped ramp, on a dark disc — the badge pinned to an avatar. */
export function FlameBadge({ ramp, size = 24, disc = true }: { ramp: FlameRamp; size?: number; disc?: boolean }) {
  const uid = useId();
  const grad = `v2flame-${uid}`;
  const inner = disc ? size * 0.68 : size;
  const glyph = (
    <Svg width={inner} height={inner} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
      <Defs>
        <LinearGradient id={grad} x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={ramp.outer} />
          <Stop offset="0.55" stopColor={ramp.mid} />
          <Stop offset="1" stopColor={ramp.core} />
        </LinearGradient>
      </Defs>
      <Path d={FLAME_PATH} fill={`url(#${grad})`} transform={FLAME_MIRROR_TRANSFORM} />
    </Svg>
  );
  if (!disc) return glyph;
  return (
    <View
      style={[
        styles.badgeDisc,
        { width: size, height: size, borderRadius: size / 2, borderColor: ramp.outer },
      ]}>
      {glyph}
    </View>
  );
}

// ───────────────────────────── flare aura ─────────────────────────────

/**
 * The aura ring around an avatar. `size` is the avatar's diameter; the aura extends `reach` past it
 * on every side and is absolutely centred, so the caller lays out only the avatar box.
 *
 *   glow    — a soft steady halo
 *   pulse   — the halo breathes
 *   aurora  — a slowly spinning two-tone sweep (the "spinning flare aura" of the Profile hero)
 *   sparkle — a spinning ring of sparks
 *
 * Reduce Motion freezes every behaviour on its first frame; the aura still shows, it just stops.
 *
 * INTENSITY BY SURFACE (launch FIX-J): 'full' animates — the user's OWN surfaces (own avatar,
 * lock-in, profile, Locker). 'reduced' is a static tinted ring + faint glow with no animation, for
 * REPEATED surfaces (board rows, feed posts) so a scrolling list never reads like a casino floor.
 */
export type FlareIntensity = 'full' | 'reduced';

export function FlareAura({
  behavior,
  color,
  size,
  reach = Math.round(size * 0.22),
  intensity = 'full',
}: {
  behavior: FlareBehavior;
  color: string;
  size: number;
  reach?: number;
  intensity?: FlareIntensity;
}) {
  if (intensity === 'reduced') {
    return behavior === 'none' ? null : <ReducedFlare color={color} size={size} reach={Math.max(2, Math.round(reach * 0.6))} />;
  }
  return <AnimatedFlare behavior={behavior} color={color} size={size} reach={reach} />;
}

/** Static: one tinted ring hugging the avatar and a faint halo. Same for every behaviour on purpose —
 *  a row only needs to say "this person wears a flare", not perform it. */
function ReducedFlare({ color, size, reach }: { color: string; size: number; reach: number }) {
  const uid = useId();
  const box = size + reach * 2;
  const c = box / 2;
  const r = size / 2;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: box, height: box, left: -reach, top: -reach }}>
      <Svg width={box} height={box}>
        <Defs>
          <RadialGradient id={`rglow-${uid}`} cx="50%" cy="50%" r="50%">
            <Stop offset={String(r / c)} stopColor={color} stopOpacity="0.32" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx={c} cy={c} r={c} fill={`url(#rglow-${uid})`} />
        <Circle cx={c} cy={c} r={r + 1} stroke={color} strokeOpacity={0.85} strokeWidth={1.5} fill="none" />
      </Svg>
    </View>
  );
}

function AnimatedFlare({
  behavior,
  color,
  size,
  reach,
}: {
  behavior: FlareBehavior;
  color: string;
  size: number;
  reach: number;
}) {
  const uid = useId();
  const reduceMotion = useReduceMotion();
  const spin = useSharedValue(0);
  const breathe = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion || behavior === 'none' || behavior === 'glow') {
      cancelAnimation(spin);
      cancelAnimation(breathe);
      spin.value = 0;
      breathe.value = 1;
      return;
    }
    if (behavior === 'pulse') {
      breathe.value = withRepeat(
        withSequence(
          withTiming(0.55, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
          withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) })
        ),
        -1
      );
    } else {
      spin.value = withRepeat(
        withTiming(360, { duration: behavior === 'aurora' ? 9000 : 6000, easing: Easing.linear }),
        -1,
        false
      );
    }
    return () => {
      cancelAnimation(spin);
      cancelAnimation(breathe);
    };
  }, [behavior, reduceMotion, spin, breathe]);

  const animated = useAnimatedStyle(() => ({
    opacity: breathe.value,
    transform: [{ rotate: `${spin.value}deg` }],
  }));

  if (behavior === 'none') return null;

  const box = size + reach * 2;
  const c = box / 2;
  const r = size / 2;

  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', width: box, height: box, left: -reach, top: -reach }, animated]}>
      <Svg width={box} height={box}>
        <Defs>
          <RadialGradient id={`glow-${uid}`} cx="50%" cy="50%" r="50%">
            <Stop offset={String(r / c - 0.02)} stopColor={color} stopOpacity="0.9" />
            <Stop offset="1" stopColor={color} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id={`sweep-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity="1" />
            <Stop offset="0.5" stopColor={V2.legend} stopOpacity="0.15" />
            <Stop offset="1" stopColor={V2.gold} stopOpacity="0.9" />
          </LinearGradient>
        </Defs>
        {behavior === 'glow' || behavior === 'pulse' ? <Circle cx={c} cy={c} r={c} fill={`url(#glow-${uid})`} /> : null}
        {behavior === 'aurora' ? (
          <>
            <Circle cx={c} cy={c} r={c} fill={`url(#glow-${uid})`} opacity={0.55} />
            <Circle cx={c} cy={c} r={r + reach * 0.45} stroke={`url(#sweep-${uid})`} strokeWidth={reach * 0.5} fill="none" />
          </>
        ) : null}
        {behavior === 'sparkle'
          ? SPARKS.map(([angle, scale], i) => {
              const rad = (angle * Math.PI) / 180;
              const d = r + reach * 0.55;
              return (
                <Circle
                  key={i}
                  cx={c + Math.cos(rad) * d}
                  cy={c + Math.sin(rad) * d}
                  r={Math.max(1.2, reach * 0.16 * scale)}
                  fill={i % 3 === 0 ? V2.gold : color}
                  opacity={0.55 + 0.45 * scale}
                />
              );
            })
          : null}
      </Svg>
    </Animated.View>
  );
}

// Twelve sparks round the ring, uneven sizes so it reads as glitter rather than a dotted line.
const SPARKS: [number, number][] = [
  [0, 1], [32, 0.5], [58, 0.8], [95, 0.45], [122, 1], [150, 0.6],
  [184, 0.85], [212, 0.4], [240, 1], [275, 0.55], [300, 0.9], [330, 0.5],
];

// ───────────────────────────── card theme ─────────────────────────────

/** Fills its parent (absolutely) with the card theme's gradient and a soft top sheen. */
export function CardThemeBackdrop({ theme, radius = 18 }: { theme: CardTheme; radius?: number }) {
  const uid = useId();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={`card-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={theme.from} />
            <Stop offset="1" stopColor={theme.to} />
          </LinearGradient>
          <LinearGradient id={`shade-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#ffffff" stopOpacity="0.06" />
            <Stop offset="0.6" stopColor={V2.bg} stopOpacity="0.15" />
            <Stop offset="1" stopColor={V2.bg} stopOpacity="0.55" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#card-${uid})`} />
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#shade-${uid})`} />
      </Svg>
    </View>
  );
}

/** The card theme for a LOADOUT (yours by default, or a poster's public loadout) — the one call a
 *  feed post or share card makes to sit on its author's card. */
export function EquippedCardBackdrop({ loadout, radius = 18 }: { loadout?: Loadout; radius?: number }) {
  const { cardTheme } = useEquippedCosmetics(loadout);
  return <CardThemeBackdrop theme={cardTheme} radius={radius} />;
}

/**
 * Wear someone's cosmetics around an EXISTING avatar on a repeated surface (board rows, feed posts):
 * the REDUCED flare (static ring + faint glow) behind it and a small flame pin in their flame colour.
 * Resolves ONLY from the loadout it's handed — an author whose loadout hasn't loaded yet wears
 * nothing, never the viewer's own cosmetics. The child keeps its own size, shape and tap target.
 */
export function WornRing({
  loadout,
  size,
  badge = true,
  children,
}: {
  loadout: Loadout | undefined;
  size: number;
  badge?: boolean;
  children: ReactNode;
}) {
  if (!loadout) return <>{children}</>;
  const c = resolveCosmetics(loadout);
  const pin = Math.max(14, Math.round(size * 0.38));
  return (
    <View style={{ width: size, height: size }}>
      <FlareAura behavior={c.flareBehavior} color={c.flareColor} size={size} intensity="reduced" />
      {children}
      {badge && loadout.flame ? (
        <View pointerEvents="none" style={[styles.badgePin, { right: -pin * 0.18, bottom: -pin * 0.18 }]}>
          <FlameBadge ramp={c.flameColor} size={pin} />
        </View>
      ) : null}
    </View>
  );
}

// ───────────────────────────── the stacked avatar ─────────────────────────────

/** Photo (or initial) + flare aura behind + flame badge pinned bottom-right. */
export function IdentityAvatar({
  name,
  url,
  size,
  cosmetics,
  badge = true,
  intensity = 'full',
  style,
}: {
  name: string;
  url: string | null | undefined;
  size: number;
  cosmetics: EquippedCosmetics;
  badge?: boolean;
  /** 'reduced' on repeated surfaces (board rows, feed posts) — see FlareAura. */
  intensity?: FlareIntensity;
  style?: StyleProp<ViewStyle>;
}) {
  const badgeSize = Math.max(18, Math.round(size * 0.34));
  return (
    <View style={[{ width: size, height: size }, style]}>
      <FlareAura behavior={cosmetics.flareBehavior} color={cosmetics.flareColor} size={size} intensity={intensity} />
      <View
        style={[
          styles.face,
          { width: size, height: size, borderRadius: size / 2, borderColor: cosmetics.flameColor.outer },
        ]}>
        {url ? (
          <Image source={{ uri: url }} style={{ width: size - 4, height: size - 4, borderRadius: size / 2 }} />
        ) : (
          <Text style={[styles.initial, { fontSize: size * 0.4 }]}>{(name.trim().charAt(0) || '?').toUpperCase()}</Text>
        )}
      </View>
      {badge ? (
        <View style={[styles.badgePin, { right: -badgeSize * 0.12, bottom: -badgeSize * 0.12 }]}>
          <FlameBadge ramp={cosmetics.flameColor} size={badgeSize} />
        </View>
      ) : null}
    </View>
  );
}

/** A clean v2 card surface (not the scrapbook reveal texture). */
export function V2Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  badgeDisc: {
    backgroundColor: V2.bgDeep,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePin: { position: 'absolute' },
  face: {
    backgroundColor: '#241A3A',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initial: { color: V2.ink, fontFamily: Fonts.black },
  card: {
    backgroundColor: V2.card,
    borderColor: V2.line,
    borderWidth: 1,
    borderRadius: 18,
    padding: 14,
  },
});
