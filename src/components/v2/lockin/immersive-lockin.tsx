import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { V2 } from '@/components/v2/tokens';
import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { fetchMyPresence, fetchPlaceLiveCounts } from '@/lib/api/presence';
import { formatDurationClock } from '@/lib/format';
import { LOCK_IN_PASS_XP_PER_HOUR } from '@/lib/economy/forge-pass';

// v2 · Active lock-in (agent 09, PHILOI_v2_DIRECTION §6 "Active lock-in"). PURE PRESENTATION.
//
// ── There is no clock in this file ──
// `elapsedSeconds` is the parent's useElapsedSeconds(activeSession): credited seconds (paused time
// excluded, frozen while paused) recomputed from the session's own timestamps. This component never
// calls Date.now(), never sets an interval, and never stores a running count. Pause / Stop are the
// parent's handlers. The XP ticker and the "+25" focus target are both pure functions of that one
// number, so they can't drift from it either.
//
// "+25" is a display-only focus target (a ring around the flame). It does not change what the server
// credits: there is no planned-duration field on a lock-in to extend.

const RING = 248;
const FLAME = 132;
const MIN_SESSION_FOR_XP_S = 5 * 60; // the Pass base rate only pays 5-minute+ lock-ins

/** Shown as "≈ N XP". The Done screen shows the ledger row; this is copy only (see forge-pass.ts). */
export function projectedXp(elapsedSeconds: number): number {
  if (elapsedSeconds < MIN_SESSION_FOR_XP_S) return 0;
  return Math.floor((elapsedSeconds / 3600) * LOCK_IN_PASS_XP_PER_HOUR);
}

/** The first 25-minute block boundary at or past `elapsed`, plus however many +25s were added. */
export function focusTargetSeconds(elapsedSeconds: number, extraBlocks: number): number {
  const base = Math.max(1, Math.ceil((elapsedSeconds + 1) / 1500)) * 1500;
  return base + extraBlocks * 1500;
}

export type ImmersiveLockInProps = {
  elapsedSeconds: number;
  paused: boolean;
  busy: boolean;
  stopping: boolean;
  sessionLabel: string;
  sessionDetail?: string | null;
  circleName?: string | null;
  keepAwake: boolean;
  focusNudgeOn?: boolean;
  userId: string | null;
  photoCount: number;
  onPauseToggle: () => void;
  onStop: () => void;
  onMinimize: () => void;
  onCamera: () => void;
  /** Cheer tally + "locked in with you" cluster. The parent's existing components, reused. */
  cheers?: ReactNode;
  error?: string | null;
};

export function ImmersiveLockIn(p: ImmersiveLockInProps) {
  const [extraBlocks, setExtraBlocks] = useState(0);
  const place = useMyPlaceName(p.userId);

  const target = focusTargetSeconds(p.elapsedSeconds, extraBlocks);
  const progress = Math.min(1, p.elapsedSeconds / target);
  const xp = projectedXp(p.elapsedSeconds);

  return (
    <View style={styles.root}>
      {/* TOP: session type, location, minimize */}
      <View style={styles.top}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>{p.paused ? 'Paused' : 'Locked in'}</Text>
          <Text style={styles.session} numberOfLines={1}>
            {p.sessionLabel}
            {p.sessionDetail ? ` · ${p.sessionDetail}` : ''}
          </Text>
          <View style={styles.metaRow}>
            <Ionicons name="location" size={12} color={V2.dim} />
            <Text style={styles.meta} numberOfLines={1}>
              {place ?? 'On campus'}
              {p.circleName ? ` · ${p.circleName}` : ''}
            </Text>
          </View>
        </View>
        <Pressable onPress={p.onMinimize} hitSlop={12} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Minimize lock-in">
          <Ionicons name="chevron-down" size={20} color={V2.dim} />
        </Pressable>
      </View>

      {/* STAGE: flare rings + flame + focus ring + timer */}
      <View style={styles.stage}>
        <View style={styles.ringBox}>
          <FlareRings active={!p.paused} />
          <FocusRing progress={progress} paused={p.paused} />
          <Svg width={FLAME} height={FLAME} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`} style={{ opacity: p.paused ? 0.45 : 1 }}>
            <Defs>
              <LinearGradient id="v2flame" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={V2.gold} />
                <Stop offset="1" stopColor={V2.ember} />
              </LinearGradient>
            </Defs>
            <Path d={FLAME_PATH} fill="url(#v2flame)" />
          </Svg>
        </View>

        <Text style={[styles.timer, p.paused && styles.timerPaused]} accessibilityLabel={`Elapsed ${formatDurationClock(p.elapsedSeconds)}`}>
          {formatDurationClock(p.elapsedSeconds)}
        </Text>
        <Text style={styles.targetLine}>
          {p.paused
            ? "Clock's stopped. Paused time doesn't count."
            : `Focus block · ${Math.round(target / 60)} min`}
        </Text>

        <View style={styles.statRow}>
          <View style={styles.statPill}>
            <Ionicons name="sparkles" size={13} color={V2.gold} />
            <Text style={styles.statValue}>{xp > 0 ? `≈ ${xp.toLocaleString()} XP` : 'XP from 5 min'}</Text>
          </View>
          {p.keepAwake ? (
            <View style={styles.statPill} accessibilityLabel="Screen stays awake">
              <Ionicons name="sunny" size={13} color={V2.ember2} />
              <Text style={styles.statDim}>Awake</Text>
            </View>
          ) : null}
          {p.focusNudgeOn ? (
            <View style={styles.statPill}>
              <Ionicons name="shield-checkmark" size={13} color={V2.legend} />
              <Text style={styles.statDim}>Nudge on</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.cheers}>{p.cheers}</View>
      </View>

      {/* FOOTER: camera · pause · +25 · stop */}
      <View style={styles.footer}>
        {p.error ? <Text style={styles.error}>{p.error}</Text> : null}
        <View style={styles.actions}>
          <RoundBtn icon="camera" label="Take a photo" onPress={p.onCamera} badge={p.photoCount || undefined} />
          <RoundBtn
            icon={p.paused ? 'play' : 'pause'}
            label={p.paused ? 'Resume lock-in' : 'Pause lock-in'}
            onPress={p.onPauseToggle}
            disabled={p.busy || p.stopping}
            emphasis={p.paused}
          />
          <Pressable
            onPress={() => setExtraBlocks((n) => Math.min(n + 1, 12))}
            disabled={p.paused}
            style={[styles.plus, p.paused && { opacity: 0.4 }]}
            accessibilityRole="button"
            accessibilityLabel="Add 25 minutes to your focus block">
            <Text style={styles.plusText}>+25</Text>
          </Pressable>
          <Pressable
            onPress={p.onStop}
            disabled={p.stopping}
            style={styles.stop}
            accessibilityRole="button"
            accessibilityLabel="End lock-in">
            <Text style={styles.stopText}>{p.stopping ? 'Ending…' : 'End'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

/** The caller's live venue name, if they're checked in (0308). Read-only, never writes presence. */
function useMyPlaceName(userId: string | null): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!userId) return;
    let alive = true; // per-effect flag, not a component-lifetime ref (deps-change cleanup gotcha)
    (async () => {
      try {
        const me = await fetchMyPresence(userId);
        if (!me?.place_id) return;
        const places = await fetchPlaceLiveCounts();
        const hit = places.find((x) => x.place_id === me.place_id);
        if (alive && hit) setName(hit.name);
      } catch {
        // No venue is a fine answer; the line reads "On campus".
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId]);
  return name;
}

function FlareRings({ active }: { active: boolean }) {
  const reduce = useReduceMotion();
  const a = useSharedValue(0);
  const b = useSharedValue(0);
  useEffect(() => {
    if (!active || reduce) {
      cancelAnimation(a);
      cancelAnimation(b);
      a.value = withTiming(0, { duration: 300 });
      b.value = withTiming(0, { duration: 300 });
      return;
    }
    const loop = withRepeat(withTiming(1, { duration: 2400, easing: Easing.out(Easing.quad) }), -1, false);
    a.value = 0;
    b.value = 0;
    a.value = loop;
    b.value = withDelay(1200, withRepeat(withTiming(1, { duration: 2400, easing: Easing.out(Easing.quad) }), -1, false));
    return () => {
      cancelAnimation(a);
      cancelAnimation(b);
    };
  }, [active, reduce, a, b]);

  const sa = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - a.value), transform: [{ scale: 0.55 + a.value * 0.5 }] }));
  const sb = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - b.value), transform: [{ scale: 0.55 + b.value * 0.5 }] }));
  return (
    <>
      <View pointerEvents="none" style={[styles.glow, !active && { opacity: 0.25 }]} />
      <Animated.View pointerEvents="none" style={[styles.flare, sa]} />
      <Animated.View pointerEvents="none" style={[styles.flare, sb]} />
    </>
  );
}

function FocusRing({ progress, paused }: { progress: number; paused: boolean }) {
  const r = RING / 2 - 6;
  const c = 2 * Math.PI * r;
  return (
    <Svg width={RING} height={RING} style={StyleSheet.absoluteFill}>
      <Circle cx={RING / 2} cy={RING / 2} r={r} stroke={V2.line} strokeWidth={3} fill="none" />
      <Circle
        cx={RING / 2}
        cy={RING / 2}
        r={r}
        stroke={paused ? V2.dim : V2.ember}
        strokeWidth={3}
        strokeLinecap="round"
        fill="none"
        strokeDasharray={`${c} ${c}`}
        strokeDashoffset={c * (1 - progress)}
        transform={`rotate(-90 ${RING / 2} ${RING / 2})`}
      />
    </Svg>
  );
}

function RoundBtn({
  icon,
  label,
  onPress,
  disabled,
  emphasis,
  badge,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  emphasis?: boolean;
  badge?: number;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.round, emphasis && styles.roundOn, disabled && { opacity: 0.45 }]}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <Ionicons name={icon} size={20} color={emphasis ? V2.ctaInk : V2.ink} />
      {badge ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bgDeep, paddingHorizontal: 20 },
  top: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: 12, gap: 12 },
  kicker: { color: V2.ember2, fontSize: 10.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  session: { color: V2.ink, fontSize: 18, fontWeight: '800', marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  meta: { color: V2.dim, fontSize: 12.5, fontWeight: '600' },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  ringBox: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  glow: {
    position: 'absolute',
    width: RING * 0.7,
    height: RING * 0.7,
    borderRadius: RING,
    backgroundColor: 'rgba(255,122,47,0.16)',
  },
  flare: {
    position: 'absolute',
    width: RING,
    height: RING,
    borderRadius: RING,
    borderWidth: 2,
    borderColor: V2.ember2,
  },
  timer: {
    color: V2.ink,
    fontSize: 64,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
    marginTop: 18,
  },
  timerPaused: { color: V2.dim },
  targetLine: { color: V2.dim, fontSize: 13, fontWeight: '600', marginTop: 2, textAlign: 'center' },
  statRow: { flexDirection: 'row', gap: 8, marginTop: 16, flexWrap: 'wrap', justifyContent: 'center' },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
  },
  statValue: { color: V2.gold, fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statDim: { color: V2.dim, fontSize: 12.5, fontWeight: '700' },
  cheers: { marginTop: 16, alignItems: 'center', gap: 8 },
  footer: { paddingBottom: 16, gap: 10 },
  error: { color: '#ff8a8a', fontSize: 13, textAlign: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  round: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundOn: { backgroundColor: V2.ember, borderColor: V2.ember },
  plus: {
    height: 54,
    paddingHorizontal: 16,
    borderRadius: 27,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusText: { color: V2.ink, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  stop: {
    flex: 1,
    maxWidth: 150,
    height: 54,
    borderRadius: 27,
    backgroundColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: V2.ember,
    shadowOpacity: 0.4,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  stopText: { color: V2.ctaInk, fontSize: 16, fontWeight: '800' },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { color: V2.ctaInk, fontSize: 10, fontWeight: '800' },
});
