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
import { Icon } from '@/components/ui/icon';
import { fetchMyLogPosts, type MyLogPost } from '@/lib/api/my-log';
import { exportMyData, type ExportFormat } from '@/lib/api/my-data-export';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { freeArchiveSince } from '@/lib/term';

// ARCHIVE (agents/15, PHILOI_v2_DIRECTION §6 + §10) — your own history, Instagram-style.
//
//   Weeks  — one replayable card per past week, plus an Afterglow card per weekend (first, the
//            default — PLUS_UTILITY mock 4)
//   Posts  — a clean 3-up grid of your Log posts, newest first
//
// Private by default: agora_posts is own-rows RLS, so this screen can only ever show your posts.
// Retention (PHILOI_PLUS_SPEC §4): free shows the current term, never less than 8 weeks back
// (freeArchiveSince in lib/term.ts); Philoi+ shows your whole degree. That gate is about SEEING more
// history, never about privacy or deletion: privacy is the same for everyone.
//
// Export is FREE for everyone and always exports everything (lib/api/my-data-export.ts).
//
// useEntitlement().isMember = usePhiloiPlus() (+ the __DEV__ override for walkthroughs).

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
  const [tab, setTab] = useState<Tab>('logs');
  // Keyed by (user, tier) so a tier flip shows the spinner again without a sync setState reset.
  const fetchKey = `${profile?.id ?? ''}:${isMember ? 'member' : 'free'}`;
  const [result, setResult] = useState<{ key: string; posts: MyLogPost[]; error: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  // Fixed for the screen's lifetime, so the fetch effect isn't re-run by a fresh Date every render.
  const [freeSince] = useState(() => freeArchiveSince());
  const posts = result?.key === fetchKey ? result.posts : null;
  const error = result?.key === fetchKey && result.error;

  useEffect(() => {
    if (!profile?.id) return;
    let live = true;
    fetchMyLogPosts(profile.id, {
      limit: isMember ? MEMBER_POST_LIMIT : FREE_POST_LIMIT,
      since: isMember ? null : freeSince,
    })
      .then((p) => live && setResult({ key: fetchKey, posts: p, error: false }))
      .catch(() => live && setResult({ key: fetchKey, posts: [], error: true }));
    return () => {
      live = false;
    };
  }, [profile?.id, isMember, fetchKey, freeSince]);

  // Members: "since you joined" when the profile row carries created_at (not on the Profile type),
  // else the last 26 weeks. Free: every week that overlaps the retention window.
  const weeks = useMemo(() => {
    if (!isMember) return pastWeeks(weeksBack(freeSince));
    const joined = weeksSince((profile as { created_at?: string } | null)?.created_at);
    const n = joined === null ? MEMBER_DEFAULT_WEEKS : Math.min(Math.max(joined, 1), MEMBER_MAX_WEEKS);
    return pastWeeks(n);
  }, [isMember, profile, freeSince]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  async function runExport(format: ExportFormat) {
    if (!profile?.id) return;
    setExporting(true);
    try {
      await exportMyData(profile.id, format);
    } catch (e) {
      Alert.alert('Couldn’t export', getErrorMessage(e, 'Something went wrong. Try again in a moment.'));
    } finally {
      setExporting(false);
    }
  }

  // Three buttons: Android's Alert drops anything past the third.
  const onExport = () => {
    if (exporting) return;
    Alert.alert('Download your data', 'Every session, post and your profile, as a file you keep.', [
      { text: 'JSON (everything)', onPress: () => void runExport('json') },
      { text: 'CSV (spreadsheet)', onPress: () => void runExport('csv') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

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
          <SegmentButton label="Weeks" active={tab === 'logs'} onPress={() => setTab('logs')} />
          <SegmentButton label="Posts" active={tab === 'posts'} onPress={() => setTab('posts')} />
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

          {!isMember ? (
            <Pressable
              style={styles.keepCard}
              onPress={() => router.push('/paywall')}
              accessibilityRole="button"
              accessibilityLabel="Keeping this term. Philoi+ keeps your whole degree.">
              <View style={styles.keepIcon}>
                <Icon name="notes" size={16} color={V2.gold} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.keepTitle}>Keeping this term</Text>
                <Text style={styles.keepSub}>Philoi+ keeps your whole degree.</Text>
              </View>
            </Pressable>
          ) : null}

          {/* Free for everyone: your data is yours (PHILOI_PLUS_SPEC §4). */}
          <Pressable
            style={[styles.exportBtn, exporting && styles.exportBusy]}
            onPress={onExport}
            disabled={exporting}
            accessibilityRole="button"
            accessibilityLabel="Download your data"
            accessibilityState={{ busy: exporting, disabled: exporting }}>
            {exporting ? <ActivityIndicator size="small" color={V2.onEmber} /> : <Icon name="download" size={16} color={V2.onEmber} />}
            <Text style={styles.exportText}>{exporting ? 'Preparing your file…' : 'Download your data'}</Text>
          </Pressable>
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
  exportBusy: { opacity: 0.7 },
});

/** How many whole weeks back (Monday-aligned, before this week) reach the week holding `since`. */
function weeksBack(since: Date, now: Date = new Date()): number {
  const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return Math.max(1, Math.ceil((thisMonday.getTime() - since.getTime()) / (7 * 86_400_000)));
}
