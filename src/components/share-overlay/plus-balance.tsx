import { forwardRef, useId } from 'react';
import { View } from 'react-native';
import Svg, { G, Rect, Text as SvgText } from 'react-native-svg';

import type { FlameRamp } from '@/lib/economy/flame-ramp';
import { splitPercents, type Split } from '@/lib/patterns';

import { inkPalette, OverlayDefs, OverlayHeader, OVERLAY_TEXT, OVERLAY_WIDTH, type Ink } from './ink';

// plus-balance (share-overlays/plus-balance--{light,dark,flame}.svg) — Philoi+ only. The term's
// study / training / other split as a transparent sticker: one big line ("64% study") and the
// split bar in INK at three strengths, so it reads on any photo and keeps colour off the shot.

export const PLUS_BALANCE_HEIGHT = 178;

const KEYS = ['study', 'training', 'other'] as const;
const NAMES = { study: 'Study', training: 'Training', other: 'Other' } as const;
/** Bar + label strength per part, as in the source SVG. */
const STRENGTH = { study: 1, training: 0.55, other: 0.25 } as const;
const LABEL_ALPHA = { light: { study: 1, training: 0.82, other: 0.62 }, dark: { study: 1, training: 0.72, other: 0.5 } } as const;

const BAR_X = 40;
const BAR_W = 280;
const GAP = 4;

export type PlusBalanceData = { termLabel: string; split: Split };

type Props = { ink: Ink; ramp: FlameRamp; data: PlusBalanceData };

export const PlusBalanceOverlay = forwardRef<View, Props>(function PlusBalanceOverlay({ ink, ramp, data }, ref) {
  const id = `pb${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const pal = inkPalette(ink, ramp, id);
  const pct = splitPercents(data.split);
  const parts = KEYS.filter((k) => data.split[k] > 0);
  const top = [...parts].sort((a, b) => data.split[b] - data.split[a])[0] ?? 'study';

  // Segment widths share the bar after the gaps; a tiny part keeps at least a dot.
  const room = BAR_W - GAP * Math.max(0, parts.length - 1);
  let x = BAR_X;
  const segs = parts.map((k) => {
    const w = Math.max(8, (data.split[k] / Math.max(1, data.split.total)) * room);
    const seg = { k, x, w };
    x += w + GAP;
    return seg;
  });
  const anchors: ('start' | 'middle' | 'end')[] =
    parts.length === 1 ? ['middle'] : parts.length === 2 ? ['start', 'end'] : ['start', 'middle', 'end'];
  const anchorX = { start: BAR_X, middle: OVERLAY_WIDTH / 2, end: BAR_X + BAR_W };
  const alphas = ink === 'dark' ? LABEL_ALPHA.dark : LABEL_ALPHA.light;

  return (
    <View ref={ref} collapsable={false} style={{ width: OVERLAY_WIDTH, height: PLUS_BALANCE_HEIGHT, backgroundColor: 'transparent' }}>
      <Svg width={OVERLAY_WIDTH} height={PLUS_BALANCE_HEIGHT} viewBox={`0 0 ${OVERLAY_WIDTH} ${PLUS_BALANCE_HEIGHT}`}>
        <OverlayDefs id={id} ramp={ramp} />
        <G filter={pal.shadow ? `url(#${id}-sh)` : undefined}>
          <OverlayHeader id={id} pal={pal} />
          <SvgText x={180} y={60} fontFamily={OVERLAY_TEXT.black} fontSize={12} fill={pal.accent} textAnchor="middle" letterSpacing={2.4}>
            {data.termLabel.toUpperCase()}
          </SvgText>
          <SvgText x={180} y={112} fontFamily={OVERLAY_TEXT.black} fontSize={46} fill={pal.hero} textAnchor="middle" letterSpacing={-1.2}>
            {`${pct[top]}% ${top}`}
          </SvgText>
          {segs.map((s) => (
            <Rect key={s.k} x={s.x} y={132} width={s.w} height={12} rx={s.w < 12 ? 4 : 6} fill={pal.ink} opacity={STRENGTH[s.k]} />
          ))}
          {parts.map((k, i) => (
            <SvgText
              key={k}
              x={anchorX[anchors[i]]}
              y={166}
              fontFamily={OVERLAY_TEXT.bold}
              fontSize={12.5}
              fill={pal.inkAlpha(alphas[k])}
              textAnchor={anchors[i]}>
              {`${NAMES[k]} ${pct[k]}%`}
            </SvgText>
          ))}
        </G>
      </Svg>
    </View>
  );
});
