import { forwardRef } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';

import type { FlameRamp } from '@/lib/economy/flame-ramp';

import type { Ink } from './ink';
import { PLUS_BALANCE_HEIGHT, PlusBalanceOverlay, type PlusBalanceData } from './plus-balance';
import { PLUS_TERM_HEIGHT, PlusTermOverlay, type PlusTermData } from './plus-term';
import {
  challengeWinSize,
  ChallengeWinOverlay,
  LockinBigOverlay,
  lockinBigSize,
  LockinMinimalOverlay,
  lockinMinimalSize,
  LockinOverlay,
  lockinSize,
  ROOM_TOGETHER_SIZE,
  RoomTogetherOverlay,
  STREAK_SIZE,
  StreakOverlay,
  WorkoutOverlay,
  workoutSize,
  type ChallengeWinData,
  type LockinData,
  type RoomTogetherData,
  type StreakData,
  type WorkoutData,
} from './templates';
import { OVERLAY_WIDTH } from './ink';

// SHARE-1 · <Overlay template ink ramp data place />. One component for every share sticker: a
// transparent canvas sized to its content, photographed through captureSticker (PNG keeps alpha)
// at 1080px wide. The template is a discriminated union, so `data` is checked against it.

export type OverlaySpec =
  | { template: 'lockin'; data: LockinData }
  | { template: 'lockin-minimal'; data: LockinData }
  | { template: 'lockin-big'; data: LockinData }
  | { template: 'workout'; data: WorkoutData }
  | { template: 'challenge-win'; data: ChallengeWinData }
  | { template: 'streak'; data: StreakData }
  | { template: 'room-together'; data: RoomTogetherData }
  | { template: 'plus-term'; data: PlusTermData }
  | { template: 'plus-balance'; data: PlusBalanceData };

export type OverlayTemplate = OverlaySpec['template'];

/** Philoi+ templates: the composer only offers them when usePhiloiPlus() says so. */
export const PLUS_TEMPLATES: readonly OverlayTemplate[] = ['plus-term', 'plus-balance'];

/** Templates whose lines can carry a place — the Location toggle only shows for these. */
export const PLACE_TEMPLATES: readonly OverlayTemplate[] = ['lockin', 'lockin-minimal', 'lockin-big', 'workout', 'room-together'];

export type OverlayProps = OverlaySpec & {
  ink: Ink;
  ramp: FlameRamp;
  /** The Location toggle's place NAME. Null/undefined = off (the default every share). */
  place?: string | null;
  onLayout?: (e: LayoutChangeEvent) => void;
};

/** The canvas size in layout points (360 wide for most; the minimal line is narrower). */
export function overlaySize(spec: OverlaySpec, place?: string | null): { width: number; height: number } {
  switch (spec.template) {
    case 'lockin':
      return lockinSize(spec.data, place);
    case 'lockin-minimal':
      return lockinMinimalSize(spec.data, place);
    case 'lockin-big':
      return lockinBigSize(spec.data, place);
    case 'workout':
      return workoutSize(spec.data, place);
    case 'challenge-win':
      return challengeWinSize(spec.data);
    case 'streak':
      return STREAK_SIZE;
    case 'room-together':
      return ROOM_TOGETHER_SIZE;
    case 'plus-term':
      return { width: OVERLAY_WIDTH, height: PLUS_TERM_HEIGHT };
    case 'plus-balance':
      return { width: OVERLAY_WIDTH, height: PLUS_BALANCE_HEIGHT };
  }
}

function Body(props: OverlayProps) {
  const { ink, ramp } = props;
  const place = PLACE_TEMPLATES.includes(props.template) ? props.place ?? null : null;
  switch (props.template) {
    case 'lockin':
      return <LockinOverlay ink={ink} ramp={ramp} place={place} data={props.data} />;
    case 'lockin-minimal':
      return <LockinMinimalOverlay ink={ink} ramp={ramp} place={place} data={props.data} />;
    case 'lockin-big':
      return <LockinBigOverlay ink={ink} ramp={ramp} place={place} data={props.data} />;
    case 'workout':
      return <WorkoutOverlay ink={ink} ramp={ramp} place={place} data={props.data} />;
    case 'challenge-win':
      return <ChallengeWinOverlay ink={ink} ramp={ramp} data={props.data} />;
    case 'streak':
      return <StreakOverlay ink={ink} ramp={ramp} data={props.data} />;
    case 'room-together':
      return <RoomTogetherOverlay ink={ink} ramp={ramp} place={place} data={props.data} />;
    case 'plus-term':
      return <PlusTermOverlay ink={ink} ramp={ramp} data={props.data} />;
    case 'plus-balance':
      return <PlusBalanceOverlay ink={ink} ramp={ramp} data={props.data} />;
  }
}

/**
 * The capture root: transparent, no opaque parent, collapsable={false} so Android keeps a real
 * native view to photograph.
 */
export const Overlay = forwardRef<View, OverlayProps>(function Overlay(props, ref) {
  const size = overlaySize(props, PLACE_TEMPLATES.includes(props.template) ? props.place : null);
  return (
    <View ref={ref} collapsable={false} onLayout={props.onLayout} style={{ width: size.width, height: size.height, backgroundColor: 'transparent' }}>
      <Body {...props} />
    </View>
  );
});
