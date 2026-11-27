import { Ionicons } from '@expo/vector-icons';
import { Redirect, Stack, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { monthLabel, pastWeeks, weekendRangeLabel, weekRangeLabel, weeksSince, type ArchiveWeek } from '@/components/identity-v2/archive-weeks';
import { SectionLabel } from '@/components/identity-v2/profile-v2';
import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { UI_V2 } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useEntitlement } from '@/hooks/use-entitlement';
import { fetchMyLogPosts, FREE_ARCHIVE_WEEKS, type MyLogPost } from '@/lib/api/my-log';
import { useAuth } from '@/lib/auth/auth-context';

// ARCHIVE (agents/15, PHILOI_v2_DIRECTION §6 + §10) — your own history, Instagram-style.
//
//   Posts        — a clean 3-up grid of your Log posts, newest first
//   Weekly Logs  — one replayable card per past week, plus an Afterglow card per weekend
//
// Private by default: agora_posts is own-rows RLS, so this screen can only ever show your posts.
// Retention: free keeps the last FREE_ARCHIVE_WEEKS; Philoi+ keeps everything + export. That gate
// is about keeping MORE history, never about privacy — privacy is the same for everyone.
//
// Philoi+ has no real entitlement yet (it's a later prompt). useEntitlement().isMember is the
// closest stand-in — swap it for the Philoi+ check when that exists.

type Tab = 'posts' | 'logs';

const MEMBER_POST_LIMIT = 500;
const FREE_POST_LIMIT = 200;
const MEMBER_DEFAULT_WEEKS = 26;
const MEMBER_MAX_WEEKS = 104;

const NIGHT_PINK = '#ff5fa2';
const NIGHT_PURPLE = '#b98bff';

export default function ArchiveScreen() {
  if (!UI_V2) return <Redirect href="/" />;
  return <ArchiveV2 />;
}

function ArchiveV2() {
  const router = useRouter();
  const { profile } = useAuth();
  const { isMember } = useEntitlement();
  const [tab, setTab] = useState<Tab>('posts');
  // Keyed by (user, tier) so a tier flip shows the spinner again without a sync setState reset.
  const fetchKey = `${profile?.id ?? ''}:${isMember ? 'member' : 'free'}`;
  const [result, setResult] = useState<{ key: string; posts: MyLogPost[]; error: boolean } | null>(null);
  const posts = result?.key === fetchKey ? result.posts : null;
  const error = result?.key === fetchKey && result.error;

  useEffect(() => {
    if (!profile?.id) return;
    let live = true;
    fetchMyLogPosts(profile.id, {
      limit: isMember ? MEMBER_POST_LIMIT : FREE_POST_LIMIT,
      sinceWeeks: isMember ? null : FREE_ARCHIVE_WEEKS,
    })
      .then((p) => live && setResult({ key: fetchKey, posts: p, error: false }))
      .catch(() => live && setResult({ key: fetchKey, posts: [], error: true }));
    return () => {
      live = false;
    };
  }, [profile?.id, isMember, fetchKey]);

  // Members: "since you joined" when the profile row carries created_at (not on the Profile type),
  // else the last 26 weeks. Free: the retention window.
  const weeks = useMemo(() => {
    if (!isMember) return pastWeeks(FREE_ARCHIVE_WEEKS);
    const joined = weeksSince((profile as { created_at?: string } | null)?.created_at);
    const n = joined === null ? MEMBER_DEFAULT_WEEKS : Math.min(Math.max(joined, 1), MEMBER_MAX_WEEKS);
    return pastWeeks(n);
  }, [isMember, profile]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const openWeek = (w: ArchiveWeek, afterglow: boolean) =>
    router.push({ pathname: '/weekly-log', params: afterglow ? { week: w.monday, afterglow: '1' } : { week: w.monday } } as never);

  return (
    <View style={styles.root}>
      <Stack.Screen options={{ headerShown: false }} />
      <SafeAreaView edges={['top']} style={styles.flex}>
        {/* header */}
        <View style={styles.header}>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={24} color={V2.ink} />
          </Pressable>
          <Text style={styles.title}>Archive</Text>
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.segment} accessibilityRole="tablist">
          <SegmentButton label="Posts" active={tab === 'posts'} onPress={() => setTab('posts')} />
          <SegmentButton label="Weekly Logs" active={tab === 'logs'} onPress={() => setTab('logs')} />
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.privateRow}>
            <Ionicons name="lock-closed" size={12} color={V2.dim} />
            <Text style={styles.privateText}>Private by default — only you can see your Archive.</Text>
          </View>

          {tab === 'posts' ? (
            <PostsGrid posts={posts} error={error} onOpen={(id) => router.push(`/agora/${id}` as never)} />
          ) : (
            <WeeklyLogs weeks={weeks} onOpen={openWeek} />
          )}

          {isMember ? (
            <Pressable
              style={styles.exportBtn}
              accessibilityRole="button"
              // TODO (Philoi+): real export (posts + Weekly Logs as a zip / share sheet).
              onPress={() => Alert.alert('Export is coming', 'Soon you can download your whole Archive.')}>
              <Ionicons name="download-outline" size={16} color={V2.onEmber} />
              <Text style={styles.exportText}>Export your Archive</Text>
            </Pressable>
          ) : (
            <View style={styles.keepCard}>
              <View style={styles.keepIcon}>
                <Ionicons name="albums" size={16} color={V2.gold} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.keepTitle}>Keeping your last {FREE_ARCHIVE_WEEKS} weeks</Text>
                <Text style={styles.keepSub}>Philoi+ keeps everything + export.</Text>
              </View>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function SegmentButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      style={[styles.segBtn, active && styles.segBtnActive]}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}>
      <Text style={[styles.segText, active && styles.segTextActive]}>{label}</Text>
    </Pressable>
  );
}

function PostsGrid({ posts, error, onOpen }: { posts: MyLogPost[] | null; error: boolean; onOpen: (id: string) => void }) {
  if (posts === null) return <ActivityIndicator color={V2.ember} style={styles.loading} />;
  if (posts.length === 0) {
    return (
      <Text style={styles.empty}>
        {error ? 'Couldn’t load your posts. Pull back in a moment.' : 'Nothing here yet. Post a moment with the + and it lands in your Archive.'}
      </Text>
    );
  }
  return (
    <View style={styles.grid}>
      {posts.map((p) => (
        <Pressable key={p.id} style={styles.tile} onPress={() => onOpen(p.id)} accessibilityRole="button">
          {p.photoUrl ? (
            <Image source={{ uri: p.photoUrl }} style={StyleSheet.absoluteFill} />
          ) : (
            <Text style={styles.tileBody} numberOfLines={5}>
              {p.body ?? ''}
            </Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

function WeeklyLogs({ weeks, onOpen }: { weeks: ArchiveWeek[]; onOpen: (w: ArchiveWeek, afterglow: boolean) => void }) {
  return (
    <View style={styles.logs}>
      {weeks.map((w, i) => (
        <View key={w.monday} style={styles.weekGroup}>
          {i === 0 || w.start.getMonth() !== weeks[i - 1].start.getMonth() ? (
            <SectionLabel>{monthLabel(w.start)}</SectionLabel>
          ) : null}
          <Pressable style={styles.weekCard} onPress={() => onOpen(w, false)} accessibilityRole="button">
            <View style={styles.weekIcon}>
              <Ionicons name="flame" size={18} color={V2.onEmber} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.weekKicker}>{i === 0 ? 'Last week' : 'Weekly Log'}</Text>
              <Text style={styles.weekRange}>{weekRangeLabel(w.start)}</Text>
            </View>
            <Ionicons name="play-circle" size={24} color={V2.ember2} />
          </Pressable>
          <Pressable style={styles.agCard} onPress={() => onOpen(w, true)} accessibilityRole="button">
            <View style={styles.agIcon}>
              <Ionicons name="moon" size={14} color="#1a0f2e" />
            </View>
            <View style={styles.flex}>
              <Text style={styles.agKicker}>Afterglow</Text>
              <Text style={styles.agRange}>{weekendRangeLabel(w.start)} · Fri–Sun nights</Text>
            </View>
            <Ionicons name="play-circle-outline" size={20} color={NIGHT_PINK} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  headerSpacer: { width: 24 },
  title: { flex: 1, textAlign: 'center', color: V2.ink, fontFamily: Fonts.black, fontSize: 18 },
  segment: {
    flexDirection: 'row',
    marginHorizontal: 16,
    padding: 3,
    borderRadius: V2_RADIUS.pill,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.bgDeep,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: V2_RADIUS.pill, alignItems: 'center' },
  segBtnActive: { backgroundColor: V2.cardSolid },
  segText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13 },
  segTextActive: { color: V2.ink, fontFamily: Fonts.bodyBold },
  scroll: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 48, gap: 12 },
  privateRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  privateText: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12 },
  loading: { marginTop: 40 },
  empty: { color: V2.dim, fontFamily: Fonts.body, fontSize: 13, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tile: {
    width: '32.6%',
    aspectRatio: 1,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: V2.cardSolid,
    padding: 8,
    justifyContent: 'center',
  },
  tileBody: { color: V2.dim, fontFamily: Fonts.body, fontSize: 11, lineHeight: 15 },
  logs: { gap: 10 },
  weekGroup: { gap: 6 },
  weekCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: V2_RADIUS.card,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  weekIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: V2.ember, alignItems: 'center', justifyContent: 'center' },
  weekKicker: { color: V2.ember2, fontFamily: Fonts.bodyBold, fontSize: 9.5, letterSpacing: 1, textTransform: 'uppercase' },
  weekRange: { color: V2.ink, fontFamily: Fonts.black, fontSize: 15, marginTop: 1 },
  agCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginLeft: 24,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: V2_RADIUS.tile,
    borderWidth: 1,
    borderColor: NIGHT_PINK + '44',
    backgroundColor: 'rgba(185,139,255,0.10)',
  },
  agIcon: { width: 28, height: 28, borderRadius: 9, backgroundColor: NIGHT_PURPLE, alignItems: 'center', justifyContent: 'center' },
  agKicker: { color: NIGHT_PINK, fontFamily: Fonts.bodyBold, fontSize: 9.5, letterSpacing: 1, textTransform: 'uppercase' },
  agRange: { color: V2.ink, fontFamily: Fonts.bodySemiBold, fontSize: 13, marginTop: 1 },
  keepCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 8,
    padding: 14,
    borderRadius: V2_RADIUS.card,
    borderWidth: 1,
    borderColor: V2.gold + '44',
    backgroundColor: 'rgba(255,209,102,0.06)',
  },
  keepIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,209,102,0.12)',
  },
  keepTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  keepSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12, marginTop: 2 },
  exportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 8,
    paddingVertical: 13,
    borderRadius: V2_RADIUS.pill,
    backgroundColor: V2.ember,
  },
  exportText: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 14 },
});
