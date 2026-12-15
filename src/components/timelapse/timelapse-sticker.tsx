import { forwardRef } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { INKS, type Ink } from '@/components/share-overlay/ink';
import { XpCard } from '@/components/timelapse/timelapse-xp-card';
import { useFlameRamp } from '@/lib/economy/flame-ramp';

// TL-1 T5 + 22_FIX · the timelapse's ink choice and its Story sticker.
//
// The card itself (timelapse-xp-card.tsx) is burned into the clip by the encoder for Save, Post and
// the Story background (22_FIX §D: one encode per length × ink, no second "baked" pass). What's
// left here is the sticker-only Story fallback: the same card as a transparent PNG with its FINAL
// values (full time, full XP), for when Instagram can take a sticker but not the video.
// 'none' is handled by the caller (no card at all).

export type StickerInk = Ink;
export const STICKER_INKS: { key: StickerInk | 'none'; label: string }[] = [...INKS, { key: 'none', label: 'None' }];

export type TimelapseStickerData = {
  /** "1h 52m" */
  duration: string;
  /** "Studying · KP344" */
  label: string;
  /** Only when the Location toggle is on. */
  place: string | null;
  handle: string | null;
  /** The check-in's xp_earned; null hides the pill. */
  xp: number | null;
};

/** The sticker's layout scale: the card at the mock's size × 1.2, exported 1080 wide. */
const STICKER_S = 1.2;
/** Room around the card for the pill's shadow. */
const PAD = 10;

/** The bare sticker for Instagram's movable sticker layer. Reports its laid-out size. */
export const TimelapseStorySticker = forwardRef<
  View,
  { data: TimelapseStickerData; ink: StickerInk; onSize?: (size: { width: number; height: number }) => void }
>(function TimelapseStorySticker({ data, ink, onSize }, ref) {
  const ramp = useFlameRamp();
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    onSize?.({ width, height });
  };
  return (
    <View ref={ref} collapsable={false} style={styles.sticker} onLayout={onLayout}>
      <XpCard
        s={STICKER_S}
        ink={ink}
        ramp={ramp}
        label={data.label}
        time={data.duration}
        xp={data.xp}
        place={data.place}
        handle={data.handle}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  sticker: { alignSelf: 'flex-start', padding: PAD, backgroundColor: 'transparent' },
});
