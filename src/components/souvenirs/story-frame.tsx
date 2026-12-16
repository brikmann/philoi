import { Image } from 'expo-image';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { Fonts } from '@/constants/theme';
import { STORY_LAYOUT } from '@/lib/story-sticker/share';

// Pieces every full-frame story shares (SOUVENIRS §2–§4): the watermark footer, the Afterglow
// night treatment, and the photo mosaic. One copy of each, so the funnel line can never drift
// between the weekly souvenir, the Afterglow story and the builder.

export const STORY_INK = '#F4F0FF';
export const STORY_DIM = 'rgba(244,240,255,0.72)';
const SHADOW = { textShadowColor: 'rgba(0,0,0,0.55)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 } as const;

/**
 * THE FUNNEL (§2, §6). `philoi.app/username` at the bottom of every story — small, quiet, and the
 * only brand mark on the frame (§3 removed the "Philoi Afterglow" lockup). Every story someone posts
 * is an ad with a destination. Without a handle there is no destination, so the bare domain stands in.
 */
export function StoryWatermark({ url, style }: { url: string | null; style?: ViewStyle }) {
  return (
    <View style={[styles.watermark, style]} pointerEvents="none">
      <Svg width={12} height={12} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
        <Path d={FLAME_PATH} fill="#FFB05A" />
      </Svg>
      <Text style={styles.watermarkText}>{url ?? 'philoi.app'}</Text>
    </View>
  );
}

/** Deterministic PRNG so a story's stars don't reshuffle between preview and export. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * The Afterglow night (§3, FEED_AND_NAV §5): a faint starfield and a pink/purple glow over the top
 * of the frame. A treatment, not a background — it sits OVER the photos at low opacity so the
 * photos stay ~90% of what anyone sees.
 */
export function StoryStarfield({ width, height, seed = 7, intensity = 1 }: { width: number; height: number; seed?: number; intensity?: number }) {
  const stars = useMemo(() => {
    const rnd = seeded(seed);
    return Array.from({ length: 34 }, () => ({ x: rnd() * width, y: rnd() * height * 0.45, r: rnd() * 1.1 + 0.4, o: 0.35 + rnd() * 0.6 }));
  }, [width, height, seed]);
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id="sfGlow" cx="50%" cy="0%" rx="80%" ry="45%">
          <Stop offset="0" stopColor="#b98bff" stopOpacity={0.38 * intensity} />
          <Stop offset="0.6" stopColor="#ff8fc4" stopOpacity={0.12 * intensity} />
          <Stop offset="1" stopColor="#ff8fc4" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width={width} height={height} fill="url(#sfGlow)" />
      {stars.map((s, i) => (
        <Circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity={s.o * intensity} />
      ))}
    </Svg>
  );
}

type Tile = { x: number; y: number; w: number; h: number };

/**
 * Tiles for n photos inside w×h with a hairline gap. Hand-tuned for 1–6 (the shapes a person's
 * weekend actually comes in); past six it becomes a 3-column grid.
 */
export function mosaicTiles(n: number, w: number, h: number, gap = 3): Tile[] {
  const g = gap;
  const half = (w - g) / 2;
  const rows = (k: number) => (h - g * (k - 1)) / k;
  switch (n) {
    case 0:
      return [];
    case 1:
      return [{ x: 0, y: 0, w, h }];
    case 2:
      return [0, 1].map((i) => ({ x: 0, y: i * (rows(2) + g), w, h: rows(2) }));
    case 3: {
      const top = h * 0.58;
      const bottom = h - top - g;
      return [
        { x: 0, y: 0, w, h: top },
        { x: 0, y: top + g, w: half, h: bottom },
        { x: half + g, y: top + g, w: half, h: bottom },
      ];
    }
    case 4:
      return [0, 1, 2, 3].map((i) => ({ x: (i % 2) * (half + g), y: Math.floor(i / 2) * (rows(2) + g), w: half, h: rows(2) }));
    case 5: {
      const top = h * 0.44;
      const rest = h - top - g;
      const r = (rest - g) / 2;
      return [
        { x: 0, y: 0, w, h: top },
        ...[0, 1, 2, 3].map((i) => ({ x: (i % 2) * (half + g), y: top + g + Math.floor(i / 2) * (r + g), w: half, h: r })),
      ];
    }
    case 6:
      return [0, 1, 2, 3, 4, 5].map((i) => ({ x: (i % 2) * (half + g), y: Math.floor(i / 2) * (rows(3) + g), w: half, h: rows(3) }));
    default: {
      const cols = 3;
      const k = Math.ceil(n / cols);
      const cw = (w - g * (cols - 1)) / cols;
      return Array.from({ length: n }, (_, i) => ({ x: (i % cols) * (cw + g), y: Math.floor(i / cols) * (rows(k) + g), w: cw, h: rows(k) }));
    }
  }
}

/** The photos, edge to edge. `fallback` paints an empty frame night-coloured rather than inventing a photo. */
export function PhotoMosaic({ photos, width, height, gap = 3, radius = 0 }: { photos: string[]; width: number; height: number; gap?: number; radius?: number }) {
  const tiles = mosaicTiles(photos.length, width, height, gap);
  if (tiles.length === 0) {
    return <LinearGradient colors={['#2a1150', '#160a34', '#0a0620']} style={{ width, height, borderRadius: radius }} />;
  }
  return (
    <View style={{ width, height }}>
      {tiles.map((t, i) => (
        <View key={i} style={{ position: 'absolute', left: t.x, top: t.y, width: t.w, height: t.h, borderRadius: radius, overflow: 'hidden', backgroundColor: '#1b0e32' }}>
          <Image source={{ uri: photos[i] }} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} cachePolicy="memory-disk" />
        </View>
      ))}
    </View>
  );
}

/** Legibility scrims, top and bottom, so the overlay line and the footer read over any photo. */
export function StoryScrims({ top = 120, bottom = 120 }: { top?: number; bottom?: number }) {
  return (
    <>
      <LinearGradient pointerEvents="none" colors={['rgba(6,4,20,0.62)', 'rgba(6,4,20,0)']} style={[styles.scrim, { top: 0, height: top }]} />
      <LinearGradient pointerEvents="none" colors={['rgba(6,4,20,0)', 'rgba(6,4,20,0.7)']} style={[styles.scrim, { bottom: 0, height: bottom }]} />
    </>
  );
}

/**
 * A 360×640 story shown at `scale`. The card keeps its fixed layout (so the preview is the export,
 * pixel for pixel, just smaller); only this wrapper's box shrinks. Never capture through this —
 * capture the hidden full-size instance (OffscreenStory).
 */
export function ScaledStory({ scale, children, radius = 18 }: { scale: number; children: ReactNode; radius?: number }) {
  const { width, height } = STORY_LAYOUT;
  return (
    <View style={{ width: width * scale, height: height * scale, borderRadius: radius, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', width, height, left: (width * scale - width) / 2, top: (height * scale - height) / 2, transform: [{ scale }] }}>
        {children}
      </View>
    </View>
  );
}

/** Where the export instance lives: laid out at full size, painted off-screen, photographed on tap. */
export function OffscreenStory({ children }: { children: ReactNode }) {
  return (
    <View style={styles.offscreen} pointerEvents="none">
      {children}
    </View>
  );
}

export const storyText = StyleSheet.create({
  overlay: { fontFamily: Fonts.bodyBold, fontSize: 13, letterSpacing: 0.3, color: STORY_INK, ...SHADOW },
  overlayDim: { fontFamily: Fonts.body, fontSize: 13, color: STORY_DIM, ...SHADOW },
  title: { fontFamily: Fonts.black, fontSize: 30, color: STORY_INK, letterSpacing: -0.5, ...SHADOW },
});

const styles = StyleSheet.create({
  watermark: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  watermarkText: { fontFamily: Fonts.bodyBold, fontSize: 11.5, letterSpacing: 0.4, color: STORY_INK, ...SHADOW },
  scrim: { position: 'absolute', left: 0, right: 0 },
  offscreen: { position: 'absolute', top: -10000, left: 0 },
});
