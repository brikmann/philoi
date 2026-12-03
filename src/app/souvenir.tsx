import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SouvenirCard } from '@/components/souvenirs/souvenir-card';
import { OffscreenStory, ScaledStory } from '@/components/souvenirs/story-frame';
import { StoryShareBar } from '@/components/souvenirs/story-share-bar';
import { Icon } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth/auth-context';
import { formatWeekRange, lastClosedWeek, souvenirStats, storyWatermark, useMyMoments } from '@/lib/souvenirs/data';
import { STORY_LAYOUT } from '@/lib/story-sticker/share';

// ── WEEKLY SOUVENIR (SOUVENIRS §1) ─────────────────────────────────────────────────────────────────
//
// Opened by Monday 6am's "Your week, on the fire" notification (scheduleWeeklySouvenir) or from the
// Weekly Log. The week that just closed, as a collage of the person's own photos they can download
// or post. Theirs alone: no feed post is created, nothing is compared. `?back=N` steps to older weeks.

const MAX_BACK = 12;

export default function SouvenirScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const params = useLocalSearchParams<{ back?: string; from?: string }>();
  const back = Math.min(MAX_BACK, Math.max(0, Number(params.back ?? 0) || 0));
  const { profile } = useAuth();
  const exportRef = useRef<View>(null);

  // One window per `back`, computed once: lastClosedWeek reads the clock, and a new object every
  // render would refetch forever.
  const [openedAt] = useState(() => Date.now());
  const week = useMemo(() => lastClosedWeek(openedAt, back), [openedAt, back]);
  const { moments } = useMyMoments(week);
  const photos = useMemo(() => (moments ?? []).map((m) => m.photoUrl).filter((u): u is string => Boolean(u)), [moments]);
  const stats = useMemo(() => souvenirStats(moments ?? []), [moments]);
  const watermark = storyWatermark(profile?.handle);
  const range = formatWeekRange(week);

  useEffect(() => {
    void track('souvenir_viewed', { from: params.from === 'push' ? 'push' : 'link', back });
  }, [params.from, back]);

  const scale = Math.min((screenW - 48) / STORY_LAYOUT.width, (screenH - insets.top - insets.bottom - 230) / STORY_LAYOUT.height);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const step = (delta: number) => router.setParams({ back: String(Math.min(MAX_BACK, Math.max(0, back + delta))) });

  const card = <SouvenirCard photos={photos} weekRange={range} stats={stats} watermark={watermark} />;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 14 }]}>
      <Stack.Screen options={{ headerShown: false, animation: 'fade' }} />

      <View style={styles.header}>
        <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.round}>
          <Icon name="close" size={18} color={Colors.ink} />
        </Pressable>
        <View style={styles.weekNav}>
          <Pressable onPress={() => step(1)} disabled={back >= MAX_BACK} hitSlop={10} accessibilityLabel="Earlier week" style={back >= MAX_BACK && styles.off}>
            <Icon name="back" size={18} color={Colors.ink} />
          </Pressable>
          <Text style={styles.weekLabel}>{back === 0 ? 'Last week' : range}</Text>
          <Pressable onPress={() => step(-1)} disabled={back === 0} hitSlop={10} accessibilityLabel="Later week" style={back === 0 && styles.off}>
            <Icon name="forward" size={18} color={Colors.ink} />
          </Pressable>
        </View>
        <View style={styles.round} />
      </View>

      <View style={styles.stage}>
        {moments === null ? (
          <ActivityIndicator color={Colors.muted} />
        ) : (
          <ScaledStory scale={scale}>{card}</ScaledStory>
        )}
      </View>

      {moments !== null && photos.length === 0 ? (
        <Text style={styles.hint}>No photos that week — post a moment and next Monday’s souvenir fills itself.</Text>
      ) : null}

      <View style={styles.actions}>
        <StoryShareBar exportRef={exportRef} surface="souvenir" dialogTitle="Share your week" disabled={moments === null} />
        <Pressable
          onPress={() => router.push({ pathname: '/story-builder', params: { seed: 'souvenir', back: String(back) } })}
          disabled={moments === null}
          style={({ pressed }) => [styles.edit, pressed && styles.off]}
          accessibilityRole="button">
          <Icon name="edit" size={16} color={Colors.ink} />
          <Text style={styles.editText}>Make it yours</Text>
        </Pressable>
      </View>

      {moments !== null ? (
        <OffscreenStory>
          <SouvenirCard ref={exportRef} photos={photos} weekRange={range} stats={stats} watermark={watermark} />
        </OffscreenStory>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#060414', paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.06)' },
  weekNav: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  weekLabel: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink, minWidth: 110, textAlign: 'center' },
  off: { opacity: 0.35 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hint: { fontFamily: Fonts.body, fontSize: 12.5, color: Colors.muted, textAlign: 'center', marginBottom: 10, paddingHorizontal: 12 },
  actions: { gap: 10 },
  edit: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  editText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
});
