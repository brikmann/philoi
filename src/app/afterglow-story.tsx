import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AfterglowStoryCard } from '@/components/souvenirs/afterglow-story-card';
import { OffscreenStory, ScaledStory } from '@/components/souvenirs/story-frame';
import { StoryShareBar } from '@/components/souvenirs/story-share-bar';
import { AFTERGLOW } from '@/components/log/afterglow-toggle';
import { Icon } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { useAfterglowRouteGate } from '@/lib/afterglow-mode';
import { useAuth } from '@/lib/auth/auth-context';
import { storyWatermark, thisWeekendWindow, useMyMoments } from '@/lib/souvenirs/data';
import { STORY_LAYOUT } from '@/lib/story-sticker/share';

// ── SHARE YOUR NIGHT (SOUVENIRS §2 + §3) ───────────────────────────────────────────────────────────
//
// Two entrances, one frame:
//   · /afterglow-story               → this weekend's Afterglow, from MY OWN Afterglow posts.
//   · /afterglow-story?photo=…&at=…  → one moment as a share card (§2): the same frame, one photo.
//
// Only the person's own photos, ever. The Afterglow reveal shows the circle's night; posting a
// friend's photo to your own Instagram is not something the consent line ("consented faces only")
// covers, so the story is built from what YOU put into Afterglow.

export default function AfterglowStoryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const params = useLocalSearchParams<{ photo?: string; at?: string }>();
  const { profile } = useAuth();
  const exportRef = useRef<View>(null);

  const single = typeof params.photo === 'string' && params.photo.length > 0 ? params.photo : null;
  // V4 §G: "Share your night" (no photo) is Afterglow and only exists during nightlife hours. The
  // one-photo share card (from a post's Story button) is the everyday share and stays.
  const allowed = useAfterglowRouteGate(!single);
  const [openedAt] = useState(() => Date.now());
  const [win] = useState(() => (single ? null : thisWeekendWindow()));
  const { moments } = useMyMoments(win);

  const night = useMemo(() => (moments ?? []).filter((m) => m.afterglow && m.photoUrl), [moments]);
  const photos = single ? [single] : night.map((m) => m.photoUrl as string);
  // The overlay's time is the night's LAST moment — "afterglow · 1:40am" reads as when it ended.
  const at = new Date(single ? (params.at ?? openedAt) : (night[0]?.at ?? openedAt));
  const name = (profile?.display_name ?? profile?.handle ?? 'me').split(' ')[0];
  const watermark = storyWatermark(profile?.handle);
  const loading = !single && moments === null;
  const empty = !loading && photos.length === 0;

  const scale = Math.min((screenW - 48) / STORY_LAYOUT.width, (screenH - insets.top - insets.bottom - 230) / STORY_LAYOUT.height);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const surface = single ? 'moment' : 'afterglow';

  if (!allowed) return null;
  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 14 }]}>
      <Stack.Screen options={{ headerShown: false, animation: 'fade' }} />

      <View style={styles.header}>
        <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.round}>
          <Icon name="close" size={18} color={AFTERGLOW.ink} />
        </Pressable>
        <Text style={styles.title}>{single ? 'Share this moment' : 'Share your night'}</Text>
        <View style={styles.round} />
      </View>

      <View style={styles.stage}>
        {loading ? (
          <ActivityIndicator color={AFTERGLOW.dim} />
        ) : empty ? (
          <View style={styles.emptyBox}>
            <Icon name="moon" size={28} color={AFTERGLOW.purple} />
            <Text style={styles.emptyTitle}>Nothing in Afterglow yet</Text>
            <Text style={styles.emptySub}>Post a photo into Afterglow on a weekend night and it becomes your story here.</Text>
          </View>
        ) : (
          <ScaledStory scale={scale}>
            <AfterglowStoryCard photos={photos} name={name} at={at} watermark={watermark} />
          </ScaledStory>
        )}
      </View>

      <View style={styles.actions}>
        <StoryShareBar exportRef={exportRef} surface={surface} dialogTitle="Share your night" disabled={loading || empty} />
        <Pressable
          onPress={() =>
            router.push({ pathname: '/story-builder', params: single ? { seed: 'photo', photo: single, at: at.toISOString() } : { seed: 'afterglow' } })
          }
          disabled={loading || empty}
          style={({ pressed }) => [styles.edit, (pressed || loading || empty) && styles.off]}
          accessibilityRole="button">
          <Icon name="edit" size={16} color={AFTERGLOW.ink} />
          <Text style={styles.editText}>Make it yours</Text>
        </Pressable>
      </View>

      {!loading && !empty ? (
        <OffscreenStory>
          <AfterglowStoryCard ref={exportRef} photos={photos} name={name} at={at} watermark={watermark} />
        </OffscreenStory>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060414', paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(185,139,255,0.1)' },
  title: { fontFamily: Fonts.bodyBold, fontSize: 15, color: AFTERGLOW.ink },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyBox: { alignItems: 'center', gap: 8, paddingHorizontal: 28 },
  emptyTitle: { fontFamily: Fonts.black, fontSize: 20, color: Colors.ink, textAlign: 'center' },
  emptySub: { fontFamily: Fonts.body, fontSize: 13, color: AFTERGLOW.dim, textAlign: 'center', lineHeight: 19 },
  actions: { gap: 10 },
  off: { opacity: 0.4 },
  edit: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(185,139,255,0.35)' },
  editText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: AFTERGLOW.ink },
});
