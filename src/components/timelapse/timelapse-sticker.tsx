import { forwardRef, useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, G, LinearGradient as SvgGradient, Path, Stop, Text as SvgText } from 'react-native-svg';

import { FLAME_MIRROR_TRANSFORM, FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { Fonts } from '@/constants/theme';

// TL-1 T5 · the timelapse's overlay sticker. SHARE-1 (16_SHARE_overlays.md) hasn't landed on this
// branch, so this follows its <Overlay> contract for the one layout a clip needs (T5's `.ovl`):
// a transparent canvas, three inks, the location toggle off by default.
//
//   PHILOI mark · LOCKED IN · 1h 52m · Studying · KP344 · [place] · philoi.app/handle
//
// Inks (SHARE-1 §ink): Light = white with a soft shadow; Dark = twilight #140E22, no shadow;
// Flame = white, with the big number filled in the Ember gradient. 'none' is handled by the caller
// (no sticker at all). When SHARE-1 lands, swap this for its <Overlay template="lockin">.
//
// Two uses, one component:
//   • the STORY sticker: just the card on a transparent canvas (Instagram makes it movable)
//   • the SAVE overlay: the card placed at 34% down a full 9:16 transparent frame, baked into
//     every frame of the video by the encoder
// Every export carries the invite link (TL-1 §4): the handle line is always drawn when known.

export type StickerInk = 'light' | 'dark' | 'flame';
export const STICKER_INKS: { key: StickerInk | 'none'; label: string }[] = [
  { key: 'light', label: 'Light' },
  { key: 'dark', label: 'Dark' },
  { key: 'flame', label: 'Flame' },
  { key: 'none', label: 'None' },
];

export type TimelapseStickerData = {
  /** "1h 52m" */
  duration: string;
  /** "Studying · KP344" */
  label: string;
  /** Only when the Location toggle is on. */
  place: string | null;
  handle: string | null;
};

const EMBER: [string, string, string] = ['#E0612C', '#F2A33C', '#FFD27A'];
const TWILIGHT = '#140E22';
const ACCENT = '#FFB05A';

/** Layout size of the full Save frame (exported at 1080×1920). */
export const SAVE_FRAME = { width: 360, height: 640 } as const;
/** Layout width of the bare story sticker (exported at 1080 wide). */
export const STORY_STICKER_WIDTH = 300;

function Mark({ color, size }: { color: string; size: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
      <Defs>
        <SvgGradient id={`m${id}`} x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={EMBER[0]} />
          <Stop offset="0.55" stopColor={EMBER[1]} />
          <Stop offset="1" stopColor={EMBER[2]} />
        </SvgGradient>
      </Defs>
      <G transform={FLAME_MIRROR_TRANSFORM}>
        <Path d={FLAME_PATH} fill={color === 'ember' ? `url(#m${id})` : color} />
      </G>
    </Svg>
  );
}

function FlameNumber({ text }: { text: string }) {
  const id = useId().replace(/:/g, '');
  const width = Math.max(120, text.length * 26);
  return (
    <Svg width={width} height={48}>
      <Defs>
        <SvgGradient id={`n${id}`} x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0" stopColor={EMBER[0]} />
          <Stop offset="0.55" stopColor={EMBER[1]} />
          <Stop offset="1" stopColor={EMBER[2]} />
        </SvgGradient>
      </Defs>
      <SvgText
        x={width / 2}
        y={40}
        textAnchor="middle"
        fontFamily={Fonts.black}
        fontSize={42}
        letterSpacing={-1.5}
        fill={`url(#n${id})`}>
        {text}
      </SvgText>
    </Svg>
  );
}

/** The card itself — transparent behind it. */
export function StickerCard({ data, ink }: { data: TimelapseStickerData; ink: StickerInk }) {
  const fg = ink === 'dark' ? TWILIGHT : '#FFFFFF';
  const shadow = ink === 'dark' ? null : styles.shadow;
  return (
    <View style={styles.card}>
      <View style={styles.brand}>
        <Mark color="ember" size={12} />
        <Text style={[styles.brandText, { color: fg }, shadow]}>PHILOI</Text>
      </View>
      <Text style={[styles.eyebrow, { color: ink === 'dark' ? '#C2541C' : ACCENT }, shadow]}>LOCKED IN</Text>
      {ink === 'flame' ? (
        <FlameNumber text={data.duration} />
      ) : (
        <Text style={[styles.time, { color: fg }, shadow]}>{data.duration}</Text>
      )}
      <Text style={[styles.sub, { color: fg }, shadow]} numberOfLines={1}>
        {data.label}
      </Text>
      {data.place ? (
        <Text style={[styles.place, { color: fg }, shadow]} numberOfLines={1}>
          {data.place}
        </Text>
      ) : null}
      {data.handle ? (
        <Text style={[styles.invite, { color: fg }, shadow]} numberOfLines={1}>
          philoi.app/{data.handle}
        </Text>
      ) : null}
    </View>
  );
}

/** The bare sticker for Instagram's movable sticker layer. */
export const TimelapseStorySticker = forwardRef<View, { data: TimelapseStickerData; ink: StickerInk }>(
  function TimelapseStorySticker({ data, ink }, ref) {
    return (
      <View ref={ref} collapsable={false} style={styles.storySticker}>
        <StickerCard data={data} ink={ink} />
      </View>
    );
  }
);

/** A full 9:16 transparent frame with the card where T5 shows it — baked into a Save. */
export const TimelapseSaveOverlay = forwardRef<View, { data: TimelapseStickerData; ink: StickerInk }>(
  function TimelapseSaveOverlay({ data, ink }, ref) {
    return (
      <View ref={ref} collapsable={false} style={styles.saveFrame}>
        <View style={styles.savePlacement}>
          <StickerCard data={data} ink={ink} />
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  card: { alignItems: 'center', paddingVertical: 6, paddingHorizontal: 10 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  brandText: { fontFamily: Fonts.black, fontSize: 9, letterSpacing: 2.5 },
  eyebrow: { fontFamily: Fonts.black, fontSize: 9.5, letterSpacing: 2, marginTop: 6 },
  time: { fontFamily: Fonts.black, fontSize: 40, letterSpacing: -1.5, lineHeight: 46 },
  sub: { fontFamily: Fonts.bodyExtraBold, fontSize: 12 },
  place: { fontFamily: Fonts.bodyBold, fontSize: 11, marginTop: 2, opacity: 0.9 },
  invite: { fontFamily: Fonts.bodyBold, fontSize: 9.5, marginTop: 6, opacity: 0.85, letterSpacing: 0.3 },
  shadow: { textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  storySticker: { width: STORY_STICKER_WIDTH, alignItems: 'center', backgroundColor: 'transparent' },
  saveFrame: { width: SAVE_FRAME.width, height: SAVE_FRAME.height, backgroundColor: 'transparent' },
  savePlacement: { position: 'absolute', top: '34%', left: 0, right: 0, alignItems: 'center' },
});
