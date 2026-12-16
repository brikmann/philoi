import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient as NativeGradient } from '@/components/ui/linear-gradient';
import { Stack, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';

import { AFTERGLOW, useAfterglowStatus } from '@/components/log/afterglow-toggle';
import { feedCardImage } from '@/components/home/home-feed';
import { Fonts } from '@/constants/theme';
import { AFTERGLOW_WINDOW_LABEL } from '@/lib/afterglow';
import { useAfterglowRouteGate } from '@/lib/afterglow-mode';
import { fetchAgoraFeed } from '@/lib/api/agora';
import { withPostMeta } from '@/lib/log-meta';
import { thisWeekendWindow } from '@/lib/souvenirs/data';
import type { AgoraItem } from '@/types/database';

// ── AFTERGLOW REVEAL (PHILOI_v2_DIRECTION §4/§6, mock "Afterglow reveal") ──
//
// The weekend, after dark: your night sent up from your own island. A small campfire on a dark
// island, the city glowing across the water, the weekend's photos rising into the sky. Purple /
// pink / cyan — deliberately NOT the warm daytime Log palette. The consent line lives in the reveal
// itself: Afterglow is consented faces only.
//
// Real data only: the moments are the posts their authors put into Afterglow (item.afterglow, 0308's
// post meta). With none yet, the photos are empty night-coloured frames and the copy says when
// Afterglow opens — never an invented count.

const SKY = ['#0a0620', '#160a34', '#2a1150', '#3a1a56', '#1b0e32', '#0b0720'];
const NEON = ['#ff5fa2', '#b98bff', '#4fd6e0', '#ffd166', '#7a9bff'];
const TILE_GRADIENTS: [string, string][] = [
  ['#ff5fa2', '#b23c8a'],
  ['#7a4df0', '#b98bff'],
  ['#4f8dff', '#4fd6e0'],
  ['#ffb05a', '#ff5fa2'],
  ['#b98bff', '#5f7bff'],
];

/** Deterministic PRNG so the skyline and stars don't reshuffle on every render. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

type Building = { x: number; w: number; h: number; windows: { x: number; y: number; c: string; o: number }[] };

function useSkyline(width: number): { stars: { x: number; y: number; r: number }[]; buildings: Building[] } {
  return useMemo(() => {
    const rnd = seeded(42);
    const stars = Array.from({ length: 46 }, () => ({ x: rnd() * width, y: rnd() * 0.4, r: rnd() * 1 + 0.5 }));
    const buildings: Building[] = [];
    let x = 4;
    while (x < width - 4) {
      const w = 16 + rnd() * 26;
      const h = 28 + rnd() * 58;
      const windows: Building['windows'] = [];
      for (let wy = 4; wy < h - 3; wy += 5)
        for (let wx = 3; wx < w - 2; wx += 5)
          if (rnd() < 0.5) windows.push({ x: wx, y: wy, c: rnd() < 0.3 ? NEON[Math.floor(rnd() * NEON.length)] : '#ffdf9e', o: 0.4 + rnd() * 0.6 });
      buildings.push({ x, w, h, windows });
      x += w + 5 + rnd() * 10;
    }
    return { stars, buildings };
  }, [width]);
}

// Where the five photos hang in the sky (fractions of the screen, from the mock).
const SLOTS = [
  { l: 0.08, t: 0.2, w: 72, h: 88, r: -10 },
  { l: 0.33, t: 0.16, w: 64, h: 64, r: 6 },
  { l: 0.66, t: 0.18, w: 80, h: 72, r: 11 },
  { l: 0.15, t: 0.33, w: 58, h: 74, r: 8 },
  { l: 0.62, t: 0.34, w: 70, h: 60, r: -9 },
];

function RisingPhoto({ slot, index, uri, width, height }: { slot: (typeof SLOTS)[number]; index: number; uri: string | null; width: number; height: number }) {
  const [rise] = useState(() => new Animated.Value(0));
  const [drift] = useState(() => new Animated.Value(0));

  useEffect(() => {
    // Up from the island into the sky, then a slow float.
    Animated.timing(rise, { toValue: 1, duration: 1400, delay: 350 + index * 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, { toValue: 1, duration: 3000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(drift, { toValue: 0, duration: 3000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    const t = setTimeout(() => loop.start(), index * 400);
    return () => {
      clearTimeout(t);
      loop.stop();
    };
  }, [rise, drift, index]);

  const left = slot.l * width;
  const top = slot.t * height;
  const fromY = height * 0.72 - top; // the island
  const translateY = Animated.add(
    rise.interpolate({ inputRange: [0, 1], outputRange: [fromY, 0] }),
    drift.interpolate({ inputRange: [0, 1], outputRange: [0, -10] })
  );
  const [a, b] = TILE_GRADIENTS[index % TILE_GRADIENTS.length];

  return (
    <Animated.View
      style={[
        styles.photo,
        { left, top, width: slot.w, height: slot.h, opacity: rise, transform: [{ translateY }, { rotate: `${slot.r}deg` }, { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] },
      ]}>
      <View style={styles.photoClip}>
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <Svg width={slot.w} height={slot.h}>
          <Defs>
            <LinearGradient id={`agTile${index}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={a} />
              <Stop offset="1" stopColor={b} />
            </LinearGradient>
          </Defs>
          <Rect width={slot.w} height={slot.h} fill={`url(#agTile${index})`} opacity={0.85} />
        </Svg>
      )}
      </View>
    </Animated.View>
  );
}

function Campfire() {
  const [flick] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(flick, { toValue: 1, duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(flick, { toValue: 0, duration: 1200, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [flick]);
  return (
    <Animated.View
      style={{
        transform: [
          { translateY: 18 },
          { scaleX: flick.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] }) },
          { scaleY: flick.interpolate({ inputRange: [0, 1], outputRange: [1, 1.16] }) },
          { translateY: -18 },
        ],
      }}>
      <Svg width={28} height={36} viewBox="0 0 28 36">
        <Path d="M14 2c0 6 2 9-1 13-2 2-3 1-5-2-2 6-5 7-5 14a11 11 0 0 0 22 0c0-11-8-14-11-25z" fill="#ff8a3d" />
        <Path d="M14 14c0 4 1 6-1 9-1 2-3 1-4-1-1 3-3 4-3 8a8 8 0 0 0 16 0c0-7-6-9-8-16z" fill="#ffd166" />
      </Svg>
    </Animated.View>
  );
}

export default function AfterglowScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const status = useAfterglowStatus();
  // V4 §G: the reveal only exists during nightlife hours; outside them it closes itself.
  const allowed = useAfterglowRouteGate();
  const { stars, buildings } = useSkyline(width);
  const [moments, setMoments] = useState<AgoraItem[] | null>(null);
  const [twinkle] = useState(() => new Animated.Value(0.4));

  useEffect(() => {
    let alive = true;
    fetchAgoraFeed('all', null, 60)
      .then(withPostMeta)
      .then((items) => alive && setMoments(items.filter((i) => i.afterglow === true)))
      .catch(() => alive && setMoments([]));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(twinkle, { toValue: 1, duration: 1500, useNativeDriver: true }),
        Animated.timing(twinkle, { toValue: 0.4, duration: 1500, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [twinkle]);

  const photos = (moments ?? []).map(feedCardImage).filter((u): u is string => Boolean(u));
  const count = moments?.length ?? 0;
  // "Share your night" only while Afterglow is open AND this weekend has a moment in it — a closed or
  // empty night has nothing to share, so the button doesn't offer it (device audit B).
  const [weekend] = useState(() => thisWeekendWindow());
  const tonight = (moments ?? []).filter((m) => {
    const t = Date.parse(m.created_at);
    return t >= weekend.fromMs && t <= weekend.toMs;
  }).length;
  const canShareNight = status.open && tonight > 0;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // Scene geometry (from the mock's 780px phone, scaled to this screen).
  const waterTop = height - 200;
  const cityBase = waterTop;
  const islandY = height - 120;

  if (!allowed) return null;
  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false, animation: 'fade' }} />

      <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
        <Defs>
          <LinearGradient id="agSky" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={SKY[0]} />
            <Stop offset="0.42" stopColor={SKY[1]} />
            <Stop offset="0.66" stopColor={SKY[2]} />
            <Stop offset="0.76" stopColor={SKY[3]} />
            <Stop offset="0.82" stopColor={SKY[4]} />
            <Stop offset="1" stopColor={SKY[5]} />
          </LinearGradient>
          <RadialGradient id="agCityGlow" cx="50%" cy="100%" rx="60%" ry="80%">
            <Stop offset="0" stopColor="#ff78aa" stopOpacity={0.42} />
            <Stop offset="0.55" stopColor="#b98bff" stopOpacity={0.18} />
            <Stop offset="0.75" stopColor="#b98bff" stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="agWater" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#2a1450" />
            <Stop offset="0.3" stopColor="#180a34" />
            <Stop offset="1" stopColor="#0b0720" />
          </LinearGradient>
          <LinearGradient id="agBld" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#1a0f33" />
            <Stop offset="1" stopColor="#0c0720" />
          </LinearGradient>
          <RadialGradient id="agIsland" cx="50%" cy="20%" rx="60%" ry="120%">
            <Stop offset="0" stopColor="#1c1030" />
            <Stop offset="1" stopColor="#0a0518" />
          </RadialGradient>
          <RadialGradient id="agFireGlow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#ff8c46" stopOpacity={0.5} />
            <Stop offset="0.7" stopColor="#ff8c46" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={width} height={height} fill="url(#agSky)" />
        <Rect x={0} y={cityBase - 120 - 58} width={width} height={120} fill="url(#agCityGlow)" />
        <G>
          {buildings.map((b, i) => (
            <G key={i} transform={`translate(${b.x},${cityBase - b.h})`}>
              <Rect width={b.w} height={b.h} rx={2} fill="url(#agBld)" />
              {b.windows.map((w, j) => (
                <Rect key={j} x={w.x} y={b.h - w.y - 2} width={2} height={2} fill={w.c} opacity={w.o} />
              ))}
            </G>
          ))}
        </G>
        <Rect x={0} y={waterTop} width={width} height={200} fill="url(#agWater)" />
        <Ellipse cx={width / 2} cy={islandY - 30} rx={60} ry={55} fill="url(#agFireGlow)" />
        <Ellipse cx={width / 2} cy={islandY} rx={75} ry={23} fill="url(#agIsland)" />
      </Svg>

      {/* stars: their own layer so they can twinkle without redrawing the scene */}
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: twinkle }]} pointerEvents="none">
        <Svg width={width} height={height}>
          {stars.map((s, i) => (
            <Circle key={i} cx={s.x} cy={s.y * height} r={s.r} fill="#fff" opacity={0.7} />
          ))}
        </Svg>
      </Animated.View>

      <View style={[styles.fire, { top: islandY - 46, left: width / 2 - 14 }]} pointerEvents="none">
        <Campfire />
      </View>

      {moments !== null
        ? SLOTS.map((slot, i) => <RisingPhoto key={i} slot={slot} index={i} uri={photos[i] ?? null} width={width} height={height} />)
        : null}

      <View style={[styles.header, { top: insets.top + 12 }]} pointerEvents="none">
        <Svg width={width} height={56}>
          <Defs>
            <LinearGradient id="agWordmark" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={AFTERGLOW.pink} />
              <Stop offset="0.5" stopColor={AFTERGLOW.purple} />
              <Stop offset="1" stopColor={AFTERGLOW.cyan} />
            </LinearGradient>
          </Defs>
          <SvgText x={width / 2} y={44} textAnchor="middle" fontSize={40} fontFamily={Fonts.black} fill="url(#agWordmark)">
            Afterglow
          </SvgText>
        </Svg>
        <Text style={styles.kicker}>the weekend, after dark</Text>
      </View>

      <Pressable onPress={close} style={[styles.close, { top: insets.top + 8 }]} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
        <Ionicons name="close" size={22} color="#d9c7ff" />
      </Pressable>

      <View style={[styles.panel, { paddingBottom: insets.bottom + 18 }]}>
        {count > 0 ? (
          <>
            <Text style={styles.count}>
              {count} moment{count === 1 ? '' : 's'}
            </Text>
            <Text style={styles.sub}>from Friday, Saturday &amp; Sunday nights</Text>
          </>
        ) : (
          <>
            <Text style={styles.count}>{status.open ? 'Afterglow is open' : 'Your weekend is still ahead'}</Text>
            <Text style={styles.sub}>{status.open ? `${status.label} — send your night up` : `${status.label} · ${AFTERGLOW_WINDOW_LABEL}`}</Text>
          </>
        )}
        <View style={styles.priv}>
          <Ionicons name="lock-closed-outline" size={12} color="#c9b8f0" />
          <Text style={styles.privText}>Shared with your circle · consented faces only</Text>
        </View>
        <Pressable
          style={styles.cta}
          onPress={() => router.replace('/')}
          accessibilityRole="button"
          accessibilityLabel="Back to the Log">
          <NativeGradient
            colors={[AFTERGLOW.pink, AFTERGLOW.purple]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.ctaFill]}
            pointerEvents="none"
          />
          <Text style={styles.ctaText}>Back to the Log</Text>
        </Pressable>
        {/* SOUVENIRS §3 · your own night as a story: your photos, one tap to Instagram / Snap.
            Hidden while Afterglow is closed or the night is still empty. */}
        {canShareNight ? (
          <Pressable
            style={styles.shareNight}
            onPress={() => router.push('/afterglow-story')}
            accessibilityRole="button"
            accessibilityLabel="Share your night">
            <Text style={styles.shareNightText}>Share your night</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060414' },
  fire: { position: 'absolute', width: 28, height: 36 },
  photo: {
    position: 'absolute',
    borderRadius: 9,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.6,
    shadowRadius: 15,
    elevation: 8,
    backgroundColor: '#1b0e32',
  },
  photoClip: {
    flex: 1,
    borderRadius: 9,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,.5)',
  },
  header: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  kicker: {
    fontFamily: Fonts.bodyExtraBold,
    fontSize: 10,
    letterSpacing: 3,
    textTransform: 'uppercase',
    color: AFTERGLOW.ink,
    marginTop: -4,
  },
  close: {
    position: 'absolute',
    right: 14,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8,5,20,.5)',
  },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 40,
    paddingHorizontal: 16,
    alignItems: 'center',
    backgroundColor: 'rgba(8,5,20,.85)',
  },
  count: { fontFamily: Fonts.black, fontSize: 26, color: '#f4f0ff', textAlign: 'center', fontVariant: ['tabular-nums'] },
  sub: { fontFamily: Fonts.body, fontSize: 12, color: AFTERGLOW.dim, marginTop: 2, textAlign: 'center' },
  priv: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,.4)',
    backgroundColor: 'rgba(185,139,255,.1)',
  },
  privText: { fontFamily: Fonts.body, fontSize: 10.5, color: '#c9b8f0' },
  cta: {
    marginTop: 12,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 15,
    backgroundColor: AFTERGLOW.purple,
    shadowColor: AFTERGLOW.purple,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.75,
    shadowRadius: 17,
    elevation: 10,
  },
  ctaFill: { borderRadius: 15 },
  ctaText: { fontFamily: Fonts.black, fontSize: 15, color: '#160826' },
  shareNight: { marginTop: 8, alignSelf: 'stretch', alignItems: 'center', paddingVertical: 12, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(185,139,255,.45)' },
  shareNightText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: AFTERGLOW.ink },
});
