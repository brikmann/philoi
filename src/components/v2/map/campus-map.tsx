import { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import type { FriendOnMap, LivePlace } from '@/lib/api/presence';

import { V2, V2_CATEGORY } from '../tokens';

// The v2 campus map (05 + 06). A STYLIZED basemap drawn from the place registry: the registry is
// the only thing "the map provider" supplies (direction §7), and every glow, size and bubble comes
// from presence. No native map SDK, no tiles, no GPS: a venue is a point in campus_places, projected
// into this box.

export type MapMode = 'places' | 'friends';

type Pt = { x: number; y: number };

const PAD = 44;

/** Equirectangular fit of the registry into w×h, preserving aspect. */
export function useProjection(places: LivePlace[], w: number, h: number) {
  return useMemo(() => {
    if (places.length === 0 || w <= 0 || h <= 0) return null;
    const lat0 = places.reduce((s, p) => s + p.lat, 0) / places.length;
    const k = Math.cos((lat0 * Math.PI) / 180);
    const xs = places.map((p) => p.lng * k);
    const ys = places.map((p) => p.lat);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 1e-4);
    const spanY = Math.max(maxY - minY, 1e-4);
    const scale = Math.min((w - PAD * 2) / spanX, (h - PAD * 2) / spanY);
    const offX = (w - spanX * scale) / 2;
    const offY = (h - spanY * scale) / 2;
    return (lat: number, lng: number): Pt => ({
      x: offX + (lng * k - minX) * scale,
      y: offY + (maxY - lat) * scale,
    });
  }, [places, w, h]);
}

function glowRadius(p: LivePlace): number {
  if (p.level === 'busy') return 44;
  if (p.level === 'live') return 32;
  return p.friends_here > 0 ? 22 : 16;
}

/** Footpaths: each venue to its two nearest neighbours, as soft curves. Pure decoration. */
function footpaths(pts: Pt[]): string {
  const seen = new Set<string>();
  const segs: string[] = [];
  pts.forEach((a, i) => {
    const near = pts
      .map((b, j) => ({ j, d: (a.x - b.x) ** 2 + (a.y - b.y) ** 2 }))
      .filter((n) => n.j !== i)
      .sort((m, n) => m.d - n.d)
      .slice(0, 2);
    for (const n of near) {
      const key = [Math.min(i, n.j), Math.max(i, n.j)].join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      const b = pts[n.j];
      const mx = (a.x + b.x) / 2 + (b.y - a.y) * 0.12;
      const my = (a.y + b.y) / 2 - (b.x - a.x) * 0.12;
      segs.push(`M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`);
    }
  });
  return segs.join(' ');
}

function Pulse({ size, color, active }: { size: number; color: string; active: boolean }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) {
      v.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(v, { toValue: 1, duration: 2200, easing: Easing.out(Easing.quad), useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [active, v]);
  if (!active) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 2,
        borderColor: color,
        opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.5] }) }],
      }}
    />
  );
}

export function CampusMap({
  width,
  height,
  places,
  friends,
  mode,
  myPlaceId,
  selectedPlaceId,
  onPlacePress,
  onFriendsPress,
}: {
  width: number;
  height: number;
  places: LivePlace[];
  friends: FriendOnMap[];
  mode: MapMode;
  myPlaceId: string | null;
  selectedPlaceId: string | null;
  onPlacePress: (p: LivePlace) => void;
  onFriendsPress: (atPlace: LivePlace, friends: FriendOnMap[]) => void;
}) {
  const project = useProjection(places, width, height);
  const pts = useMemo(() => (project ? places.map((p) => project(p.lat, p.lng)) : []), [project, places]);
  const paths = useMemo(() => footpaths(pts), [pts]);
  const friendsByPlace = useMemo(() => {
    const m = new Map<string, FriendOnMap[]>();
    for (const f of friends) m.set(f.place_id, [...(m.get(f.place_id) ?? []), f]);
    return m;
  }, [friends]);

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id="ground" cx="50%" cy="45%" r="70%">
            <Stop offset="0" stopColor="#1c1438" />
            <Stop offset="1" stopColor={V2.bgDeep} />
          </RadialGradient>
          {places.map((p) => (
            <RadialGradient key={p.place_id} id={`g-${p.key}`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={V2_CATEGORY[p.category]} stopOpacity={p.level === 'quiet' ? 0.28 : 0.6} />
              <Stop offset="1" stopColor={V2_CATEGORY[p.category]} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill="url(#ground)" />
        {/* campus grounds: a soft rounded plate under the venues */}
        <Rect
          x={PAD / 2}
          y={PAD / 2}
          width={width - PAD}
          height={height - PAD}
          rx={34}
          fill="#17102c"
          stroke={V2.line}
          strokeWidth={1}
          opacity={0.9}
        />
        {/* faint grid */}
        <Path
          d={Array.from({ length: 12 }, (_, i) => {
            const x = (width / 12) * i;
            const y = (height / 12) * i;
            return `M${x} 0 V${height} M0 ${y} H${width}`;
          }).join(' ')}
          stroke="#ffffff"
          strokeOpacity={0.025}
          strokeWidth={1}
        />
        <Path d={paths} stroke="#3a2d5c" strokeWidth={5} strokeLinecap="round" fill="none" opacity={0.55} />
        <Path d={paths} stroke="#4d3d78" strokeWidth={1} strokeDasharray="2 5" fill="none" opacity={0.7} />
        {places.map((p, i) => {
          const pt = pts[i];
          if (!pt) return null;
          return (
            <Rect
              key={`b-${p.place_id}`}
              x={pt.x - 13}
              y={pt.y - 9}
              width={26}
              height={18}
              rx={5}
              fill="#231a40"
              stroke="#3b2f62"
              strokeWidth={1}
            />
          );
        })}
        {mode === 'places'
          ? places.map((p, i) => {
              const pt = pts[i];
              if (!pt) return null;
              const r = glowRadius(p) * 1.9;
              return <Rect key={`glow-${p.place_id}`} x={pt.x - r} y={pt.y - r} width={r * 2} height={r * 2} rx={r} fill={`url(#g-${p.key})`} />;
            })
          : null}
      </Svg>

      {places.map((p, i) => {
        const pt = pts[i];
        if (!pt) return null;
        const tint = V2_CATEGORY[p.category];
        const here = friendsByPlace.get(p.place_id) ?? [];

        if (mode === 'friends') {
          if (here.length === 0) {
            return (
              <View key={p.place_id} pointerEvents="none" style={[styles.ghostPin, { left: pt.x - 3, top: pt.y - 3 }]} />
            );
          }
          const shown = here.slice(0, 2);
          const extra = here.length - shown.length;
          return (
            <Pressable
              key={p.place_id}
              accessibilityRole="button"
              accessibilityLabel={`${here.length} ${here.length === 1 ? 'friend' : 'friends'} at ${p.name}`}
              onPress={() => onFriendsPress(p, here)}
              style={[styles.bubbleWrap, { left: pt.x - 30, top: pt.y - 52 }]}>
              <View style={styles.bubbleRow}>
                {shown.map((f, k) => (
                  <View key={f.user_id} style={[styles.bubble, { borderColor: tint, marginLeft: k === 0 ? 0 : -14, zIndex: 2 - k }]}>
                    <MatchAvatar name={f.display_name} avatarUrl={f.avatar_url} size={34} />
                  </View>
                ))}
                {extra > 0 ? (
                  <View style={[styles.more, { borderColor: tint }]}>
                    <Text style={styles.moreText}>+{extra}</Text>
                  </View>
                ) : null}
              </View>
              <View style={[styles.tail, { borderTopColor: tint }]} />
              <Text style={styles.bubbleLabel} numberOfLines={1}>
                {p.name}
              </Text>
            </Pressable>
          );
        }

        const sel = p.place_id === selectedPlaceId;
        const mine = p.place_id === myPlaceId;
        const size = glowRadius(p);
        return (
          <Pressable
            key={p.place_id}
            accessibilityRole="button"
            accessibilityLabel={`${p.name}, ${p.live_count == null ? 'quiet' : `${p.live_count} here`}`}
            onPress={() => onPlacePress(p)}
            hitSlop={10}
            style={[styles.pinWrap, { left: pt.x - 60, top: pt.y - 13 }]}>
            <View style={styles.pinCore}>
              <Pulse size={size * 1.6} color={tint} active={p.level !== 'quiet'} />
              <View
                style={[
                  styles.pin,
                  { backgroundColor: tint, shadowColor: tint },
                  sel && { transform: [{ scale: 1.25 }] },
                  mine && styles.pinMine,
                ]}>
                {p.live_count != null ? <Text style={styles.pinCount}>{p.live_count}</Text> : null}
              </View>
            </View>
            <Text style={[styles.pinLabel, sel && { color: V2.ink }]} numberOfLines={1}>
              {p.name}
              {p.friends_here > 0 ? <Text style={{ color: tint }}>{`  ·  ${p.friends_here}♥`}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  pinWrap: { position: 'absolute', width: 120, alignItems: 'center' },
  pinCore: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  pin: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: V2.bgDeep,
    shadowOpacity: 0.9,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  pinMine: { borderColor: V2.ink },
  pinCount: { color: V2.bgDeep, fontSize: 10, fontWeight: '900', fontVariant: ['tabular-nums'] },
  pinLabel: {
    marginTop: 3,
    color: V2.dim,
    fontSize: 10.5,
    fontWeight: '700',
    textShadowColor: '#000',
    textShadowRadius: 4,
  },
  ghostPin: { position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: '#3b2f62' },
  bubbleWrap: { position: 'absolute', width: 60, alignItems: 'center' },
  bubbleRow: { flexDirection: 'row', alignItems: 'center' },
  bubble: { borderWidth: 2, borderRadius: 20, backgroundColor: V2.bgDeep },
  more: {
    marginLeft: -10,
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    backgroundColor: V2.cardSolid,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  moreText: { color: V2.ink, fontSize: 10.5, fontWeight: '800' },
  tail: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 6,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  bubbleLabel: { color: V2.dim, fontSize: 9.5, fontWeight: '700', marginTop: 1, width: 90, textAlign: 'center' },
});
