import { Defs, FeDropShadow, Filter, G, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';

import { Fonts } from '@/constants/theme';
import type { FlameRamp } from '@/lib/economy/flame-ramp';

// SHARE OVERLAYS — the shared ink of every transparent sticker (SHARE_OVERLAYS.html,
// philoi-v2-redesign/share-overlays/*.svg; SHARE-1 owns the full system, this is the part PLUS-1's
// plus-term / plus-balance templates need, shaped so SHARE-1's <Overlay> can adopt it as is).
//
// A share is a transparent sticker on the student's own photo: no card, no box, no backdrop.
//   light  white ink with a soft shadow (the default)
//   dark   twilight #140E22 ink, no shadow (for bright photos)
//   flame  white ink, the big number filled with the equipped flame's gradient
// The equipped flame tints the accent label and the little flame mark in every ink.

export type Ink = 'light' | 'dark' | 'flame';
export const INKS: { key: Ink; label: string }[] = [
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
  { key: 'flame', label: 'Flame' },
];

const TWILIGHT = '#140E22';

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${c(ar, br)}${c(ag, bg)}${c(ab, bb)}`;
}

export type InkPalette = {
  /** Main ink (big words, filled bars). */
  ink: string;
  /** rgba of the ink at an alpha, for secondary lines. */
  inkAlpha: (a: number) => string;
  /** The accent label colour (term name); 'url(#…)' for flame ink. */
  accent: string;
  /** The big number's fill; the flame gradient for flame ink. */
  hero: string;
  /** Heat cells: the filled colour (a gradient url for flame ink), and the colour of the brightest step. */
  cell: string;
  cellTop: string;
  /** An empty day / empty track. */
  empty: string;
  /** Secondary lines (place · time, stat labels): .82 white / .72 twilight, as in the source SVGs. */
  sub: string;
  /** The faintest line (the streak's "philoi"): .62 white / .5 twilight. */
  faint: string;
  shadow: boolean;
};

/** Ids are per-instance so a preview and its off-screen export never share gradient defs. */
export function inkPalette(ink: Ink, ramp: FlameRamp, id: string): InkPalette {
  const gradient = `url(#${id}-fl)`;
  if (ink === 'dark') {
    const deep = mixHex(ramp.outer, TWILIGHT, 0.22);
    return {
      ink: TWILIGHT,
      inkAlpha: (a) => `rgba(20,14,34,${a})`,
      accent: deep,
      hero: TWILIGHT,
      cell: deep,
      cellTop: deep,
      empty: 'rgba(20,14,34,0.14)',
      sub: 'rgba(20,14,34,0.72)',
      faint: 'rgba(20,14,34,0.5)',
      shadow: false,
    };
  }
  return {
    ink: '#FFFFFF',
    inkAlpha: (a) => `rgba(255,255,255,${a})`,
    accent: ink === 'flame' ? gradient : ramp.mid,
    hero: ink === 'flame' ? gradient : '#FFFFFF',
    cell: ink === 'flame' ? gradient : ramp.mid,
    cellTop: ink === 'flame' ? gradient : ramp.core,
    empty: 'rgba(255,255,255,0.18)',
    sub: 'rgba(255,255,255,0.82)',
    faint: 'rgba(255,255,255,0.62)',
    shadow: true,
  };
}

/** Gradient + shadow defs every template uses: `${id}-mark` (flame mark), `${id}-fl` (ink), `${id}-sh`. */
export function OverlayDefs({ id, ramp }: { id: string; ramp: FlameRamp }) {
  return (
    <Defs>
      <LinearGradient id={`${id}-mark`} x1="0" y1="1" x2="0" y2="0">
        <Stop offset="0" stopColor={ramp.outer} />
        <Stop offset="0.55" stopColor={ramp.mid} />
        <Stop offset="1" stopColor={ramp.core} />
      </LinearGradient>
      <LinearGradient id={`${id}-fl`} x1="0" y1="0" x2="1" y2="0">
        <Stop offset="0" stopColor={ramp.outer} />
        <Stop offset="0.5" stopColor={ramp.mid} />
        <Stop offset="1" stopColor={ramp.core} />
      </LinearGradient>
      <Filter id={`${id}-sh`} x="-20%" y="-20%" width="140%" height="140%">
        <FeDropShadow dx={0} dy={1.5} stdDeviation={3} floodColor="#000" floodOpacity={0.38} />
      </Filter>
    </Defs>
  );
}

const MARK_PATH = 'M12 2c1.5 4.5 6 5.5 6 10.5a6 6 0 0 1-12 0c0-2.5 1-4 2.4-5.2 0 2.4 1.2 3.6 2.4 3.6.8-2.6-1.4-5 1.2-8.9z';

/** The little flame mark (24-unit art, mirrored as the brand draws it), at (x, y) and a scale. */
export function OverlayMark({ id, x, y, scale }: { id: string; x: number; y: number; scale: number }) {
  return (
    <G transform={`translate(${x},${y}) scale(${scale}) translate(24,0) scale(-1,1)`}>
      <Path d={MARK_PATH} fill={`url(#${id}-mark)`} />
    </G>
  );
}

/** The flame mark + PHILOI wordmark header, centred on a 360-wide canvas. */
export function OverlayHeader({ id, pal }: { id: string; pal: InkPalette }) {
  return (
    <G>
      <OverlayMark id={id} x={142} y={9} scale={0.6666666666666666} />
      <SvgText x={188} y={22} fontFamily={Fonts.black} fontSize={12} fill={pal.ink} textAnchor="middle" letterSpacing={3}>
        PHILOI
      </SvgText>
    </G>
  );
}

export const OVERLAY_WIDTH = 360;
/**
 * The source SVGs use Inter 900 / 800 / 700 / 600. The app loads 900 (black) and 600 (bodyBold) —
 * the three-weight rule — so 800 and 700 render at the nearest loaded weight.
 */
export const OVERLAY_TEXT = { black: Fonts.black, bold: Fonts.bodyBold };

/** Cut a line to `max` characters with an ellipsis, so no template line runs off its canvas. */
export function fitLine(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

/** "place · time": the Location toggle's line. No place (toggle off) leaves the time alone. */
export function placeLine(place: string | null | undefined, rest: string | null | undefined): string {
  return [place?.trim() || null, rest?.trim() || null].filter(Boolean).join(' · ');
}
