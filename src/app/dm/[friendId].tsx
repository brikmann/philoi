import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatAttachmentList } from '@/components/chat/chat-attachments';
import { ChatComposer } from '@/components/chat/chat-composer';
import { ChatMessageSheet } from '@/components/chat/chat-message-sheet';
import { ChatMuteButton } from '@/components/chat/chat-mute-button';
import { CosmeticAvatar } from '@/components/economy/public-identity';
import { ChatGif } from '@/components/gif/chat-gif';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { EmberFill } from '@/components/ui/ember-fill';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { SpaceIconButton } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { ActivityDot } from '@/components/activity/activity-dot';
import { listeningLine, NowPlayingNote } from '@/components/activity/now-playing-note';
import { PresenceDot, PresenceText } from '@/components/v2/chat/presence-dot';
import { DmCardView, parseDmCard, tallyPolls, voteBody } from '@/components/v2/chat/dm-cards';
import { parseSharedLocation, SharedLocationCard } from '@/components/v2/chat/shared-location';
import { presenceLine, useChatPresence } from '@/components/v2/chat/use-chat-presence';
import { UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useChatSupport, useRoomMute } from '@/hooks/use-chat-support';
import { useDmThread } from '@/hooks/use-dm-thread';
import { useFriendActivityOf } from '@/hooks/use-friend-activity';
import { useNameAccents } from '@/hooks/use-name-accents';
import { usePublicLoadouts, useRefreshPublicLoadoutsOnFocus } from '@/hooks/use-public-loadouts';
import { track } from '@/lib/analytics';
import {
  CHAT_REWARD_KINDS,
  chatDeleteMyMessage,
  chatSend,
  reportChatMessage,
  type ChatAttachment,
} from '@/lib/api/chat';
import { deleteMyDm, sendDm, type DmThreadMessage } from '@/lib/api/dm';
import { WhereAtCard } from '@/components/v2/chat/where-at-card';
import { fetchProfileById } from '@/lib/api/profile';
import { useAuth } from '@/lib/auth/auth-context';
import { blockUser } from '@/lib/api/agora';
import { getErrorMessage } from '@/lib/errors';
import { parseGifBody } from '@/lib/giphy';
import type { Profile } from '@/types/database';

/**
 * A DM row as 0284 widens it: `attachments` (absent on a pre-0284 server — `select('*')` simply
 * doesn't return the column) and the 'media' kind for a message with no words. Kept here rather
 * than on DmMessage so the shared type keeps describing what every server has.
 */
type DmRow = DmThreadMessage & { attachments?: ChatAttachment[] };

function formatRelativeTime(isoDate: string) {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * One friend, one thread (WS3, MESSAGING_DM_SPEC.md, migration 0206).
 *
 * The route is keyed on the FRIEND, not on the thread: every entry point into this screen — the
 * Message button on a profile, the bubble on a friend row, a tapped `dm_received` notification —
 * knows who it means and does not know what thread id that resolves to. useDmThread does the
 * resolve. It is also why the `dm_received` push carries `/dm/[friendId]` with the sender's id: a
 * notification that had to carry a thread id would be one more thing to keep in step.
 *
 * THE BUBBLES ARE THE CAMPFIRE'S (circle-timeline.tsx), not chat-panel's.
 *
 * They started as chat-panel's — flat coral for yours, a flat card for theirs, symmetric corners —
 * and chat-panel is itself no longer on screen anywhere: the campfire chat moved to CircleTimeline
 * and left it behind. So this screen was the last thing still wearing the pre-Ember look, and next
 * to a campfire it read as a different app: a bare page with an orange slab on it.
 *
 * What it takes from circle-timeline, and why each piece:
 *   · the ASYMMETRIC tail corner — the squared corner points at whoever's side the bubble came
 *     from, which is what tells the two sides apart before you read a word of it.
 *   · the EMBER GRADIENT on your own bubble (EmberFill under an `overflow: hidden` parent, so the
 *     paint takes the real asymmetric shape) instead of one flat `Colors.coral`.
 *   · `Colors.ink` on both sides. Legibility is the whole point of the complaint this fixes.
 *   · the composer: a pill field on a translucent shelf, with the round EmberFill send button.
 *
 * The sender NAME still stays off the bubbles — in a room with exactly two people, labelling every
 * bubble with whose it is only says what the alignment already said. What was missing is the rest
 * of the identity: incoming bubbles now carry the sender's equipped avatar gear AND their Title,
 * exactly as a campfire message does, so gear you paid for is worn in a DM too.
 */
export default function DmThreadScreen() {
  const router = useRouter();
  const { friendId, draft } = useLocalSearchParams<{ friendId: string; draft?: string }>();
  const { profile: myProfile } = useAuth();
  const myUserId = myProfile?.id;

  const thread = useDmThread(friendId);
  // This screen insets its own chrome, the way the campfire does: the top bar pads by insets.top
  // and the composer shelf runs to the bottom EDGE with insets.bottom as padding inside it.
  const insets = useSafeAreaInsets();
  // Messages come back oldest-first, so the newest is at the END of the list.
  const listRef = useRef<FlatList<DmThreadMessage>>(null);
  // Follow the newest message while the reader is at the bottom, and never yank them down while
  // they're reading back. The first jumps are instant: opened from a bell row (a Where u at? card,
  // a photo) the thread stayed at the TOP, because one animated scrollToEnd ran before the rows
  // and images below it had laid out (2026-12-16 sim run). Every growth re-pins until settled.
  const atBottomRef = useRef(true);
  const settledRef = useRef(false);
  // Until settled, ALWAYS pin (round-4 retest: the list's first scroll event fires at offset 0
  // before the first jump lands, which read as "reader scrolled up" and parked the thread at the
  // top on both platforms). After settling, follow only while the reader is at the bottom.
  const scrollToEnd = useCallback(() => {
    if (settledRef.current && !atBottomRef.current) return;
    listRef.current?.scrollToEnd({ animated: settledRef.current });
  }, []);
  const onListScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!settledRef.current) return;
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    atBottomRef.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 120;
  }, []);
  const hasMessages = thread.messages.length > 0;
  useEffect(() => {
    if (!hasMessages) return;
    // A few instant re-pins while rows (and their reserved image boxes) lay out, then settle.
    const pins = [50, 300, 800].map((ms) => setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), ms));
    const t = setTimeout(() => {
      listRef.current?.scrollToEnd({ animated: false });
      atBottomRef.current = true;
      settledRef.current = true;
    }, 1500);
    return () => {
      pins.forEach(clearTimeout);
      clearTimeout(t);
    };
  }, [hasMessages]);
  const [friend, setFriend] = useState<Profile | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  // 0284 on the server: the composer grows the Agora's attach row and a long-press opens the
  // report/delete sheet. Anything but `true` (including "still asking") is the pre-0284 screen.
  const support = useChatSupport();
  const rich = support === true;
  const [sheetFor, setSheetFor] = useState<DmRow | null>(null);
  // 0284 · the thread's mute bit. Null (no button) until the server says, and always without 0284 —
  // the pre-0284 DM has no per-thread mute to offer.
  const mute = useRoomMute('dm', thread.threadId, support);

  useEffect(() => {
    if (!friendId) return;
    fetchProfileById(friendId).then(setFriend).catch(() => {});
  }, [friendId]);

  useEffect(() => {
    if (thread.threadId) track('dm_thread_opened', { friend_id: friendId });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per resolved thread, not per render
  }, [thread.threadId]);

  // The pre-0284 send. ChatComposer owns the draft, the put-it-back-on-failure rule and the
  // alert; with 0284 it sends through chat_send itself and never calls this.
  async function sendText(body: string) {
    if (!thread.threadId) return;
    await sendDm(thread.threadId, body);
  }

  // A poll vote from a card (dm-cards.tsx): one more text body, on whichever send path this server
  // has. The tally is recomputed from the thread, so the refetch is what moves the bars.
  async function sendVote(option: string, question: string) {
    if (!thread.threadId) return;
    const body = voteBody(option, question);
    try {
      if (rich) await chatSend('dm', thread.threadId, body, []);
      else await sendDm(thread.threadId, body);
      await thread.refetch();
    } catch (e) {
      Alert.alert('Could not vote', getErrorMessage(e, 'Try again.'));
    }
  }

  function handleMore(message: DmRow) {
    if (rich) {
      setSheetFor(message);
      return;
    }
    const isOwn = message.sender_id === myUserId;
    if (isOwn) {
      Alert.alert('Message options', '', [
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteMyDm(message.id);
              await thread.refetch();
            } catch (e) {
              Alert.alert('Could not delete', getErrorMessage(e, 'Try again.'));
            }
          },
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }
    Alert.alert('Report or block', '', [
      { text: 'Report', onPress: () => router.push(`/report?userId=${message.sender_id}`) },
      {
        text: 'Block user',
        style: 'destructive',
        onPress: () => handleBlock(),
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  // Blocking is mutual and server-enforced (is_blocked_either_way), so the thread disappears from
  // BOTH sides the moment this lands — including from the realtime feed, because postgres_changes
  // re-evaluates the same SELECT policy per subscriber. Nothing to clean up client-side; leaving
  // the screen is the whole of it.
  async function handleBlock() {
    if (!myUserId || !friendId) return;
    try {
      await blockUser(myUserId, friendId);
      router.back();
      Alert.alert('User blocked', "You won't see their messages anymore.");
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Try again.'));
    }
  }

  const name = friend?.display_name ?? '…';
  // Every poll card's votes, from the vote bodies that follow it in the thread.
  const pollTallies = useMemo(
    () => (UI_V2 ? tallyPolls(thread.messages, myUserId) : new Map()),
    [thread.messages, myUserId]
  );

  function handleChallenge() {
    if (!friendId) return;
    router.push({
      pathname: '/challenge/create',
      params: {
        opponentId: friendId,
        mode: 'h2h',
        ...(friend?.display_name ? { opponentName: friend.display_name } : {}),
      },
    });
  }

  // Both participants in one call — see the batching note in economy/public-identity.tsx. A thread
  // has exactly two authors, so resolving them here rather than per bubble means a hundred-message
  // scroll fires no reads at all. Mine is fetched too so an own bubble can't fall back to
  // `useResolvedLoadout`'s self-fetch on one row and the batch on the next.
  const participants = useMemo(() => [friendId, myUserId], [friendId, myUserId]);
  const loadouts = usePublicLoadouts(participants);
  // A thread is a surface you leave (to their profile, to the shop) and come back to, so the gear
  // on it re-reads on focus like the friends list's does.
  useRefreshPublicLoadoutsOnFocus(participants);
  const friendLoadout = friendId ? (loadouts[friendId] ?? {}) : {};

  // v2 (agent 10) · the presence header: locked in / on campus at <venue> / online / active ago.
  // get_presence (0245) + friends_on_map (0308), one batched read, refreshed while focused. Off
  // under v1: an empty id list makes the hook a no-op.
  const presenceMap = useChatPresence(UI_V2 && friendId ? [friendId] : []);
  // Their Philoi+ name accent, if they wear one (0316); otherwise the header keeps its ink.
  const friendAccent = useNameAccents([friendId])[friendId ?? ''];
  const friendPresence = friendId ? presenceMap.get(friendId) : undefined;
  const friendPresenceLine = presenceLine(friendPresence, formatRelativeTime);
  // CORE-1 §F (mock 36): the friends-only online dot + listening note (0323). The v2 campus dot
  // above outranks it when it has something to say (locked in / on campus), so the avatar never
  // carries two dots.
  const friendActivity = useFriendActivityOf(friendId);
  const showActivityDot = !(UI_V2 && friendPresence?.state);
  const friendListening = listeningLine(friendActivity?.now_playing);

  return (
    // 🐛 THE COMPOSER SAT HALFWAY UP THE SCREEN. This screen used to roll its own SafeAreaView +
    // KeyboardAvoidingView, with a hardcoded iOS keyboardVerticalOffset of 90 — for a native
    // header this screen hides. That phantom 90px opened as a gap between the keyboard and the
    // shelf, and the list had no flex of its own to claim the space. It now sits on the same shell
    // as the campfire (group/[groupId]/index.tsx): <Screen edges={[]}> supplies the ONE
    // keyboard-avoiding wrapper with no offset, and the screen insets its own top bar and shelf.
    <Screen padded={false} edges={[]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.top, { paddingTop: Spacing.two + insets.top }]}>
        {/* SpaceHeader's chrome, hand-assembled: the title slot here is a tappable avatar + name
            that opens their profile, which SpaceHeader's plain title text can't be. */}
        <SpaceIconButton onPress={() => router.back()} label="Back">
          <UiGlyph name="back" size={20} color={Colors.ink} />
        </SpaceIconButton>

        <Pressable
          style={styles.who}
          onPress={() => friendId && router.push({ pathname: '/friend-profile', params: { userId: friendId } })}
          accessibilityLabel={`Open ${name}'s profile`}>
          <View>
            <CosmeticAvatar
              userId={friendId}
              name={name}
              avatarUrl={friend?.avatar_url}
              loadout={friendLoadout}
              size={32}
              motion="reduced"
            />
            {UI_V2 ? <PresenceDot presence={friendPresence} size={11} style={styles.v2Dot} /> : null}
            {showActivityDot ? <ActivityDot online={friendActivity?.online} avatarSize={32} ringColor={Colors.spaceBg} /> : null}
          </View>
          <View style={styles.whoText}>
            <View style={styles.nameRow}>
              <Text style={[styles.name, friendAccent ? { color: friendAccent } : null]} numberOfLines={1}>
                {name}
              </Text>
              {friendId ? (
                <NowPlayingNote friendId={friendId} name={name} avatarUrl={friend?.avatar_url} activity={friendActivity} size={13} />
              ) : null}
            </View>
            {friendListening ? (
              <Text style={styles.listening} numberOfLines={1}>
                {friendActivity?.online ? `Online · ${friendListening.replace('Listening', 'listening')}` : friendListening}
              </Text>
            ) : null}
            {UI_V2 && friendPresenceLine ? (
              <PresenceText line={friendPresenceLine} presence={friendPresence} />
            ) : null}
            {/* The handle under the name (no cosmetic title — those are retired from display). */}
            {friend?.handle ? (
              <Text style={styles.handle} numberOfLines={1}>
                @{friend.handle}
              </Text>
            ) : null}
          </View>
        </Pressable>

        <ChatMuteButton muted={mute.muted} onToggle={() => void mute.toggle()} />

        <SpaceIconButton onPress={() => setMoreOpen(true)} label="More options">
          <UiGlyph name="more" size={18} color={Colors.ink} />
        </SpaceIconButton>
      </View>

      <View style={styles.body}>
        {/* The guardrails speak for themselves here. dm_open_thread refuses a non-friend or a
            blocked pair, and when it does, its message IS the screen — an empty thread with a live
            composer would invite a send that can only fail. */}
        {thread.error && !thread.threadId ? (
          <View style={styles.blocked}>
            <Text style={styles.blockedText}>{thread.error}</Text>
          </View>
        ) : (
          <>
            {thread.error ? <Text style={styles.error}>{thread.error}</Text> : null}

            {thread.loading && thread.messages.length === 0 ? (
              <View style={styles.loading}>
                <ActivityIndicator color={Colors.navEmber} />
              </View>
            ) : (
              <FlatList
                ref={listRef}
                data={thread.messages}
                keyExtractor={(item) => item.id}
                style={styles.flatlist}
                contentContainerStyle={styles.list}
                onContentSizeChange={scrollToEnd}
                onScroll={onListScroll}
                scrollEventThrottle={100}
                initialNumToRender={Math.max(12, Math.min(thread.messages.length, 60))}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={
                  !thread.loading ? (
                    <EmptyState title="No messages yet" body={`Say something to ${name}.`} />
                  ) : null
                }
                renderItem={({ item: row }) => {
                  const item = row as DmRow;
                  // Skip a kind this build has no renderer for. 0206 reserves 'challenge',
                  // 'invite' and 'cheer' and nothing writes them yet — but OTA is closed, so the
                  // shipped behaviour for an unknown kind has to be "render nothing", decided now.
                  // 0284's 'media' (attachments, no words) is the one new kind this build draws.
                  const kind = item.kind as string;
                  // Rewards are gone from DMs (the economy is retired): a reward share an older
                  // build sent is skipped, and a message that carried only that draws nothing.
                  const attachments = (Array.isArray(item.attachments) ? item.attachments : []).filter(
                    (a) => !CHAT_REWARD_KINDS.has(a?.kind)
                  );
                  // spec 23 §4: the "Where u at?" ask (ping_where_at). Its own card, no bubble.
                  if (kind === 'where_at') {
                    const own = item.sender_id === myUserId;
                    return (
                      <View style={[styles.msgRow, own && styles.msgRowOwn]}>
                        <View style={own ? styles.attachmentsOwn : undefined}>
                          <WhereAtCard
                            own={own}
                            senderId={item.sender_id}
                            senderName={item.profiles?.display_name ?? name}
                            friendName={name}
                            createdAt={item.created_at}
                            onLongPress={() => handleMore(item)}
                          />
                          <Text style={styles.time}>{formatRelativeTime(item.created_at)}</Text>
                        </View>
                      </View>
                    );
                  }
                  if (kind !== 'text' && !(kind === 'media' && attachments.length > 0)) return null;
                  const sharedPlace = UI_V2 && attachments.length === 0 ? parseSharedLocation(item.body) : null;
                  // The tray's card shares (live location, cheer, session, poll, vote, Afterglow)
                  // are text bodies an old build shows as a sentence; this build draws the card.
                  const card = UI_V2 && attachments.length === 0 && !sharedPlace ? parseDmCard(item.body) : null;
                  // spec 24 §8 · a GIPHY GIF, the same kind of text body (lib/giphy.ts).
                  const gif = attachments.length === 0 && !sharedPlace && !card ? parseGifBody(item.body) : null;
                  const hasText = Boolean(item.body?.trim()) && !sharedPlace && !card && !gif;
                  const isOwn = item.sender_id === myUserId;
                  // The joined author, with the header profile as the fallback: a row fetched
                  // before `friend` landed still has its own `profiles`, and `friend` still covers
                  // a row whose embed came back null.
                  const senderName = item.profiles?.display_name ?? name;
                  return (
                    <View style={[styles.msgRow, isOwn && styles.msgRowOwn]}>
                      {/* WS1 · the author wears their gear here too. `motion="reduced"` for the
                          same reason the friends list uses it: a thread is a list, and thirty
                          breathing auras scrolling past is noise, not identity. */}
                      {!isOwn && (
                        <View style={styles.avatar}>
                          <CosmeticAvatar
                            userId={item.sender_id}
                            name={senderName}
                            avatarUrl={item.profiles?.avatar_url ?? friend?.avatar_url}
                            loadout={loadouts[item.sender_id] ?? {}}
                            size={30}
                            motion="reduced"
                          />
                        </View>
                      )}
                      <View style={styles.msgBody}>
                        {sharedPlace ? (
                          <Pressable onLongPress={() => handleMore(item)} style={isOwn && styles.attachmentsOwn}>
                            <SharedLocationCard placeName={sharedPlace} own={isOwn} />
                            <Text style={styles.time}>{formatRelativeTime(item.created_at)}</Text>
                          </Pressable>
                        ) : null}
                        {card ? (
                          <View style={isOwn && styles.attachmentsOwn}>
                            <DmCardView
                              card={card}
                              own={isOwn}
                              senderName={senderName}
                              createdAt={item.created_at}
                              tally={pollTallies.get(item.id)}
                              onVote={(option, question) => void sendVote(option, question)}
                              onOpenMap={() => router.navigate('/map' as never)}
                              onOpenPost={(postId) => router.push({ pathname: '/agora/[id]', params: { id: postId } })}
                              onLongPress={() => handleMore(item)}
                              loadout={loadouts[item.sender_id]}
                            />
                            {card.type !== 'vote' ? (
                              <Text style={styles.time}>{formatRelativeTime(item.created_at)}</Text>
                            ) : null}
                          </View>
                        ) : null}
                        {gif ? (
                          <View style={isOwn && styles.attachmentsOwn}>
                            <ChatGif gif={gif} onLongPress={() => handleMore(item)} />
                            <Text style={styles.time}>{formatRelativeTime(item.created_at)}</Text>
                          </View>
                        ) : null}
                        {hasText ? (
                        <Pressable
                          onLongPress={() => handleMore(item)}
                          style={[styles.bubble, isOwn ? styles.bubbleOwn : styles.bubbleOther]}>
                          {/* Painted UNDERNEATH via absoluteFill rather than as the Pressable's
                              background, because the bubble's corners are ASYMMETRIC and EmberFill
                              takes one radius. The parent clips with `overflow: 'hidden'`, so the
                              gradient takes the bubble's real shape including the 5px tail. */}
                          {isOwn && (
                            <View style={StyleSheet.absoluteFill} pointerEvents="none">
                              <EmberFill style={styles.ownFill} radius={0} direction="diagonal" />
                            </View>
                          )}
                          <Text style={styles.bubbleBody}>{item.body}</Text>
                          {attachments.length === 0 ? (
                            <Text style={[styles.time, isOwn && styles.timeOwn]}>
                              {formatRelativeTime(item.created_at)}
                            </Text>
                          ) : null}
                        </Pressable>
                        ) : null}
                        {/* 0284 · what the message carries, under its words (or alone, for a
                            'media' row). Long-press reaches the same sheet as the bubble's; the
                            time moves under the last thing drawn. */}
                        {attachments.length > 0 ? (
                          <Pressable
                            onLongPress={() => handleMore(item)}
                            style={[styles.attachments, isOwn && styles.attachmentsOwn]}>
                            <ChatAttachmentList
                              attachments={attachments}
                              scope="dm"
                              messageId={item.id}
                              onLongPress={() => handleMore(item)}
                            />
                            <Text style={styles.time}>{formatRelativeTime(item.created_at)}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                }}
              />
            )}

            {/* The campfire composer: a pill field on a translucent shelf, and a send button that
                is LIT only when there is something to send — now ChatComposer, which adds the
                Agora's attach row when the server has 0284 and is the old text box when not. */}
            <ChatComposer
              scope="dm"
              roomId={thread.threadId}
              userId={myUserId}
              rich={rich}
              placeholder={`Message ${name}…`}
              initialDraft={typeof draft === 'string' ? draft.slice(0, 500) : undefined}
              bottomInset={insets.bottom}
              onSendText={sendText}
              // The realtime INSERT is the sender's own echo and arrives on the same channel, but a
              // refetch here means the bubble lands even if the socket is asleep — which on a cold
              // Android resume it often is.
              onSent={thread.refetch}
              // v2 · the (+) is the full attachment picker, and Challenge is one of its tiles, so
              // the separate challenge "+" beside the field stands down.
              v2={
                UI_V2
                  ? {
                      onChallenge: friendId ? handleChallenge : undefined,
                      friend: friendId ? { id: friendId, name: friend?.display_name ?? 'your friend' } : undefined,
                    }
                  : undefined
              }
              leading={
                UI_V2 ? undefined : (
                // The campfire's "+" next to the composer, here a straight line to a 1:1 duel with
                // this friend — the same params friend-profile's Challenge button sends, so it is
                // the one challenge flow, not a fork of it.
                <Pressable
                  onPress={handleChallenge}
                  disabled={!friendId}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Challenge ${name}`}
                  style={[styles.send, styles.plus]}>
                  <UiGlyph name="add" size={18} color={Colors.ink} />
                </Pressable>
                )
              }
            />
          </>
        )}
      </View>

      <ReportBlockSheet
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        onReport={() => router.push(`/report?userId=${friendId}`)}
        onBlock={handleBlock}
      />

      <ChatMessageSheet
        visible={sheetFor !== null}
        own={sheetFor?.sender_id === myUserId}
        onClose={() => setSheetFor(null)}
        onDelete={async () => {
          if (!sheetFor) return;
          try {
            await chatDeleteMyMessage('dm', sheetFor.id);
            await thread.refetch();
          } catch (e) {
            Alert.alert('Could not delete', getErrorMessage(e, 'Try again.'));
            throw e;
          }
        }}
        onReport={async (reason) => {
          if (!sheetFor) return;
          try {
            await reportChatMessage('dm', sheetFor.id, reason);
          } catch (e) {
            Alert.alert('Could not report', getErrorMessage(e, 'Try again.'));
            throw e;
          }
        }}
        onBlock={() => void handleBlock()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingHorizontal: Spacing.three,
    paddingBottom: Spacing.twelve,
    borderBottomWidth: 1,
    borderBottomColor: Colors.spaceLine,
  },
  who: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  whoText: {
    flex: 1,
  },
  v2Dot: { position: 'absolute', right: -2, bottom: -2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  listening: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },
  name: {
    fontFamily: Fonts.black,
    fontSize: 17,
    color: Colors.ink,
  },
  handle: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: Colors.spaceDim,
  },
  body: {
    flex: 1,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blocked: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.six,
  },
  blockedText: {
    fontFamily: Fonts.body,
    fontSize: 15,
    color: Colors.spaceDim,
    textAlign: 'center',
  },
  error: {
    fontFamily: Fonts.body,
    color: Colors.danger,
    textAlign: 'center',
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.two,
  },
  flatlist: {
    flex: 1,
  },
  list: {
    padding: Spacing.three,
    gap: Spacing.two,
  },
  // ── the bubbles, straight off circle-timeline.tsx ───────────────────────────────────
  msgRow: {
    flexDirection: 'row',
    gap: 9,
    maxWidth: '86%',
  },
  msgRowOwn: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  avatar: {
    // No fixed box, no clip: CosmeticAvatar draws its own circle and needs room OUTSIDE it for the
    // halo ring and the flare, which an overflow:hidden 30x30 wrapper would have cut off.
    alignItems: 'center',
    justifyContent: 'center',
    // Sits at the bottom of a multi-line bubble.
    alignSelf: 'flex-end',
  },
  msgBody: {
    flexShrink: 1,
  },
  senderLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    marginBottom: 2,
  },
  bubble: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    gap: 2,
  },
  // Asymmetric "tail" corner — the squared corner points toward whoever's side the bubble came
  // from, which is how you tell the two sides apart at a glance.
  bubbleOther: {
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 14,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  bubbleOwn: {
    // The solid coral stays as the UNDER-colour: EmberFill needs one layout pass to measure
    // before it can paint, and a transparent bubble for that frame would flash.
    backgroundColor: Colors.coral,
    overflow: 'hidden',
    // The tail tucks toward the composer, bottom-right — mock 174's `.mine`.
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 5,
    shadowColor: Colors.coral,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.32,
    shadowRadius: 18,
    elevation: 6,
  },
  ownFill: {
    flex: 1,
  },
  bubbleBody: {
    fontFamily: Fonts.body,
    fontSize: 15,
    // Both sides. The ember fill is dark enough at the coral end and the cream reads on it; a
    // tinted body colour is what made this screen look like orange-on-orange.
    color: Colors.ink,
  },
  time: {
    fontFamily: Fonts.body,
    fontSize: 10,
    color: Colors.spaceDim,
  },
  timeOwn: {
    color: 'rgba(255,255,255,0.75)',
  },
  // 0284 · the attachments column under a bubble (or alone, for a media-only message). Not a
  // bubble itself: a photo or a shared session is its own panel and reads wrong inside the ember.
  attachments: {
    gap: 2,
    marginTop: 4,
    alignItems: 'flex-start',
  },
  attachmentsOwn: {
    alignItems: 'flex-end',
  },
  // ── the composer's challenge button (the shelf itself is ChatComposer's now) ──
  send: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plus: {
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
});
