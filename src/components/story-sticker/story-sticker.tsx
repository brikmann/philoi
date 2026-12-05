import { LinearGradient } from 'expo-linear-gradient';
import { forwardRef, useId } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, G, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';

import { PatronCrestTile } from '@/components/patron/patron-crest-tile';
import { campfireUrl } from '@/lib/api/discover';
import { epicLockup } from '@/lib/api/patrons';
import { FLAME_MIRROR_TRANSFORM, FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { IconText, type IconName } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { mix } from '@/lib/economy/colour';
import type { FlameRamp } from '@/lib/economy/flame-ramp';
import type { StickerExercise, StickerModel } from '@/lib/story-sticker/data';
import type { StickerPrefs } from '@/lib/story-sticker/prefs';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// THE STORY SHARE STICKER (mocks 279 + done_sticker_flame_tint, the Strava mechanic).
//
// A single card on an otherwise TRANSPARENT canvas, photographed to PNG and dropped onto the
// person's own photo in Instagram Stories. Every share is an ad carrying the watermark, who shared
// it, and what they did.
//
// ONE LAYOUT FOR EVERYONE (FIX-K). The skeleton never moves: PHILOI watermark top-left, identity,
// the clock + what for, +XP, the opt-in stat row. The only thing that varies is the light the card
// sits in — a Philoi+ flame or flare faintly tints the glass, its border and a top-edge glow, and
// the accents (watermark flame, "what", XP) follow the same ramp. The ink never changes, which is
// the contrast guarantee. No cosmetic backdrop and no rank: both were retired with the economy.
//
// No backdrop blur: there is nothing behind a transparent canvas to blur at capture time, and
// Instagram composites the PNG later. The glass is the fill alone. Nothing animates, so the preview
// and the captured PNG are the same pixels.
// ══════════════════════════════════════════════════════════════════════════════════════════════

/** Layout width in points. Exported at 1080px (share.ts), so ~3x — crisp at any pinch. */
export const STICKER_WIDTH = 360;

const GOLD = '#FFD166';
const MUTED = '#C9BFE6';
const DIM = '#8A80A8';
const INK = '#F4F0FF';
/** The workout list's cap — past this the card stops being a sticker and becomes a log. */
const MAX_EXERCISE_ROWS = 5;

const TWILIGHT = '#100B1A';
/**
 * How far the flame's mid stop is pulled toward twilight for the glass. The spec started at 0.80;
 * the palest catalog flame (Neutron Starfire) then put DIM ink at 3.1:1. 0.93 is the lowest value
 * where every flame and flare keeps every ink colour at 4.5:1 or better (DIM 4.59:1 worst case), so
 * it applies to everyone rather than special-casing one flame.
 */
const TINT_TOWARD_TWILIGHT = 0.93;

/** "#RRGGBB" + alpha -> "rgba(r,g,b,a)". */
function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** The glass for a ramp. Null = the stock flame / free tier: the generic glass, no glow. */
export function stickerTint(ramp: FlameRamp | null): { bg: string; border: string; glow: [string, string] | null } {
  if (!ramp) return { bg: 'rgba(16,11,26,0.62)', border: 'rgba(255,255,255,0.14)', glow: null };
  return {
    bg: withAlpha(mix(ramp.mid, TWILIGHT, TINT_TOWARD_TWILIGHT), 0.66),
    border: withAlpha(ramp.mid, 0.35),
    glow: [withAlpha(ramp.mid, 0.18), withAlpha(ramp.mid, 0)],
  };
}

export type StickerSkin = {
  /** The live flame colourway (a flare overrides the flame). Null = the stock flame: generic glass. */
  flameRamp: FlameRamp | null;
};

type Props = {
  model: StickerModel;
  prefs: Pick<StickerPrefs, 'showStreak' | 'showCampus' | 'showExercises'>;
  skin: StickerSkin;
  onLayout?: (e: LayoutChangeEvent) => void;
};

export const StorySticker = forwardRef<View, Props>(function StorySticker({ model, prefs, skin, onLayout }, ref) {
  const ramp = skin.flameRamp;
  const tint = stickerTint(ramp);

  // Accent: the brand ember unless a flame/flare is worn, then that fire's colours (mock 280 panel 2).
  const xpColour = ramp ? mix(ramp.core, '#FFFFFF', 0.25) : GOLD;
  const heroAccent = ramp ? mix(ramp.mid, '#FFFFFF', 0.3) : '#FFB05A';

  type Stat = { key: string; value: string; label: string; icon?: IconName };
  const stats: (Stat | null)[] = [
    prefs.showStreak && model.streakDays > 0 ? { key: 'streak', value: String(model.streakDays), label: 'DAY STREAK', icon: 'streak' } : null,
    prefs.showCampus && model.campus ? { key: 'campus', value: model.campus.value, label: model.campus.label } : null,
  ];
  const statRow = stats.filter((s): s is Stat => s !== null);

  const what = [model.goalLabel, model.disciplineLine].filter(Boolean).join(' · ');
  const exercises = prefs.showExercises ? model.exercises : [];
  const exerciseRows = pickExerciseRows(exercises);
  const prCount = exercises.filter((e) => e.isPr).length;

  return (
    // The capture root: transparent, no opaque parent, collapsable={false} so Android keeps a real
    // native view to photograph.
    <View ref={ref} collapsable={false} style={styles.root} onLayout={onLayout}>
      <View style={[styles.card, { backgroundColor: tint.bg, borderColor: tint.border }]}>
        {tint.glow ? (
          <LinearGradient pointerEvents="none" colors={tint.glow} style={styles.glow} />
        ) : null}

        <View style={styles.top}>
          <StickerFlame ramp={ramp} />
          <Text style={styles.wordmark}>PHILOI</Text>
        </View>

        {model.handle || model.patron ? (
          <View style={styles.identity}>
            <View style={styles.who}>
              {model.handle ? <Text style={styles.handle}>@{model.handle}</Text> : null}
              {model.patron?.key ? <PatronCrestTile patronKey={model.patron.key} name={model.patron.name} size={17} /> : null}
            </View>
            {/* Phase 9 · the epic lockup on its own line under the name — "Heracles of Kinesiology" — where
                the seed's longest program ("Geography & Environmental Management") fits whole. */}
            {model.patron ? (
              <Text style={styles.program} numberOfLines={1}>
                {epicLockup(model.patron.name, model.patron.program)}
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.hero}>
          <Text style={styles.clock}>{model.clock}</Text>
          <Text style={styles.lockedIn}>locked in</Text>
        </View>
        <Text style={[styles.what, { color: heroAccent }]} numberOfLines={1}>
          {what}
        </Text>

        {exerciseRows.length > 0 ? (
          <View style={styles.workout}>
            <View style={styles.workoutHead}>
              <Text style={styles.workoutLabel}>WORKOUT</Text>
              {prCount > 0 ? (
                <Text style={styles.newPrs}>
                  {prCount} NEW PR{prCount === 1 ? '' : 'S'}
                </Text>
              ) : null}
            </View>
            {exerciseRows.map((e, i) => (
              <View key={`${e.name}-${i}`} style={[styles.exRow, i > 0 && styles.exRowRule]}>
                <Text style={styles.exName} numberOfLines={1}>
                  {e.name}
                </Text>
                {e.isPr ? <PrTag /> : null}
                <Text style={styles.exTop} numberOfLines={1}>
                  <Text style={styles.exSets}>{e.sets} sets · </Text>
                  {e.topSet}
                </Text>
              </View>
            ))}
            {exercises.length > exerciseRows.length ? (
              <Text style={styles.exMore}>+{exercises.length - exerciseRows.length} more</Text>
            ) : null}
          </View>
        ) : null}

        <Text style={[styles.xp, { color: xpColour }]}>+{model.xpEarned.toLocaleString()} XP</Text>

        {statRow.length > 0 ? (
          <View style={styles.stats}>
            {statRow.map((s) => (
              <View key={s.key} style={styles.stat}>
                {s.icon ? (
                  <IconText icon={s.icon} iconColor={heroAccent} style={styles.statValue}>
                    {s.value}
                  </IconText>
                ) : (
                  <Text style={styles.statValue}>{s.value}</Text>
                )}
                <Text style={styles.statLabel}>{s.label}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* SOUVENIRS §2 · the funnel: every lock-in sticker someone posts carries where to find them. */}
        {model.handle ? <Text style={styles.funnel}>{campfireUrl(model.handle)}</Text> : null}
      </View>
    </View>
  );
});

/**
 * At most MAX_EXERCISE_ROWS, in the order they were done — but a PR always makes the cut, since the
 * PR is the reason to show the list at all. Everything left over is "+N more".
 */
function pickExerciseRows(all: StickerExercise[]): StickerExercise[] {
  if (all.length <= MAX_EXERCISE_ROWS) return all;
  const keep = new Set<number>();
  all.forEach((e, i) => {
    if (e.isPr && keep.size < MAX_EXERCISE_ROWS) keep.add(i);
  });
  all.forEach((_, i) => {
    if (keep.size < MAX_EXERCISE_ROWS) keep.add(i);
  });
  return all.filter((_, i) => keep.has(i));
}

/** The gold PR flag — the one loud chip on the card. */
function PrTag() {
  return (
    <LinearGradient colors={['#FFE29A', '#FFC24D']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.prTag}>
      <Text style={styles.prTagText}>PR</Text>
    </LinearGradient>
  );
}

/** The watermark flame — the brand mark, in the worn fire's colours when one is equipped. */
function StickerFlame({ ramp }: { ramp: FlameRamp | null }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const grad = `sf${uid}`;
  const stops = ramp ? [ramp.outer, ramp.mid, ramp.core] : ['#E0612C', '#F2A33C', '#FFD27A'];
  return (
    <Svg width={20} height={22} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
      <Defs>
        <SvgGradient id={grad} x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={stops[0]} />
          <Stop offset="0.55" stopColor={stops[1]} />
          <Stop offset="1" stopColor={stops[2]} />
        </SvgGradient>
      </Defs>
      <G transform={FLAME_MIRROR_TRANSFORM}>
        <Path d={FLAME_PATH} fill={`url(#${grad})`} />
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: {
    width: STICKER_WIDTH,
    backgroundColor: 'transparent',
  },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 16,
  },
  /** The flame's light falling on the top edge — ~46pt, under everything, never touchable. */
  glow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 46,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 13,
  },
  wordmark: {
    fontFamily: Fonts.black,
    fontSize: 13,
    letterSpacing: 2,
    color: INK,
  },
  identity: {
    marginBottom: 12,
  },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  handle: {
    fontFamily: Fonts.black,
    fontSize: 14.5,
    color: INK,
  },
  program: {
    marginTop: 2,
    fontFamily: Fonts.bodySemiBold,
    fontSize: 11.5,
    color: DIM,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 3,
  },
  clock: {
    fontFamily: Fonts.black,
    fontSize: 42,
    lineHeight: 46,
    letterSpacing: -1,
    color: INK,
    fontVariant: ['tabular-nums'],
  },
  lockedIn: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: MUTED,
  },
  what: {
    fontFamily: Fonts.black,
    fontSize: 12,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  workout: {
    marginTop: 12,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingTop: 8,
    paddingBottom: 6,
  },
  workoutHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 3,
  },
  workoutLabel: {
    fontFamily: Fonts.black,
    fontSize: 9,
    letterSpacing: 1.2,
    color: MUTED,
  },
  newPrs: {
    fontFamily: Fonts.black,
    fontSize: 9.5,
    letterSpacing: 1,
    color: GOLD,
  },
  exRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
  },
  exRowRule: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  exName: {
    flexShrink: 1,
    fontFamily: Fonts.bodyBold,
    fontSize: 12.5,
    color: INK,
  },
  exTop: {
    marginLeft: 'auto',
    fontFamily: Fonts.bodyBold,
    fontSize: 12,
    color: INK,
    fontVariant: ['tabular-nums'],
  },
  exSets: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 11,
    color: MUTED,
  },
  exMore: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 10.5,
    color: MUTED,
    paddingTop: 2,
    paddingBottom: 2,
  },
  prTag: {
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
  },
  prTagText: {
    fontFamily: Fonts.black,
    fontSize: 8.5,
    letterSpacing: 1,
    color: '#2A1D0C',
  },
  xp: {
    marginTop: 14,
    fontFamily: Fonts.black,
    fontSize: 15.5,
  },
  funnel: { marginTop: 12, textAlign: 'center', fontFamily: Fonts.bodyBold, fontSize: 11, letterSpacing: 0.4, color: MUTED },
  stats: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 13,
  },
  stat: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  statValue: {
    fontFamily: Fonts.black,
    fontSize: 15.5,
    color: INK,
  },
  statLabel: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 9.5,
    letterSpacing: 0.3,
    color: MUTED,
    marginTop: 1,
  },
});
