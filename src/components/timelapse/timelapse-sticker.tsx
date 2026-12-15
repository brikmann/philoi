import { forwardRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { INKS, type Ink } from '@/components/share-overlay/ink';
import { Overlay, overlaySize, type OverlaySpec } from '@/components/share-overlay/overlay';
import { Fonts } from '@/constants/theme';
import { useFlameRamp } from '@/lib/economy/flame-ramp';

// TL-1 T5 · the timelapse's overlay sticker, now SHARE-1's <Overlay template="lockin"> — the same
// transparent ink every other share uses (Light / Dark / Flame, the equipped flame's accent), with
// the Location toggle off by default. 'none' is handled by the caller (no sticker at all).
//
// Two uses, one component:
//   • the STORY sticker: the overlay on a transparent canvas (Instagram makes it movable)
//   • the SAVE overlay: the overlay placed at 34% down a full 9:16 transparent frame, baked into
//     every frame of the video by the timelapse encoder
// Every export carries the invite link (TL-1 §4): the philoi.app/handle line under the overlay.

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
};

const TWILIGHT = '#140E22';
const INVITE_H = 22;

/** Layout size of the full Save frame (exported at 1080×1920). */
export const SAVE_FRAME = { width: 360, height: 640 } as const;

function specFor(data: TimelapseStickerData): OverlaySpec {
  return { template: 'lockin', data: { time: data.duration, label: data.label, when: null } };
}

/** The story sticker's layout size: the overlay plus the invite line. */
export function timelapseStickerSize(data: TimelapseStickerData): { width: number; height: number } {
  const o = overlaySize(specFor(data), data.place);
  return { width: o.width, height: o.height + (data.handle ? INVITE_H : 0) };
}

/** The overlay itself + the invite line — transparent behind both. */
export function StickerCard({ data, ink }: { data: TimelapseStickerData; ink: StickerInk }) {
  const ramp = useFlameRamp();
  return (
    <View style={styles.card}>
      <Overlay {...specFor(data)} ink={ink} ramp={ramp} place={data.place} />
      {data.handle ? (
        <Text style={[styles.invite, ink === 'dark' ? styles.inviteDark : styles.inviteLight]} numberOfLines={1}>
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
      <View ref={ref} collapsable={false} style={[styles.storySticker, timelapseStickerSize(data)]}>
        <StickerCard data={data} ink={ink} />
      </View>
    );
  }
);

/** A full 9:16 transparent frame with the overlay where T5 shows it — baked into a Save. */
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
  card: { alignItems: 'center', backgroundColor: 'transparent' },
  invite: { height: INVITE_H, paddingTop: 4, fontFamily: Fonts.bodyBold, fontSize: 11, letterSpacing: 0.3 },
  inviteLight: { color: 'rgba(255,255,255,0.82)', textShadowColor: 'rgba(0,0,0,0.38)', textShadowOffset: { width: 0, height: 1.5 }, textShadowRadius: 3 },
  inviteDark: { color: TWILIGHT, opacity: 0.72 },
  storySticker: { alignItems: 'center', backgroundColor: 'transparent' },
  saveFrame: { width: SAVE_FRAME.width, height: SAVE_FRAME.height, backgroundColor: 'transparent' },
  savePlacement: { position: 'absolute', top: '34%', left: 0, right: 0, alignItems: 'center' },
});
