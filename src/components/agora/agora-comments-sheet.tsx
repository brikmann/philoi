import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Fonts, Spacing } from '@/constants/theme';
import {
  addAgoraComment,
  blockAgoraUser,
  deleteAgoraComment,
  fetchAgoraComments,
  reportAgora,
} from '@/lib/api/agora';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { formatRelativeTime } from '@/lib/format';
import type { AgoraComment, AgoraItem } from '@/types/database';

// Mock 162 panel 6 — "Bubble → comments pull up from the bottom. Kept as-is — simple, does the job."
//
// The spec's "gather and talk" half. One sheet over both feed row types: the RPCs underneath take
// a post id OR a milestone id, and `commentParent` in lib/api/agora picks which.

const MAX = 500;

type Props = {
  item: AgoraItem | null;
  onClose: () => void;
  /** Reports the live count back so the card's bubble updates without refetching the page. */
  onCountChange: (itemId: string, count: number) => void;
};

/**
 * The sheet is a thin shell; every bit of the thread's state lives in <Thread>, KEYED BY ITEM.
 *
 * That split is load-bearing. The state a thread holds — its comments, a half-typed draft — is
 * only ever valid for one item, and the obvious alternative (clearing it from an effect when
 * `item` changes) is a synchronous setState inside an effect body: the cascading-render pattern
 * the lint rule catches, and the shape of the bug that once froze the gym lock-in. A `key` hands
 * the resetting to React, which does it correctly and for free.
 */
export function AgoraCommentsSheet({ item, onClose, onCountChange }: Props) {
  const itemKey = item ? `${item.item_type}:${item.id}` : null;

  return (
    <Modal
      visible={item !== null}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent>
      {/* A Modal is its own native root: gestures inside it need their own handler root. */}
      <GestureHandlerRootView style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close comments" />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetWrap}>
          {item ? <Sheet key={itemKey} item={item} onClose={onClose} onCountChange={onCountChange} /> : null}
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const SPRING = { damping: 22, stiffness: 220, mass: 0.7 };

/**
 * B1.6: the sheet PEEKS at ~62% so the post stays readable above it, and the grabber row drags it
 * to full height (or down past the peek to close). Keyed by item with the thread, so a new post
 * always opens at the peek.
 */
function Sheet({ item, onClose, onCountChange }: Props & { item: AgoraItem }) {
  const { height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const peek = Math.round(winH * 0.62);
  const full = winH - insets.top - 8;
  const h = useSharedValue(peek);
  const startH = useSharedValue(peek);

  const pan = Gesture.Pan()
    .onStart(() => {
      startH.value = h.value;
    })
    .onUpdate((e) => {
      h.value = Math.min(full, Math.max(peek * 0.4, startH.value - e.translationY));
    })
    .onEnd((e) => {
      // A flick or a drag well under the peek closes; otherwise snap to whichever stop is nearer,
      // leaning toward the direction of the flick.
      if (h.value < peek * 0.75 || (e.velocityY > 1200 && startH.value <= peek + 1)) {
        runOnJS(onClose)();
        return;
      }
      const target = e.velocityY < -500 ? full : e.velocityY > 500 ? peek : h.value > (peek + full) / 2 ? full : peek;
      h.value = withSpring(target, SPRING);
    });

  const sheetStyle = useAnimatedStyle(() => ({ height: h.value }));

  return (
    <Animated.View style={[styles.sheet, sheetStyle]}>
      <GestureDetector gesture={pan}>
        <View style={styles.dragZone} accessibilityRole="adjustable" accessibilityLabel="Comments sheet. Drag up to expand.">
          <View style={styles.grabber} />
          <Text style={styles.title}>Comments</Text>
        </View>
      </GestureDetector>
      <Thread item={item} onCountChange={onCountChange} />
    </Animated.View>
  );
}

function Thread({
  item,
  onCountChange,
}: {
  item: AgoraItem;
  onCountChange: (itemId: string, count: number) => void;
}) {
  const { profile } = useAuth();
  const [comments, setComments] = useState<AgoraComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const itemId = item.id;
  const itemType = item.item_type;

  useEffect(() => {
    let live = true;
    fetchAgoraComments({ id: itemId, item_type: itemType })
      .then((rows) => {
        if (!live) return;
        setComments(rows);
        onCountChange(itemId, rows.length);
      })
      .catch(() => {
        // The sheet still shows the post header and the composer. An error banner over an empty
        // thread tells the reader nothing they can act on.
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // Mount-only by construction — the component is keyed on the item, so a different item is a
    // different Thread. onCountChange is a parent callback that would otherwise refire this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, itemType]);

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await addAgoraComment(item, body);
      setDraft('');
      // Refetch rather than append locally: the server is what stamps ids and times, and the
      // thread is short enough that one round trip is cheaper than reconciling an optimistic row.
      const rows = await fetchAgoraComments(item);
      setComments(rows);
      onCountChange(itemId, rows.length);
    } catch (e) {
      Alert.alert('Could not comment', getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setSending(false);
    }
  }

  async function report(comment: AgoraComment) {
    if (!profile) return;
    try {
      await reportAgora({
        reporterId: profile.id,
        reportedUserId: comment.user_id,
        reason: 'Reported from the Agora',
        commentId: comment.id,
      });
      // Hidden for the reporter at once, as a reported post is (agora/index.tsx).
      setComments((prev) => prev.filter((c) => c.id !== comment.id));
      Alert.alert('Reported', 'Thanks — we review every report within 24 hours.');
    } catch (e) {
      Alert.alert('Could not report', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  async function block(comment: AgoraComment) {
    if (!profile) return;
    try {
      await blockAgoraUser(profile.id, comment.user_id);
      setComments((prev) => prev.filter((c) => c.user_id !== comment.user_id));
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  // Report + Block, offered on every comment that isn't yours (Guideline 1.2). Three buttons at most
  // per Alert — Android silently drops a fourth — so "Remove" on your own post is a separate step.
  function reportOrBlock(comment: AgoraComment) {
    Alert.alert('Report or block', `${comment.display_name}'s comment`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', onPress: () => void report(comment) },
      { text: 'Block user', style: 'destructive', onPress: () => void block(comment) },
    ]);
  }

  function confirmRemove(comment: AgoraComment) {
    const mine = comment.is_mine;
    const isMyItem = item.user_id === profile?.id;

    if (!mine && !isMyItem) {
      reportOrBlock(comment);
      return;
    }

    if (!mine) {
      // Someone else's comment on your post: remove it, or report / block them.
      Alert.alert('Comment options', undefined, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Report or block…', onPress: () => reportOrBlock(comment) },
        { text: 'Remove', style: 'destructive', onPress: () => void remove(comment) },
      ]);
      return;
    }

    Alert.alert('Delete your comment?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void remove(comment) },
    ]);
  }

  async function remove(comment: AgoraComment) {
    try {
      await deleteAgoraComment(comment.id);
      setComments((prev) => {
        const next = prev.filter((c) => c.id !== comment.id);
        onCountChange(itemId, next.length);
        return next;
      });
    } catch (e) {
      Alert.alert('Could not remove', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  return (
    <>
      {loading ? (
        <ActivityIndicator color={Colors.coral} style={styles.loader} />
      ) : (
        <FlatList
          data={comments}
          keyExtractor={(c) => c.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            <Text style={styles.empty}>No comments yet — say something encouraging.</Text>
          }
          renderItem={({ item: c }) => (
            <Pressable
              style={styles.comment}
              onLongPress={() => confirmRemove(c)}
              delayLongPress={400}
              accessibilityRole="button"
              accessibilityHint="Long press for options">
              {c.avatar_url ? (
                <Image source={{ uri: c.avatar_url }} style={styles.cAvatar} contentFit="cover" />
              ) : (
                <View style={[styles.cAvatar, styles.cAvatarFallback]}>
                  <Text style={styles.cInitial}>{c.display_name.charAt(0).toUpperCase()}</Text>
                </View>
              )}
              <View style={styles.cBody}>
                <Text style={styles.cName}>
                  {c.display_name}
                  {c.handle ? <Text style={styles.cHandle}> @{c.handle}</Text> : null}
                </Text>
                <Text style={styles.cText}>{c.body}</Text>
                <Text style={styles.cTime}>{formatRelativeTime(c.created_at)}</Text>
              </View>
            </Pressable>
          )}
        />
      )}

      <View style={styles.bar}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={(t) => setDraft(t.slice(0, MAX))}
          placeholder="Add a comment…"
          placeholderTextColor={Colors.textTertiary}
          multiline
          maxLength={MAX}
          accessibilityLabel="Comment"
        />
        <Pressable
          style={[styles.send, (!draft.trim() || sending) && styles.sendOff]}
          onPress={send}
          disabled={!draft.trim() || sending}
          accessibilityRole="button"
          accessibilityLabel="Send comment">
          {sending ? (
            <ActivityIndicator size="small" color={Colors.onEmber} />
          ) : (
            <Ionicons name="arrow-up" size={16} color={Colors.onEmber} />
          )}
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Light: the post above the peek stays readable (B1.6).
    backgroundColor: 'rgba(5,3,12,0.25)',
  },
  sheetWrap: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#1A1230',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: Colors.lineStrong,
    paddingBottom: Spacing.four,
  },
  dragZone: {
    paddingTop: 10,
    paddingBottom: Spacing.two,
  },
  grabber: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignSelf: 'center',
    marginBottom: 12,
  },
  title: {
    fontFamily: Fonts.bodyBold,
    fontSize: 16,
    color: Colors.ink,
    paddingHorizontal: Spacing.four,
  },
  loader: {
    marginTop: Spacing.five,
  },
  list: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
  },
  empty: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    color: Colors.textTertiary,
    textAlign: 'center',
    marginTop: Spacing.five,
  },
  comment: {
    flexDirection: 'row',
    gap: Spacing.two,
    paddingVertical: 10,
  },
  cAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
  },
  cAvatarFallback: {
    backgroundColor: Colors.disabled,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cInitial: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12,
    color: Colors.ink,
  },
  cBody: {
    flex: 1,
  },
  cName: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12,
    color: Colors.ink,
  },
  cHandle: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.textTertiary,
  },
  cText: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.ink,
    marginTop: 2,
  },
  cTime: {
    fontFamily: Fonts.body,
    fontSize: 9.5,
    color: Colors.textTertiary,
    marginTop: 3,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.two,
    marginHorizontal: Spacing.three,
    marginTop: Spacing.two,
    backgroundColor: Colors.card,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: 22,
    paddingLeft: Spacing.twelve,
    paddingRight: Spacing.one,
    paddingVertical: Spacing.one,
  },
  input: {
    flex: 1,
    maxHeight: 100,
    fontFamily: Fonts.body,
    fontSize: 13,
    color: Colors.ink,
    paddingVertical: Spacing.two,
    letterSpacing: 0,
  },
  send: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: Colors.amber,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  sendOff: {
    backgroundColor: Colors.disabledSurface,
  },
});
