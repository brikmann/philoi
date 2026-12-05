import { forwardRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PhotoMosaic, StoryScrims, StoryStarfield, StoryWatermark, storyText } from '@/components/souvenirs/story-frame';
import { afterglowTimeLabel } from '@/lib/souvenirs/data';
import { STORY_LAYOUT } from '@/lib/story-sticker/share';

// ── THE AFTERGLOW STORY (SOUVENIRS §3) ────────────────────────────────────────────────────────────
//
// The IG-stories substitute, so it has to look like the weekend collage people already post, not a
// stats card. The rule:
//   · ~90% of the frame is the person's own photos, edge to edge.
//   · One overlay line, top: "afterglow · <time> · <name>".
//   · philoi.app/username at the bottom. Nothing else — no "Philoi Afterglow" lockup, no counts.
//   · The night treatment (starfield / glow) laid faintly over the top, never instead of a photo.
//
// With ONE photo this is also the per-moment share card (§2): the same frame, same footer, same
// funnel. One component on purpose: a second "moment card" would be the fork §2 forbids.
//
// Laid out at a fixed 360×640 and exported at 3x (STORY_EXPORT). Callers show a scaled preview and
// capture a hidden instance, the story-share-sheet pattern.

type Props = {
  photos: string[];
  /** First name or display name, as the person wants to be seen. */
  name: string;
  /** When the night (or the moment) was. */
  at: Date;
  watermark: string | null;
};

const MAX_PHOTOS = 6;

export const AfterglowStoryCard = forwardRef<View, Props>(function AfterglowStoryCard({ photos, name, at, watermark }, ref) {
  const { width, height } = STORY_LAYOUT;
  const shown = photos.slice(0, MAX_PHOTOS);
  return (
    <View ref={ref} collapsable={false} style={styles.frame}>
      <PhotoMosaic photos={shown} width={width} height={height} gap={3} />
      <StoryStarfield width={width} height={height} intensity={0.8} />
      <StoryScrims top={110} bottom={90} />
      <View style={styles.top}>
        <Text style={storyText.overlay} numberOfLines={1}>
          afterglow <Text style={storyText.overlayDim}>·</Text> {afterglowTimeLabel(at)} <Text style={storyText.overlayDim}>·</Text> {name}
        </Text>
      </View>
      <StoryWatermark url={watermark} style={styles.footer} />
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { width: STORY_LAYOUT.width, height: STORY_LAYOUT.height, backgroundColor: '#060414', overflow: 'hidden' },
  top: { position: 'absolute', top: 26, left: 18, right: 18 },
  footer: { position: 'absolute', bottom: 22, left: 0, right: 0 },
});
