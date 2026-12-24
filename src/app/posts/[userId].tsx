import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View, type ViewToken } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgoraCommentsSheet } from '@/components/agora/agora-comments-sheet';
import { LogPostCard } from '@/components/log/log-post-card';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { V2 } from '@/components/v2/tokens';
import { Colors, Fonts } from '@/constants/theme';
import { usePostDwell } from '@/hooks/use-post-dwell';
import { usePublicLoadout } from '@/hooks/use-public-loadouts';
import { announceAgoraRemoved, onAgoraRemoved } from '@/lib/agora-just-posted';
import { blockAgoraUser, deleteAgoraPost, reportAgora } from '@/lib/api/agora';
import { fetchMyLogPosts, fetchViewerPosts } from '@/lib/api/my-log';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { logItemKey, useLogSaves } from '@/lib/log-saves';
import type { AgoraItem } from '@/types/database';

// THE POSTS VIEWER (26 §F, mock §3 phone 2) — /posts/<userId>?start=<postId>. A tile on a profile
// grid (yours or a friend's) opens here: a vertical, swipeable list of that person's posts that
// OPENS AT THE ONE TAPPED, Instagram-style. Every row is the Log's own LogPostCard, so a clip is the
// same AgoraVideoTile the Log draws (a lock-in timelapse with its XP over it), never a text card.
//
// One clip plays at a time: the row ≥60% on screen is "active" and mounts its player (a timelapse
// autoplays muted and loops; any other clip keeps AgoraVideoTile's tap-to-play). Every other row
// draws its poster frame, so nothing plays — or keeps its sound — once scrolled away.
//
// Reads: fetchViewerPosts — the server's per-post audience gate (lib/api/my-log), never a direct
// table read of anyone else's posts. Dwell goes to Agent 4's usePostDwell (60% · ≥1 s · never your
// own posts), the same tracker the Log uses.

const SCREEN_OPTIONS = { headerShown: false } as const;
const ACTIVE_CONFIG = { itemVisiblePercentThreshold: 60 };

// Only posts count toward dwell (a milestone never reaches this list, but the tracker says so too).
function dwellTarget(item: AgoraItem) {
  return item.item_type === 'post' ? { postId: item.id, authorId: item.user_id } : null;
}

type Pair = {
  viewabilityConfig: { itemVisiblePercentThreshold?: number; minimumViewTime?: number; viewAreaCoveragePercentThreshold?: number };
  onViewableItemsChanged: (info: { viewableItems: ViewToken<AgoraItem>[]; changed: ViewToken<AgoraItem>[] }) => void;
};

export default function PostsViewerScreen() {
  const router = useRouter();
  const { userId, start } = useLocalSearchParams<{ userId: string; start?: string }>();
  const { profile } = useAuth();
  const myId = profile?.id ?? null;
  const isOwn = Boolean(myId && myId === userId);
  const startId = typeof start === 'string' && start.length > 0 ? start : null;

  const [result, setResult] = useState<{ key: string; items: AgoraItem[] | null; error: boolean } | null>(null);
  const [reload, setReload] = useState(0);
  const loadKey = `${userId}|${startId ?? ''}|${isOwn ? 'own' : 'other'}|${reload}`;

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    (async () => {
      // Your own: the grid's ids too, so the viewer holds exactly what the grid showed.
      const ownIds = isOwn ? (await fetchMyLogPosts(userId, { limit: 30 }).catch(() => [])).map((p) => p.id) : null;
      return fetchViewerPosts(userId, { startId, ownIds });
    })()
      .then((items) => {
        if (alive) setResult({ key: loadKey, items, error: false });
      })
      .catch(() => {
        if (alive) setResult({ key: loadKey, items: null, error: true });
      });
    return () => {
      alive = false;
    };
  }, [userId, startId, isOwn, loadKey]);

  const current = result?.key === loadKey ? result : null;
  const shown = current?.items ?? null;
  // Local edits (a comment count, a delete) land on the fetched list itself.
  const editItems = useCallback(
    (fn: (items: AgoraItem[]) => AgoraItem[]) => setResult((prev) => (prev?.items ? { ...prev, items: fn(prev.items) } : prev)),
    []
  );

  const initialIndex = useMemo(() => {
    if (!shown || !startId) return 0;
    return Math.max(0, shown.findIndex((i) => i.id === startId));
  }, [shown, startId]);

  // ── which row plays ──
  const [activeId, setActiveId] = useState<string | null>(startId);
  // usePostDwell's config and handler are stable references (Agent 4's contract), so they go into
  // the list unchanged, as the first pair. FlatList refuses pairs that change after mount, so the
  // array is made once.
  const dwell = usePostDwell<AgoraItem>(dwellTarget);
  const [pairs] = useState<Pair[]>(() => [
    { viewabilityConfig: dwell.viewabilityConfig, onViewableItemsChanged: dwell.onViewableItemsChanged },
    {
      viewabilityConfig: ACTIVE_CONFIG,
      onViewableItemsChanged: ({ viewableItems }) => {
        const first = viewableItems.find((v) => v.isViewable && v.item);
        setActiveId(first?.item?.id ?? null);
      },
    },
  ]);

  // ── the card's actions, as the Log wires them ──
  const { isSaved, toggle } = useLogSaves();
  const loadout = usePublicLoadout(userId);
  const [commenting, setCommenting] = useState<AgoraItem | null>(null);
  const [moreFor, setMoreFor] = useState<AgoraItem | null>(null);
  const [removeFor, setRemoveFor] = useState<AgoraItem | null>(null);
  const [removing, setRemoving] = useState(false);

  const dropItem = useCallback((id: string) => editItems((list) => list.filter((i) => i.id !== id)), [editItems]);
  useEffect(() => onAgoraRemoved(dropItem), [dropItem]);

  const onComment = useCallback((item: AgoraItem) => setCommenting(item), []);
  const onToggleSave = useCallback((item: AgoraItem) => toggle(logItemKey(item)), [toggle]);
  const onMore = useCallback((item: AgoraItem) => (item.user_id === myId ? setRemoveFor(item) : setMoreFor(item)), [myId]);
  const onCountChange = useCallback(
    (itemId: string, count: number) => editItems((list) => list.map((i) => (i.id === itemId ? { ...i, comments: count } : i))),
    [editItems]
  );

  async function confirmRemove() {
    if (!removeFor || removing) return;
    const item = removeFor;
    setRemoving(true);
    try {
      await deleteAgoraPost(item.id);
      announceAgoraRemoved(item.id);
      setRemoveFor(null);
    } catch (e) {
      setRemoveFor(null);
      Alert.alert('Could not remove', getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setRemoving(false);
    }
  }

  async function handleReport() {
    if (!moreFor || !myId) return;
    const target = moreFor;
    try {
      await reportAgora({
        reporterId: myId,
        reportedUserId: target.user_id,
        reason: 'Reported from a profile',
        postId: target.item_type === 'post' ? target.id : null,
      });
      dropItem(target.id);
      Alert.alert('Reported', 'Thanks — we’ll take a look. You won’t see this post again.');
    } catch (e) {
      Alert.alert('Could not report', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  async function handleBlock() {
    if (!moreFor || !myId) return;
    const target = moreFor;
    try {
      await blockAgoraUser(myId, target.user_id);
      // Every post here is theirs: blocking them empties the screen, so it goes.
      router.back();
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  const listRef = useRef<FlatList<AgoraItem>>(null);
  const extra = useMemo(() => ({ activeId, isSaved }), [activeId, isSaved]);

  return (
    <View style={styles.root}>
      <Stack.Screen options={SCREEN_OPTIONS} />
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={styles.top}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color={V2.ink} />
          </Pressable>
          <Text style={styles.title}>Posts</Text>
          <View style={styles.topSpacer} />
        </View>

        {!current ? (
          <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
        ) : current.error ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>Couldn’t load these posts.</Text>
            <Pressable onPress={() => setReload((n) => n + 1)} style={styles.retry} accessibilityRole="button">
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : !shown || shown.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>No posts to show.</Text>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={shown}
            keyExtractor={logItemKey}
            extraData={extra}
            initialScrollIndex={initialIndex > 0 ? initialIndex : undefined}
            // Rows aren't a fixed height, so a jump past the measured ones can miss: land near it
            // by the average row, then try again once those rows have laid out.
            onScrollToIndexFailed={(info) => {
              listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
              setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, animated: false }), 80);
            }}
            viewabilityConfigCallbackPairs={pairs}
            // Few rows mounted: only the active one ever holds a player anyway.
            windowSize={5}
            initialNumToRender={3}
            contentContainerStyle={styles.list}
            ItemSeparatorComponent={Separator}
            renderItem={({ item }) => (
              <LogPostCard
                item={item}
                saved={isSaved(logItemKey(item))}
                onComment={onComment}
                onToggleSave={onToggleSave}
                onMore={onMore}
                loadout={loadout}
                videoActive={item.id === activeId}
              />
            )}
          />
        )}
      </SafeAreaView>

      <AgoraCommentsSheet item={commenting} onClose={() => setCommenting(null)} onCountChange={onCountChange} />
      <ReportBlockSheet visible={moreFor !== null} onClose={() => setMoreFor(null)} onReport={handleReport} onBlock={handleBlock} />
      <ConfirmDialog
        visible={removeFor !== null}
        title="Delete this post?"
        body="It disappears from the Log for everyone."
        confirmLabel="Delete"
        busy={removing}
        onCancel={() => setRemoveFor(null)}
        onConfirm={() => void confirmRemove()}
      />
    </View>
  );
}

function Separator() {
  return <View style={styles.sep} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10 },
  title: { color: V2.ink, fontFamily: Fonts.black, fontSize: 16 },
  topSpacer: { width: 22 },
  loader: { marginTop: 48 },
  list: { paddingTop: 4, paddingBottom: 48 },
  sep: { height: 14 },
  empty: { alignItems: 'center', marginTop: 64, gap: 12 },
  emptyText: { color: V2.dim, fontFamily: Fonts.body, fontSize: 14 },
  retry: { paddingHorizontal: 18, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: V2.line },
  retryText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 13 },
});
