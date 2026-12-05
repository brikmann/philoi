import { forwardRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PhotoMosaic, StoryScrims, StoryStarfield, StoryWatermark, storyText } from '@/components/souvenirs/story-frame';
import type { SouvenirStats } from '@/lib/souvenirs/data';
import { STORY_LAYOUT } from '@/lib/story-sticker/share';

// ── THE WEEKLY SOUVENIR (SOUVENIRS §1) ────────────────────────────────────────────────────────────
//
// Monday's collage of the week that just closed: the person's own photos, a title, one quiet line of
// what they did, and the funnel footer. It is THEIRS — not a feed post, not a comparison surface, so
// the only numbers are their own (lock-ins, hours, the spot they kept going back to). No rank, no
// percentile, nobody else.
//
// Same frame rules as the Afterglow story: photos lead. With no photos at all the frame is the
// night gradient and the line carries the week, never an invented picture.

type Props = {
  photos: string[];
  weekRange: string;
  stats: SouvenirStats;
  watermark: string | null;
};

const MAX_PHOTOS = 9;

/** "4 lock-ins · 6.5h · Library". Empty parts drop; an empty week says so plainly. */
export function souvenirLine(stats: SouvenirStats): string {
  const parts = [
    stats.lockIns > 0 ? `${stats.lockIns} lock-in${stats.lockIns === 1 ? '' : 's'}` : null,
    stats.hours > 0 ? `${stats.hours}h` : null,
    stats.topPlace,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'a quiet week';
}

export const SouvenirCard = forwardRef<View, Props>(function SouvenirCard({ photos, weekRange, stats, watermark }, ref) {
  const { width, height } = STORY_LAYOUT;
  const shown = photos.slice(0, MAX_PHOTOS);
  return (
    <View ref={ref} collapsable={false} style={styles.frame}>
      <PhotoMosaic photos={shown} width={width} height={height} gap={3} />
      <StoryStarfield width={width} height={height} intensity={shown.length > 0 ? 0.55 : 1} seed={11} />
      <StoryScrims top={150} bottom={110} />
      <View style={styles.top}>
        <Text style={storyText.overlayDim}>{weekRange}</Text>
        <Text style={storyText.title}>my week</Text>
      </View>
      <View style={styles.bottom}>
        <Text style={[storyText.overlay, styles.line]} numberOfLines={1}>
          {souvenirLine(stats)}
        </Text>
        <StoryWatermark url={watermark} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { width: STORY_LAYOUT.width, height: STORY_LAYOUT.height, backgroundColor: '#060414', overflow: 'hidden' },
  top: { position: 'absolute', top: 26, left: 20, right: 20 },
  bottom: { position: 'absolute', bottom: 22, left: 20, right: 20, alignItems: 'center', gap: 10 },
  line: { textAlign: 'center' },
});
