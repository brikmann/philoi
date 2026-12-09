import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import type { FriendOnMap, LivePlace } from '@/lib/api/presence';

import { V2, V2_CATEGORY } from '../tokens';
import { estimateTextWidth, inflate, placeLabels, type LabelCandidate, type Rect as Box } from './label-layout';

// The v2 campus map (05 + 06, FIX-E). A STYLIZED basemap drawn from the place registry: the
// registry is the only thing "the map provider" supplies (direction §7), and every glow, size and
// bubble comes from presence. No native map SDK, no tiles: a venue is a point in campus_places,
// projected into this box.
//
// The device fix (FIX-E) only ever reaches this file as `me`: it frames the projection when you're
// on campus and draws your own pulsing dot. It is never drawn for anyone else, and nobody else's
// position is anything but their venue.

export type MapMode = 'places' | 'friends';

type Pt = { x: number; y: number };

const PAD = 44;

/** Words, not a ♥ glyph: no symbol-as-icon on the map (QA round 1). */
const friendsLabel = (n: number) => `${n} ${n === 1 ? 'friend' : 'friends'}`;

/** The map is full bleed (QA3): the header floats over its top and the sheet + bottom bar over its
 *  bottom. Venues are fitted into the window between them, never under a floating control. */
export type MapInsets = { top: number; bottom: number };
const NO_INSETS: MapInsets = { top: 0, bottom: 0 };
/** Never fit into a window thinner than this, however tall the sheet gets. */
const MIN_WINDOW_H = 160;

function visibleWindow(h: number, insets: MapInsets): { top: number; h: number } {
  const vh = Math.max(MIN_WINDOW_H, h - insets.top - insets.bottom);
  return { top: Math.max(0, Math.min(insets.top, h - vh)), h: Math.min(vh, h) };
}

/**
 * Equirectangular fit of the registry into the visible window of w×h, preserving aspect. `extra`
 * (your own fix, when you're on campus) joins the fit so the map is framed on you as well as the
 * venues.
 */
export function useProjection(
  places: LivePlace[],
  w: number,
  h: number,
  extra?: { lat: number; lng: number } | null,
  insets: MapInsets = NO_INSETS
) {
  const eLat = extra?.lat;
  const eLng = extra?.lng;
  const { top, h: vh } = visibleWindow(h, insets);
  return useMemo(() => {
    if (places.length === 0 || w <= 0 || h <= 0) return null;
    const lat0 = places.reduce((s, p) => s + p.lat, 0) / places.length;
    const k = Math.cos((lat0 * Math.PI) / 180);
    const pts = eLat != null && eLng != null ? [...places, { lat: eLat, lng: eLng }] : places;
    const xs = pts.map((p) => p.lng * k);
    const ys = pts.map((p) => p.lat);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 1e-4);
    const spanY = Math.max(maxY - minY, 1e-4);
    const scale = Math.min((w - PAD * 2) / spanX, (vh - PAD * 2) / spanY);
    const offX = (w - spanX * scale) / 2;
    const offY = top + (vh - spanY * scale) / 2;
    return (lat: number, lng: number): Pt => ({
      x: offX + (lng * k - minX) * scale,
      y: offY + (maxY - lat) * scale,
    });
  }, [places, w, h, eLat, eLng, top, vh]);
}

/** A category-coloured teardrop pin, 26×34, tip at the bottom centre. */
function TeardropPin({ tint, count, mine, selected }: { tint: string; count: number | null; mine: boolean; selected: boolean }) {
  const s = selected ? 1.2 : 1;
  return (
    <View style={{ width: 26 * s, height: 34 * s, alignItems: 'center' }}>
      <Svg width={26 * s} height={34 * s} viewBox="0 0 26 34">
        <Path
          d="M13 33 C13 33 2 20.5 2 12.5 A11 11 0 0 1 24 12.5 C24 20.5 13 33 13 33 Z"
          fill={tint}
          stroke={mine ? V2.ink : V2.bgDeep}
          strokeWidth={mine ? 2.2 : 1.6}
        />
      </Svg>
      <View style={[styles.pinFace, { width: 26 * s, height: 25 * s }]} pointerEvents="none">
        {count != null ? (
          <Text style={[styles.pinCount, { fontSize: count > 99 ? 8.5 : 10 }]}>{count}</Text>
        ) : (
          <View style={styles.pinHole} />
        )}
      </View>
    </View>
  );
}

/** Your own position: a pulsing ember dot. Only ever drawn on your own screen. */
function MeDot({ x, y }: { x: number; y: number }) {
  return (
    <View pointerEvents="none" style={[styles.meWrap, { left: x - 20, top: y - 20 }]} accessibilityLabel="You are here">
      <Pulse size={40} color={V2.ember2} active />
      <View style={styles.meHalo} />
      <View style={styles.meDot} />
    </View>
  );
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

// -- zoom / pan ------------------------------------------------------------------------------------
// The projection above fits the whole registry; the view transform (k, tx, ty) zooms into it.
// screen = fitted * k + t. Pins follow the live view every frame; labels are only re-chosen once the
// view has SETTLED (LABEL_SETTLE_MS after the last change), so a pinch never runs the collision pass
// per frame.

type View3 = { k: number; tx: number; ty: number };
const IDENTITY: View3 = { k: 1, tx: 0, ty: 0 };
const MAX_ZOOM = 4;
/** Zoom the map opens at when it centres on your fix (at 1× the fit can't pan, so it can't centre). */
const FOLLOW_ZOOM = 2;
const LABEL_SETTLE_MS = 140;

function clampView(v: View3, w: number, h: number): View3 {
  const k = Math.min(MAX_ZOOM, Math.max(1, v.k));
  // keep the fitted box covering the viewport: no panning off into the void
  const tx = Math.min(0, Math.max(w - w * k, v.tx));
  const ty = Math.min(0, Math.max(h - h * k, v.ty));
  return { k, tx, ty };
}

function sameView(a: View3, b: View3): boolean {
  return a.k === b.k && a.tx === b.tx && a.ty === b.ty;
}

type Touch = { pageX: number; pageY: number };
function touchSpan(t: readonly Touch[]): { fx: number; fy: number; d: number | null } {
  if (t.length >= 2) {
    const [a, b] = t;
    return { fx: (a.pageX + b.pageX) / 2, fy: (a.pageY + b.pageY) / 2, d: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) };
  }
  return { fx: t[0]?.pageX ?? 0, fy: t[0]?.pageY ?? 0, d: null };
}

// -- labels ----------------------------------------------------------------------------------------

const LABEL_FONT = 11;
const LABEL_PAD_X = 7;
const LABEL_H = 22;
const LABEL_GAP = 5;
const LABEL_MAX_W = 168;
const BUBBLE_LABEL_FONT = 9.5;
/** Breathing room kept around every reserved zone (chips, pill, banners). */
const RESERVED_MARGIN = 6;
const EDGE = 4;

function placeLabelText(p: LivePlace): string {
  return p.friends_here > 0 ? `${p.name}  ·  ${friendsLabel(p.friends_here)}` : p.name;
}

/** Right of the pin's head first, then left: where a place's label chip may go. */
function placeLabelBoxes(p: LivePlace, pt: Pt, selected: boolean): Box[] {
  const s = selected ? 1.2 : 1;
  const w = Math.min(LABEL_MAX_W, estimateTextWidth(placeLabelText(p), LABEL_FONT) + LABEL_PAD_X * 2);
  const y = pt.y - 34 * s + 12.5 * s - LABEL_H / 2; // centred on the pin's round head
  const half = 13 * s;
  return [
    { x: pt.x + half + LABEL_GAP, y, w, h: LABEL_H },
    { x: pt.x - half - LABEL_GAP - w, y, w, h: LABEL_H },
  ];
}

/** The venue name under a friends bubble (bubble 38 + tail 6, starting 52 above the point). */
function bubbleLabelBox(p: LivePlace, pt: Pt): Box {
  const w = Math.min(90, estimateTextWidth(p.name, BUBBLE_LABEL_FONT) + 4);
  return { x: pt.x - w / 2, y: pt.y - 7, w, h: 13 };
}

export function CampusMap({
  width,
  height,
  places,
  friends,
  mode,
  myPlaceId,
  selectedPlaceId,
  me,
  insets = NO_INSETS,
  recenterKey = 0,
  reserved,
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
  /** Your own fix, only when you're on campus. Frames the map and draws your dot. */
  me?: { lat: number; lng: number } | null;
  /** Floating chrome over the map's top and bottom edges (header; sheet + bottom bar). */
  insets?: MapInsets;
  /** Centre on `me` once per value: the first fix centres automatically, the locate button bumps it. */
  recenterKey?: number;
  /** Overlay rects (in this map's coordinates) no label may sit under: chips, pill, banners. */
  reserved: Box[];
  onPlacePress: (p: LivePlace) => void;
  onFriendsPress: (atPlace: LivePlace, friends: FriendOnMap[]) => void;
}) {
  const fitted = useProjection(places, width, height, me, insets);
  const win = visibleWindow(height, insets);

  // live view (every gesture frame) and the settled one the labels are chosen from
  const [rawView, setRawView] = useState<View3>(IDENTITY);

  // FOLLOW (QA3): centre on your fix the first time it lands (and whenever the locate button bumps
  // recenterKey), zoomed in so the centring can actually move the view. Adjusted during render, not
  // in an effect: the next paint is already centred. After that the view is the user's; a moving
  // fix never yanks it back.
  const [centredFor, setCentredFor] = useState<number | null>(null);
  if (me && fitted && width > 0 && height > 0 && centredFor !== recenterKey) {
    setCentredFor(recenterKey);
    const b = fitted(me.lat, me.lng);
    setRawView(
      clampView(
        { k: FOLLOW_ZOOM, tx: width / 2 - b.x * FOLLOW_ZOOM, ty: win.top + win.h / 2 - b.y * FOLLOW_ZOOM },
        width,
        height
      )
    );
  }
  const view = clampView(rawView, width, height);
  const [settled, setSettled] = useState<View3>(IDENTITY);
  const { k, tx, ty } = view;
  useEffect(() => {
    const t = setTimeout(() => setSettled((s) => (sameView(s, { k, tx, ty }) ? s : { k, tx, ty })), LABEL_SETTLE_MS);
    return () => clearTimeout(t);
  }, [k, tx, ty]);

  // Gesture plumbing, on the View's own responder props (not PanResponder: building one during
  // render hands it the refs, which the compiler rejects). Refs are only read inside these handlers.
  const viewRef = useRef<View3>(view);
  const originRef = useRef({ x: 0, y: 0 });
  const touchStartRef = useRef({ x: 0, y: 0 });
  const boxRef = useRef<View>(null);
  const gestureRef = useRef<{ n: number; start: View3; fx: number; fy: number; d: number | null } | null>(null);
  useEffect(() => {
    viewRef.current = { k, tx, ty };
  }, [k, tx, ty]);

  const measureOrigin = () =>
    boxRef.current?.measureInWindow((x, y) => {
      originRef.current = { x, y };
    });
  const beginGesture = (touches: readonly Touch[]) => {
    gestureRef.current = { n: touches.length, start: viewRef.current, ...touchSpan(touches) };
  };
  const moveGesture = (touches: readonly Touch[]) => {
    const g = gestureRef.current;
    if (!g || touches.length !== g.n) {
      beginGesture(touches); // a finger joined or lifted: re-baseline from where the view is now
      return;
    }
    const cur = touchSpan(touches);
    const o = originRef.current;
    const k1 = g.d && cur.d ? Math.min(MAX_ZOOM, Math.max(1, g.start.k * (cur.d / g.d))) : g.start.k;
    // keep the map point that was under the focal point under it
    const bx = (g.fx - o.x - g.start.tx) / g.start.k;
    const by = (g.fy - o.y - g.start.ty) / g.start.k;
    const next = clampView({ k: k1, tx: cur.fx - o.x - bx * k1, ty: cur.fy - o.y - by * k1 }, width, height);
    viewRef.current = next;
    setRawView(next);
  };
  const endGesture = () => {
    gestureRef.current = null;
  };

  const project = useMemo(
    () => (fitted ? (lat: number, lng: number): Pt => {
      const b = fitted(lat, lng);
      return { x: b.x * k + tx, y: b.y * k + ty };
    } : null),
    [fitted, k, tx, ty]
  );
  const mePt = project && me ? project(me.lat, me.lng) : null;
  const pts = useMemo(() => (project ? places.map((p) => project(p.lat, p.lng)) : []), [project, places]);
  const paths = useMemo(() => footpaths(pts), [pts]);
  const friendsByPlace = useMemo(() => {
    const m = new Map<string, FriendOnMap[]>();
    for (const f of friends) m.set(f.place_id, [...(m.get(f.place_id) ?? []), f]);
    return m;
  }, [friends]);

  // B1 §8: which places get a label, chosen against the SETTLED view. Busiest first (the one you
  // tapped jumps the queue so its name always shows if it can); a label that would overlap one
  // already placed, a reserved overlay, or the map edge is dropped — its pin and count still draw.
  const placement = useMemo(() => {
    if (!fitted || width <= 0 || height <= 0) return new Map<string, number>();
    const sk = settled.k;
    const at = (p: LivePlace): Pt => {
      const b = fitted(p.lat, p.lng);
      return { x: b.x * sk + settled.tx, y: b.y * sk + settled.ty };
    };
    const candidates: LabelCandidate[] =
      mode === 'places'
        ? places.map((p) => ({
            id: p.place_id,
            priority: (p.place_id === selectedPlaceId ? 1e9 : 0) + (p.live_count ?? 0) * 1000 + p.friends_here,
            boxes: placeLabelBoxes(p, at(p), p.place_id === selectedPlaceId),
          }))
        : places
            .filter((p) => friendsByPlace.has(p.place_id))
            .map((p) => ({
              id: p.place_id,
              priority: friendsByPlace.get(p.place_id)?.length ?? 0,
              boxes: [bubbleLabelBox(p, at(p))],
            }));
    return placeLabels(
      candidates,
      { x: EDGE, y: EDGE, w: width - EDGE * 2, h: height - EDGE * 2 },
      reserved.map((r) => inflate(r, RESERVED_MARGIN))
    );
  }, [fitted, settled, width, height, mode, places, selectedPlaceId, friendsByPlace, reserved]);

  const grounds = {
    x: (PAD / 2) * k + tx,
    y: (win.top + PAD / 2) * k + ty,
    w: (width - PAD) * k,
    h: (win.h - PAD) * k,
  };

  return (
    <View
      ref={boxRef}
      style={{ width, height }}
      onLayout={measureOrigin}
      onTouchStart={(e) => {
        const t = e.nativeEvent.touches[0];
        if (t) touchStartRef.current = { x: t.pageX, y: t.pageY };
      }}
      // Capture so a pinch that starts on a pin still zooms; a one-finger drag only pans once zoomed.
      onMoveShouldSetResponderCapture={(e) => {
        const t = e.nativeEvent.touches;
        if (t.length >= 2) return true;
        const s0 = touchStartRef.current;
        return viewRef.current.k > 1.01 && t.length === 1 && Math.abs(t[0].pageX - s0.x) + Math.abs(t[0].pageY - s0.y) > 8;
      }}
      onResponderGrant={(e) => {
        measureOrigin();
        beginGesture(e.nativeEvent.touches);
      }}
      onResponderMove={(e) => moveGesture(e.nativeEvent.touches)}
      onResponderRelease={endGesture}
      onResponderTerminate={endGesture}
      onResponderTerminationRequest={() => false}>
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
          x={grounds.x}
          y={grounds.y}
          width={grounds.w}
          height={grounds.h}
          rx={34 * k}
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
              {placement.has(p.place_id) ? (
                <Text style={styles.bubbleLabel} numberOfLines={1}>
                  {p.name}
                </Text>
              ) : null}
            </Pressable>
          );
        }

        const sel = p.place_id === selectedPlaceId;
        const mine = p.place_id === myPlaceId;
        const size = glowRadius(p);
        const s = sel ? 1.2 : 1;
        const side = placement.get(p.place_id);
        // Box from the settled pass, re-anchored to the live point so it rides along mid-gesture.
        const box = side != null ? placeLabelBoxes(p, pt, sel)[side] : null;
        return (
          <Fragment key={p.place_id}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${p.name}, ${p.live_count == null ? 'quiet' : `${p.live_count} here`}`}
              onPress={() => onPlacePress(p)}
              hitSlop={10}
              style={[styles.pinWrap, { left: pt.x - 13 * s, top: pt.y - 34 * s, width: 26 * s }]}>
              <View style={styles.pinCore}>
                <View style={styles.pulseAt}>
                  <Pulse size={size * 1.6} color={tint} active={p.level !== 'quiet'} />
                </View>
                <TeardropPin tint={tint} count={p.live_count} mine={mine} selected={sel} />
              </View>
            </Pressable>
            {box ? (
              <Pressable
                accessible={false}
                onPress={() => onPlacePress(p)}
                style={[
                  styles.labelSlot,
                  { left: box.x, top: box.y, width: box.w, height: box.h, alignItems: side === 0 ? 'flex-start' : 'flex-end' },
                ]}>
                <View style={[styles.labelChip, sel && { borderColor: tint }]}>
                  <Text style={[styles.pinLabel, sel && { color: V2.ink }]} numberOfLines={1}>
                    {p.name}
                    {p.friends_here > 0 ? <Text style={{ color: tint }}>{`  ·  ${friendsLabel(p.friends_here)}`}</Text> : null}
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </Fragment>
        );
      })}

      {mePt && mePt.x >= 0 && mePt.y >= 0 && mePt.x <= width && mePt.y <= height ? <MeDot x={mePt.x} y={mePt.y} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pinWrap: { position: 'absolute', alignItems: 'center' },
  labelSlot: { position: 'absolute', justifyContent: 'center' },
  // mock 8 .lbl: a dark chip so a label stays legible over glows and footpaths
  labelChip: {
    maxWidth: '100%',
    height: LABEL_H,
    justifyContent: 'center',
    paddingHorizontal: LABEL_PAD_X,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'rgba(14,10,28,0.85)',
  },
  pinCore: { alignItems: 'center', justifyContent: 'flex-end' },
  // The pulse rings the pin's TIP — the venue's actual point.
  pulseAt: { position: 'absolute', bottom: -20, width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  pinFace: { position: 'absolute', top: 0, alignItems: 'center', justifyContent: 'center' },
  pinHole: { width: 7, height: 7, borderRadius: 4, backgroundColor: V2.bgDeep, opacity: 0.85 },
  pinCount: { color: V2.bgDeep, fontWeight: '900', fontVariant: ['tabular-nums'] },
  meWrap: { position: 'absolute', width: 40, height: 40, alignItems: 'center', justifyContent: 'center', zIndex: 6 },
  meHalo: { position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: '#ffb05a33' },
  meDot: {
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: V2.ember2,
    borderWidth: 2.5,
    borderColor: V2.ink,
    shadowColor: V2.ember2,
    shadowOpacity: 0.9,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  pinLabel: {
    color: V2.ink,
    fontSize: LABEL_FONT,
    fontWeight: '800',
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
