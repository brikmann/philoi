import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgoraCard } from '@/components/agora/agora-card';
import { AgoraCommentsSheet } from '@/components/agora/agora-comments-sheet';
import { ReelChallengeSheet } from '@/components/agora/reel-challenge-sheet';
import { PostVideo } from '@/components/log/log-post-card';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { ScreenBackground } from '@/components/ui/screen-background';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { usePublicLoadout } from '@/hooks/use-public-loadouts';
import { announceAgoraRemoved } from '@/lib/agora-just-posted';
import {
  blockAgoraUser,
  deleteAgoraPost,
  fetchAgoraItem,
  reportAgora,
  setMilestoneInAgora,
} from '@/lib/api/agora';
import { mergeAgoraMeta } from '@/lib/api/agora-meta';
import { itemVideo } from '@/lib/api/agora-video';
import { forgetVerifiedLift, formatLiftWeight, getVerifiedLift, type VerifiedLift } from '@/lib/api/reel-challenge';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import type { AgoraItem } from '@/types/database';

// One feed item, standing alone — the permalink an `agora_cheered` / `agora_commented`
// notification opens (both store `/agora/[id]` as their route, see migration 0129). Serves posts
// and milestones alike, since a comment can hang off either.
//
// Same card, same comments sheet as the feed. A notification that opened a differently-shaped
// version of the thing you were told about is how a deep link stops feeling like the same app.
//
// 26 §G · A CLIP LEADS. A post with a video (a lock-in timelapse above all) opens on the clip —
// PostVideo: AgoraVideoTile, ambient for a timelapse, with the lock-in's "Timelapse · 2h 14m" and
// XP laid over it — ABOVE the caption, the same clip the Log and the posts viewer draw. The card
// below gets the post without its video attachment so the clip isn't drawn twice; every other
// attachment (the lock-in row, links, art) stays on the card.

export default function AgoraPostScreen() {
  const router = useRouter();
  const { id, type, comments } = useLocalSearchParams<{
    id: string;
    /** 'post' | 'milestone' — which table the id belongs to. Defaults to a post. */
    type?: string;
    comments?: string;
  }>();

  const [item, setItem] = useState<AgoraItem | null>(null);
  const [loading, setLoading] = useState(true);
  // Opened by default: the two notifications that land here are both about the conversation, so
  // arriving at a closed sheet would mean one extra tap to see the thing you were pinged about.
  const [sheetOpen, setSheetOpen] = useState(comments !== 'false');
  const [moreOpen, setMoreOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  // ⚔ ON A FRIEND'S VERIFIED LIFT (0282, mock 319). This used to live on the immersive feed's rail;
  // FIX-F deleted that feed and routed every post tap here, which left ReelChallengeSheet with no
  // way in. The permalink is now where a clip is looked at, so it is where the challenge starts.
  // `liftVersion` bumps after a send so the button re-reads to "sent".
  const [lift, setLift] = useState<VerifiedLift | null>(null);
  const [liftVersion, setLiftVersion] = useState(0);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const { profile } = useAuth();

  const loadout = usePublicLoadout(item?.user_id);

  useEffect(() => {
    let live = true;
    fetchAgoraItem(id, type === 'milestone' ? 'milestone' : 'post')
      // The tagged campus spot (0308 post meta) rides on the card; a server without it leaves p as is.
      .then(async (p) => (p ? ((await mergeAgoraMeta([p]))[0] ?? p) : p))
      .then((p) => {
        if (live) setItem(p);
      })
      .catch(() => {})
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [id, type]);

  // Asked of every post (the RPC is batched + cached, and answers null for anything that is not a
  // verified set). A shared "Post with ⚔" carries its set with no attachment saying so, so
  // mayCarryLift() alone would miss it.
  const liftPostId = item?.item_type === 'post' ? item.id : null;
  useEffect(() => {
    if (!liftPostId) return;
    let live = true;
    getVerifiedLift(liftPostId)
      .then((l) => {
        if (live) setLift(l);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [liftPostId, liftVersion]);

  // Report and block end by leaving: there is no list here to take the card off, so the screen
  // itself goes — the same "you won't see this again" the feed gives by removing the card.
  async function handleReport() {
    if (!item || !profile) return;
    try {
      await reportAgora({
        reporterId: profile.id,
        reportedUserId: item.user_id,
        reason: 'Reported from the Agora',
        postId: item.item_type === 'post' ? item.id : null,
      });
      Alert.alert('Reported', 'Thanks — we’ll take a look. You won’t see this post again.');
      router.back();
    } catch (e) {
      Alert.alert('Could not report', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  async function handleBlock() {
    if (!item || !profile) return;
    try {
      await blockAgoraUser(profile.id, item.user_id);
      router.back();
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  // Your own item: the feed's Delete, same dialog and same milestone rule (a milestone leaves the
  // square, it isn't deleted — see confirmRemove in agora/index.tsx).
  async function confirmRemove() {
    if (!item || removing) return;
    setRemoving(true);
    try {
      if (item.item_type === 'post') await deleteAgoraPost(item.id);
      else await setMilestoneInAgora(item.id, false);
      announceAgoraRemoved(item.id);
      setRemoveOpen(false);
      router.back();
    } catch (e) {
      setRemoveOpen(false);
      Alert.alert('Could not remove', getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setRemoving(false);
    }
  }

  const isMine = item != null && item.user_id === profile?.id;
  const hasVideo = item != null && itemVideo(item) !== null;
  const cardItem = useMemo(
    () => (item && hasVideo ? { ...item, attachments: (item.attachments ?? []).filter((a) => a?.kind !== 'video') } : item),
    [item, hasVideo]
  );
  const canChallenge = !isMine && lift != null && lift.can_challenge;

  return (
    <ScreenBackground>
      <SafeAreaView edges={['top']} style={styles.safeArea}>
        <View style={styles.top}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color={Colors.muted} />
          </Pressable>
          <Text style={styles.title}>{type === 'milestone' ? 'Milestone' : 'Post'}</Text>
        </View>

        {loading ? (
          <ActivityIndicator color={Colors.coral} style={styles.loader} />
        ) : item ? (
          <ScrollView contentContainerStyle={styles.body}>
            {hasVideo ? (
              <View style={styles.hero}>
                <PostVideo item={item} onReport={isMine ? undefined : () => setMoreOpen(true)} />
              </View>
            ) : null}
            <AgoraCard
              item={cardItem ?? item}
              loadout={loadout}
              plain
              onComment={() => setSheetOpen(true)}
              // Same split as the feed: your own item gets Delete, someone else's gets
              // report/block (Apple 1.2 — every surface that shows UGC needs both).
              onMore={() => (isMine ? setRemoveOpen(true) : setMoreOpen(true))}
            />
            {canChallenge && lift ? (
              <Pressable
                onPress={() => {
                  // One sheet at a time: the comments sheet opens by default on this screen.
                  setSheetOpen(false);
                  setChallengeOpen(true);
                }}
                style={[styles.challenge, lift.my_challenge_id ? styles.challengeSent : null]}
                accessibilityRole="button"
                accessibilityLabel={
                  lift.my_challenge_id ? 'Challenge sent' : `Challenge ${item.display_name} to beat ${formatLiftWeight(lift.weight)}`
                }>
                <Icon name="challenge" size={18} color={Colors.onEmber} />
                <Text style={styles.challengeText}>
                  {lift.my_challenge_id ? 'Challenge sent' : `Challenge · beat ${formatLiftWeight(lift.weight)}`}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        ) : (
          <Text style={styles.empty}>This isn&rsquo;t available.</Text>
        )}
      </SafeAreaView>

      <AgoraCommentsSheet
        item={sheetOpen ? item : null}
        onClose={() => setSheetOpen(false)}
        onCountChange={(_, count) => setItem((prev) => (prev ? { ...prev, comments: count } : prev))}
      />

      <ReelChallengeSheet
        target={challengeOpen && item && lift ? { item, lift } : null}
        onClose={() => setChallengeOpen(false)}
        onSent={(postId) => {
          forgetVerifiedLift(postId);
          setLiftVersion((v) => v + 1);
        }}
      />

      <ReportBlockSheet
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        onReport={handleReport}
        onBlock={handleBlock}
      />

      <ConfirmDialog
        visible={removeOpen}
        title={item?.item_type === 'post' ? 'Delete this post?' : 'Take this out of the Log?'}
        body={
          item?.item_type === 'post'
            ? 'It disappears from the Log for everyone.'
            : 'It stays on your Journal — it just stops showing in the square.'
        }
        confirmLabel={item?.item_type === 'post' ? 'Delete' : 'Remove'}
        busy={removing}
        onCancel={() => setRemoveOpen(false)}
        onConfirm={() => void confirmRemove()}
      />
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.twelve,
  },
  title: {
    fontFamily: Fonts.bodyBold,
    fontSize: 15,
    color: Colors.ink,
  },
  hero: {
    marginBottom: Spacing.two,
  },
  challenge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    marginTop: Spacing.three,
    paddingVertical: Spacing.three,
    borderRadius: 999,
    backgroundColor: Colors.navEmber,
  },
  challengeSent: {
    opacity: 0.6,
  },
  challengeText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.onEmber,
  },
  loader: {
    marginTop: Spacing.six,
  },
  body: {
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.five,
  },
  empty: {
    fontFamily: Fonts.body,
    fontSize: 13,
    color: Colors.textTertiary,
    textAlign: 'center',
    marginTop: Spacing.six,
  },
});
