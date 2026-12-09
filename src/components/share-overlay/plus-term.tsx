import { forwardRef, useId } from 'react';
import { View } from 'react-native';
import Svg, { G, Rect, Text as SvgText } from 'react-native-svg';

import type { FlameRamp } from '@/lib/economy/flame-ramp';
import { dayKey, heatStep } from '@/lib/patterns';

import { inkPalette, OverlayDefs, OverlayHeader, OVERLAY_TEXT, OVERLAY_WIDTH, type Ink } from './ink';

// plus-term (share-overlays/plus-term--{light,dark,flame}.svg) — Philoi+ only. Your term as a
// transparent sticker: "58 days / locked in this term", the heatmap as transparent cells (filled
// days in the flame colour at your own quintile steps, empty days faint), and one line of your own
// numbers. Hours and days only: never rank, XP or anyone else.

export const PLUS_TERM_HEIGHT = 268;

/** Opacity of a filled cell per heat step (1–5); step 5 also takes the brightest colour. */
const STEP_OPACITY = [0, 0.35, 0.6, 0.85, 1, 1];
const CELL = 11;
const PITCH = 14;

export type PlusTermData = {
  termLabel: string;
  current: boolean;
  weeks: Date[][];
  daily: Map<string, number>;
  thresholds: number[];
  /** Days that count (inside the term and not in the future); others aren't drawn. */
  inRange: (d: Date) => boolean;
  daysActive: number;
  totalMinutes: number;
  longestRun: number;
  perWeek: number;
};

type Props = { ink: Ink; ramp: FlameRamp; data: PlusTermData };

export const PlusTermOverlay = forwardRef<View, Props>(function PlusTermOverlay({ ink, ramp, data }, ref) {
  const id = `pt${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const pal = inkPalette(ink, ramp, id);
  const cols = data.weeks.length;
  const x0 = (OVERLAY_WIDTH - (cols * PITCH - (PITCH - CELL))) / 2;
  const hours = Math.round(data.totalMinutes / 60);
  const line = [`${hours}h`, `${data.longestRun}-day run`, `${data.perWeek.toFixed(1)} days/wk`].join(' · ');

  return (
    <View ref={ref} collapsable={false} style={{ width: OVERLAY_WIDTH, height: PLUS_TERM_HEIGHT, backgroundColor: 'transparent' }}>
      <Svg width={OVERLAY_WIDTH} height={PLUS_TERM_HEIGHT} viewBox={`0 0 ${OVERLAY_WIDTH} ${PLUS_TERM_HEIGHT}`}>
        <OverlayDefs id={id} ramp={ramp} />
        <G filter={pal.shadow ? `url(#${id}-sh)` : undefined}>
          <OverlayHeader id={id} pal={pal} />
          <SvgText x={180} y={60} fontFamily={OVERLAY_TEXT.black} fontSize={12} fill={pal.accent} textAnchor="middle" letterSpacing={2.4}>
            {data.termLabel.toUpperCase()}
          </SvgText>
          <SvgText x={180} y={104} fontFamily={OVERLAY_TEXT.black} fontSize={44} fill={pal.hero} textAnchor="middle" letterSpacing={-1.2}>
            {`${data.daysActive} ${data.daysActive === 1 ? 'day' : 'days'}`}
          </SvgText>
          <SvgText x={180} y={126} fontFamily={OVERLAY_TEXT.bold} fontSize={14} fill={pal.ink} textAnchor="middle">
            {data.current ? 'locked in this term' : 'locked in'}
          </SvgText>

          {data.weeks.map((days, c) =>
            days.map((d, r) => {
              if (!data.inRange(d)) return null;
              const step = heatStep(data.daily.get(dayKey(d)) ?? 0, data.thresholds);
              const x = x0 + c * PITCH;
              const y = 142 + r * PITCH;
              return step === 0 ? (
                <Rect key={dayKey(d)} x={x} y={y} width={CELL} height={CELL} rx={2.5} fill={pal.empty} />
              ) : (
                <Rect
                  key={dayKey(d)}
                  x={x}
                  y={y}
                  width={CELL}
                  height={CELL}
                  rx={2.5}
                  fill={step === 5 ? pal.cellTop : pal.cell}
                  opacity={STEP_OPACITY[step]}
                />
              );
            })
          )}

          <SvgText x={180} y={258} fontFamily={OVERLAY_TEXT.bold} fontSize={13} fill={pal.inkAlpha(ink === 'dark' ? 0.72 : 0.82)} textAnchor="middle">
            {line}
          </SvgText>
        </G>
      </Svg>
    </View>
  );
});
