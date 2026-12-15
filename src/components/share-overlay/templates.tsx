import { useId, type ReactNode } from 'react';
import Svg, { Circle, G, Rect, Text as SvgText } from 'react-native-svg';

import type { FlameRamp } from '@/lib/economy/flame-ramp';

import { fitLine, inkPalette, OverlayDefs, OverlayHeader, OverlayMark, OVERLAY_TEXT, OVERLAY_WIDTH, placeLine, type Ink, type InkPalette } from './ink';

// SHARE-1 · the activity templates (philoi-v2-redesign/share-overlays/*.svg), rebuilt in
// react-native-svg so they take live data. Every one is ink only on a transparent canvas: no card,
// no box, no glass. Coordinates are the source art's; a template whose bottom line is empty (the
// Location toggle off AND no time) closes up rather than leaving a gap.
//
// NEVER on a sticker: rank, tier, Board position, weight lifted, or any health metric beyond time /
// exercises / sets. Nothing about another person beyond what the mock shows (an opponent's handle +
// total on a win; initials of people who joined a room).
//
// `place` is the Location toggle (off by default every share, never persisted as on). Templates
// that print a fixed place ("The Turret", "Athletic Complex") take it through `place` too, so the
// toggle governs every place on every sticker.

export type LockinData = {
  /** "1h 42m" */
  time: string;
  /** "Studying · KP344" */
  label: string;
  /** "Wed 9:40pm"; null drops it. */
  when: string | null;
};

export type WorkoutData = {
  /** "Push day" / "Gym" — printed as the accent label. */
  title: string;
  time: string;
  exercises: number;
  sets: number;
  when: string | null;
};

export type ChallengeWinData = {
  /** "7-day focus duel" */
  title: string;
  /** The winner's own total: "12h 40m". */
  mine: string;
  /** The other side, as the mock shows it ("vs @maya · 9h 05m"): a handle with its @, or a first name. Null for a board win. */
  versus: { name: string; value: string | null } | null;
};

export type StreakData = { days: number };

export type RoomTogetherData = {
  time: string;
  /**
   * People who joined the session and whose profiles allow being shown. Initials only, never a
   * photo or a name; the caller is responsible for the privacy filter.
   */
  people: { initial: string }[];
  /** Everyone in the room (incl. the sharer), for "4 of us". */
  count: number;
};

type Base = { ink: Ink; ramp: FlameRamp; place?: string | null };

function useOverlayId(prefix: string): string {
  return `${prefix}${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}

/** The transparent SVG canvas every template draws into (shadow group for light / flame ink). */
function Canvas({ id, ramp, pal, width, height, children }: { id: string; ramp: FlameRamp; pal: InkPalette; width: number; height: number; children: ReactNode }) {
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <OverlayDefs id={id} ramp={ramp} />
      <G filter={pal.shadow ? `url(#${id}-sh)` : undefined}>{children}</G>
    </Svg>
  );
}

function T(props: {
  x: number;
  y: number;
  size: number;
  fill: string;
  weight?: 'black' | 'bold';
  anchor?: 'start' | 'middle' | 'end';
  spacing?: number;
  children: string;
}) {
  return (
    <SvgText
      x={props.x}
      y={props.y}
      fontFamily={props.weight === 'bold' ? OVERLAY_TEXT.bold : OVERLAY_TEXT.black}
      fontSize={props.size}
      fill={props.fill}
      textAnchor={props.anchor ?? 'middle'}
      letterSpacing={props.spacing ?? 0}>
      {props.children}
    </SvgText>
  );
}

/** A hero number sized to fit: `max` px, shrunk so `text` stays inside `room` px (Inter 900 ≈ .6em/char). */
function heroSize(text: string, max: number, room: number): number {
  return Math.max(24, Math.min(max, Math.floor(room / Math.max(1, text.length * 0.6))));
}

// ── lockin (360×196) ─────────────────────────────────────────────────────────────────────────────

export function lockinSize(data: LockinData, place?: string | null) {
  return { width: OVERLAY_WIDTH, height: placeLine(place, data.when) ? 196 : 170 };
}

export function LockinOverlay({ ink, ramp, place, data }: Base & { data: LockinData }) {
  const id = useOverlayId('li');
  const pal = inkPalette(ink, ramp, id);
  const { width, height } = lockinSize(data, place);
  const bottom = placeLine(place, data.when);
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={width} height={height}>
      <OverlayHeader id={id} pal={pal} />
      <T x={180} y={62} size={12} fill={pal.accent} spacing={2.4}>
        LOCKED IN
      </T>
      <T x={180} y={128} size={heroSize(data.time, 66, 340)} fill={pal.hero} spacing={-2}>
        {data.time}
      </T>
      <T x={180} y={160} size={18} fill={pal.ink} weight="bold">
        {fitLine(data.label, 32)}
      </T>
      {bottom ? (
        <T x={180} y={184} size={13} fill={pal.sub} weight="bold">
          {fitLine(bottom, 46)}
        </T>
      ) : null}
    </Canvas>
  );
}

// ── lockin-minimal (one line, 40 tall) ───────────────────────────────────────────────────────────

/** Width follows the line: the mark, the time, then "locked in · Library". */
function minimalLayout(data: LockinData, place?: string | null) {
  const time = data.time;
  // Inter 900 at 22px ≈ 12px a character (the mock's "1h 42m" ends at x≈118, its next word at 124);
  // Inter at 17px ≈ 9.6px. The place is cut short so the one line stays inside 360.
  const restX = Math.round(44 + time.length * 12 + 8);
  const room = Math.floor((OVERLAY_WIDTH - restX - 16) / 9.6) - 'locked in · '.length;
  const rest = placeLine('locked in', place ? fitLine(place, Math.max(6, room)) : null);
  const width = Math.min(OVERLAY_WIDTH, Math.round(restX + rest.length * 9.6 + 16));
  return { time, rest, restX, width };
}

export function lockinMinimalSize(data: LockinData, place?: string | null) {
  return { width: minimalLayout(data, place).width, height: 40 };
}

export function LockinMinimalOverlay({ ink, ramp, place, data }: Base & { data: LockinData }) {
  const id = useOverlayId('lm');
  const pal = inkPalette(ink, ramp, id);
  const { time, rest, restX, width } = minimalLayout(data, place);
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={width} height={40}>
      <OverlayMark id={id} x={14} y={8} scale={0.9166666666666666} />
      <T x={44} y={27} size={22} fill={pal.hero} anchor="start" spacing={-0.5}>
        {time}
      </T>
      <T x={restX} y={27} size={17} fill={pal.ink} anchor="start" weight="bold">
        {rest}
      </T>
    </Canvas>
  );
}

// ── lockin "Big time" (the streak layout, for a time) ────────────────────────────────────────────

export function lockinBigSize(data: LockinData, place?: string | null) {
  return { width: OVERLAY_WIDTH, height: placeLine(place, data.label) ? 214 : 192 };
}

export function LockinBigOverlay({ ink, ramp, place, data }: Base & { data: LockinData }) {
  const id = useOverlayId('lb');
  const pal = inkPalette(ink, ramp, id);
  const { width, height } = lockinBigSize(data, place);
  const bottom = placeLine(place, data.label);
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={width} height={height}>
      <OverlayMark id={id} x={160} y={0} scale={1.6666666666666667} />
      <T x={180} y={136} size={heroSize(data.time, 92, 344)} fill={pal.hero} spacing={-3}>
        {data.time}
      </T>
      <T x={180} y={166} size={14} fill={pal.ink} spacing={3}>
        LOCKED IN
      </T>
      {bottom ? (
        <T x={180} y={192} size={13} fill={pal.sub} weight="bold">
          {fitLine(bottom, 46)}
        </T>
      ) : null}
    </Canvas>
  );
}

// ── workout (360×186) — time / exercises / sets, never weight ────────────────────────────────────

export function workoutSize(data: WorkoutData, place?: string | null) {
  return { width: OVERLAY_WIDTH, height: placeLine(place, data.when) ? 186 : 160 };
}

export function WorkoutOverlay({ ink, ramp, place, data }: Base & { data: WorkoutData }) {
  const id = useOverlayId('wo');
  const pal = inkPalette(ink, ramp, id);
  const { width, height } = workoutSize(data, place);
  const bottom = placeLine(place, data.when);
  const cols: { x: number; value: string; label: string; hero: boolean }[] = [
    { x: 60, value: data.time, label: 'Time', hero: true },
    { x: 180, value: String(data.exercises), label: data.exercises === 1 ? 'Exercise' : 'Exercises', hero: false },
    { x: 300, value: String(data.sets), label: data.sets === 1 ? 'Set' : 'Sets', hero: false },
  ];
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={width} height={height}>
      <OverlayHeader id={id} pal={pal} />
      <T x={180} y={62} size={12} fill={pal.accent} spacing={2.4}>
        {fitLine(data.title.toUpperCase(), 28)}
      </T>
      {cols.map((c) => (
        <G key={c.label}>
          <T x={c.x} y={118} size={heroSize(c.value, 44, 112)} fill={c.hero ? pal.hero : pal.ink} spacing={-1}>
            {c.value}
          </T>
          <T x={c.x} y={140} size={12} fill={pal.sub} weight="bold" spacing={0.5}>
            {c.label}
          </T>
        </G>
      ))}
      {bottom ? (
        <T x={180} y={174} size={13} fill={pal.sub} weight="bold">
          {fitLine(bottom, 46)}
        </T>
      ) : null}
    </Canvas>
  );
}

// ── challenge-win (360×190) ──────────────────────────────────────────────────────────────────────

export function challengeWinSize(data: ChallengeWinData) {
  return { width: OVERLAY_WIDTH, height: data.versus ? 190 : 164 };
}

export function ChallengeWinOverlay({ ink, ramp, data }: Base & { data: ChallengeWinData }) {
  const id = useOverlayId('cw');
  const pal = inkPalette(ink, ramp, id);
  const { width, height } = challengeWinSize(data);
  const versus = data.versus ? [`vs ${data.versus.name}`, data.versus.value].filter(Boolean).join(' · ') : null;
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={width} height={height}>
      <OverlayHeader id={id} pal={pal} />
      <Rect x={150} y={40} width={60} height={22} rx={11} fill="none" stroke={pal.ink} strokeWidth={1.6} />
      <T x={180} y={56} size={11.5} fill={pal.ink} spacing={2}>
        WON
      </T>
      <T x={180} y={98} size={20} fill={pal.ink} weight="bold">
        {fitLine(data.title, 30)}
      </T>
      <T x={180} y={152} size={heroSize(data.mine, 54, 340)} fill={pal.hero} spacing={-1.5}>
        {data.mine}
      </T>
      {versus ? (
        <T x={180} y={178} size={13.5} fill={pal.sub} weight="bold">
          {fitLine(versus, 44)}
        </T>
      ) : null}
    </Canvas>
  );
}

// ── streak (360×200) ─────────────────────────────────────────────────────────────────────────────

export const STREAK_SIZE = { width: OVERLAY_WIDTH, height: 200 } as const;

export function StreakOverlay({ ink, ramp, data }: Base & { data: StreakData }) {
  const id = useOverlayId('sk');
  const pal = inkPalette(ink, ramp, id);
  const n = String(Math.max(0, data.days));
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={STREAK_SIZE.width} height={STREAK_SIZE.height}>
      <OverlayMark id={id} x={160} y={0} scale={1.6666666666666667} />
      <T x={180} y={140} size={heroSize(n, 112, 340)} fill={pal.hero} spacing={-4}>
        {n}
      </T>
      <T x={180} y={168} size={14} fill={pal.ink} spacing={3}>
        DAY STREAK
      </T>
      <T x={180} y={192} size={12} fill={pal.faint} weight="bold" spacing={1}>
        philoi
      </T>
    </Canvas>
  );
}

// ── room-together (360×198) ──────────────────────────────────────────────────────────────────────

/** The mock's avatar colours, in order. Fixed per slot: no colour says anything about a person. */
const AVATAR_FILLS = ['#FFB05A', '#B98BFF', '#6FE3B4', '#7CC4FF', '#FF8FA3', '#FFD166'];
const MAX_AVATARS = 6;

export const ROOM_TOGETHER_SIZE = { width: OVERLAY_WIDTH, height: 198 } as const;

export function RoomTogetherOverlay({ ink, ramp, place, data }: Base & { data: RoomTogetherData }) {
  const id = useOverlayId('rt');
  const pal = inkPalette(ink, ramp, id);
  const people = data.people.slice(0, MAX_AVATARS);
  const x0 = 180 - ((people.length - 1) * 28) / 2;
  const count = Math.max(data.count, people.length);
  const bottom = placeLine(count > 1 ? `${count} of us` : null, place);
  return (
    <Canvas id={id} ramp={ramp} pal={pal} width={ROOM_TOGETHER_SIZE.width} height={ROOM_TOGETHER_SIZE.height}>
      <OverlayHeader id={id} pal={pal} />
      <T x={180} y={62} size={12} fill={pal.accent} spacing={2.4}>
        LOCKED IN TOGETHER
      </T>
      <T x={180} y={122} size={heroSize(data.time, 56, 340)} fill={pal.hero} spacing={-1.5}>
        {data.time}
      </T>
      {people.map((p, i) => (
        <G key={i}>
          <Circle cx={x0 + i * 28} cy={150} r={13} fill={AVATAR_FILLS[i % AVATAR_FILLS.length]} stroke={pal.ink} strokeWidth={2} />
          <T x={x0 + i * 28} y={155} size={12} fill="#140E22">
            {(p.initial || '·').slice(0, 1).toUpperCase()}
          </T>
        </G>
      ))}
      {bottom ? (
        <T x={180} y={186} size={13.5} fill={pal.sub} weight="bold">
          {fitLine(bottom, 44)}
        </T>
      ) : null}
    </Canvas>
  );
}
