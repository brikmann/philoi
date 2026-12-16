import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppTopBar } from '@/components/nav/app-top-bar';
import { Icon } from '@/components/ui/icon';
import { V2Section } from '@/components/v2/composer-blocks';
import { V2 } from '@/components/v2/tokens';
import { useChatSupport } from '@/hooks/use-chat-support';
import { useGatedInterval } from '@/hooks/use-motion-active';
import { chatLiveKey, fetchChatLiveNow, fetchMyChats } from '@/lib/api/chat';
import { fetchPendingFriendRequests, respondFriendRequest, type PendingFriendRequest } from '@/lib/api/friend-requests';
import { fetchMySocialChats, type SocialChat } from '@/lib/api/social-chats';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { formatRelativeTime } from '@/lib/format';

import { PresenceDot, PresenceText } from './presence-dot';
import { presenceLine, useChatPresence } from './use-chat-presence';

// CHAT v2 · THE LIST (agent 10, direction §6 "Chat"). Behind UI_V2; (tabs)/chat.tsx picks this or
// the v1 ChatsHub.
//
//   · Pinned campfire(s) on top, as cards: a campfire is the crew's home base, so it earns the top.
//   · Then DMs + forests (house/group chats), newest first, never ranked.
//   · Live-on-campus dots on DM avatars (get_presence + friends_on_map, one batch per refresh) and
//     a "N locked in" ember line on rooms (get_chat_live_now, 0291).
//   · Segmented All / Groups / Requests. Requests = incoming friend requests (DMs are friends-only,
//     so a request IS the thing that stands between you and a new conversation), answered inline.
//
// Same reads as v1 (get_my_chats, falling back to the pre-0284 assembly). No new store.

type Segment = 'all' | 'groups' | 'requests';
const SEGMENTS: { key: Segment; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'groups', label: 'Groups' },
  { key: 'requests', label: 'Requests' },
];

const LIVE_POLL_MS = 45_000;

type CampfireChat = Extract<SocialChat, { kind: 'campfire' }>;
const isCampfire = (c: SocialChat): c is CampfireChat => c.kind === 'campfire';
const MAX_PINNED = 3;

export function ChatListV2() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const rich = useChatSupport() === true;

  const [chats, setChats] = useState<SocialChat[] | null>(null);
  const [requests, setRequests] = useState<PendingFriendRequest[]>([]);
  const [live, setLive] = useState<Map<string, number>>(() => new Map());
  const [segment, setSegment] = useState<Segment>('all');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [focused, setFocused] = useState(false);
  const [busyRequest, setBusyRequest] = useState<string | null>(null);

  const loadLive = useCallback(async () => {
    try {
      setLive(await fetchChatLiveNow());
    } catch {
      // A dot is flavour. Keep the last ones.
    }
  }, []);

  const load = useCallback(async () => {
    if (!userId) return;
    void loadLive();
    fetchPendingFriendRequests()
      .then((r) => setRequests(r.filter((x) => x.direction === 'incoming')))
      .catch(() => {});
    try {
      const fromServer = await fetchMyChats(userId).catch(() => null);
      setChats(fromServer ?? (await fetchMySocialChats(userId)));
    } catch {
      setChats((prev) => prev ?? []);
    }
  }, [userId, loadLive]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void load();
      return () => setFocused(false);
    }, [load])
  );
  useGatedInterval(loadLive, LIVE_POLL_MS, focused && !!userId);

  const dmFriendIds = useMemo(
    () => (chats ?? []).flatMap((c) => (c.kind === 'dm' ? [c.friendId] : [])),
    [chats]
  );
  const presence = useChatPresence(dmFriendIds);

  const { pinned, rest } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = (chats ?? [])
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (c.lastLine ?? '').toLowerCase().includes(q))
      .sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? ''));
    const campfires = all.filter(isCampfire);
    const pin = campfires.slice(0, MAX_PINNED);
    const pinIds = new Set(pin.map((c) => c.id));
    const others = all.filter((c) => !(c.kind === 'campfire' && pinIds.has(c.id)));
    return {
      pinned: pin,
      rest: segment === 'groups' ? others.filter((c) => c.kind !== 'dm') : others,
    };
  }, [chats, query, segment]);

  function open(chat: SocialChat) {
    if (chat.kind === 'campfire') router.push(`/group/${chat.id}`);
    else if (chat.kind === 'forest')
      router.push(
        (rich
          ? { pathname: '/forest-chat/[id]', params: { id: chat.id } }
          : { pathname: '/forest/[id]', params: { id: chat.id } }) as never
      );
    else router.push({ pathname: '/dm/[friendId]', params: { friendId: chat.friendId } });
  }

  async function answer(req: PendingFriendRequest, accept: boolean) {
    setBusyRequest(req.request_user_id);
    try {
      await respondFriendRequest(req.request_user_id, accept);
      setRequests((prev) => prev.filter((r) => r.request_user_id !== req.request_user_id));
      if (accept) void load();
    } catch (e) {
      Alert.alert('That didn’t go through', getErrorMessage(e, 'Try again.'));
    } finally {
      setBusyRequest(null);
    }
  }

  const refresh = (
    <RefreshControl
      refreshing={refreshing}
      tintColor={V2.dim}
      onRefresh={async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
      }}
    />
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* One DM entry point on this tab: New message. The global Messages plane would open a
          second list of the same DMs, so it is off here (device audit B). */}
      <AppTopBar
        title="Messages"
        showMessages={false}
        right={
          <Pressable
            onPress={() => router.push('/people')}
            hitSlop={8}
            style={styles.newBtn}
            accessibilityRole="button"
            accessibilityLabel="New message">
            <Ionicons name="create-outline" size={17} color={V2.ink} />
          </Pressable>
        }
      />

      <View style={styles.search}>
        <Ionicons name="search" size={14} color={V2.dim} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search chats"
          placeholderTextColor={V2.dim}
          style={styles.searchInput}
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search chats"
        />
      </View>

      <View style={styles.segment} accessibilityRole="tablist">
        {SEGMENTS.map((s) => {
          const on = s.key === segment;
          const badge = s.key === 'requests' && requests.length > 0 ? requests.length : 0;
          return (
            <Pressable
              key={s.key}
              onPress={() => setSegment(s.key)}
              style={[styles.segItem, on && styles.segOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}>
              <Text style={[styles.segText, on && styles.segTextOn]}>{s.label}</Text>
              {badge > 0 ? (
                <View style={styles.segBadge}>
                  <Text style={styles.segBadgeText}>{badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {chats === null ? (
        <ActivityIndicator color={V2.ember} style={styles.loader} />
      ) : segment === 'requests' ? (
        <ScrollView contentContainerStyle={styles.list} refreshControl={refresh}>
          {requests.length === 0 ? (
            <Empty title="No requests" body="Friend requests land here. Accept one and you can message them." />
          ) : (
            requests.map((r) => (
              <View key={r.request_user_id} style={styles.row}>
                <Face name={r.display_name} url={r.avatar_url} />
                <View style={styles.rowText}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {r.display_name}
                  </Text>
                  <Text style={styles.rowLine} numberOfLines={1}>
                    {r.mutual_circle_name
                      ? `In ${r.mutual_circle_name}`
                      : r.mutual_count > 0
                        ? `${r.mutual_count} mutual`
                        : r.handle
                          ? `@${r.handle}`
                          : 'Wants to be friends'}
                  </Text>
                </View>
                {busyRequest === r.request_user_id ? (
                  <ActivityIndicator color={V2.ember} />
                ) : (
                  <View style={styles.reqActions}>
                    <Pressable
                      onPress={() => void answer(r, false)}
                      style={styles.reqGhost}
                      accessibilityRole="button"
                      accessibilityLabel={`Decline ${r.display_name}`}>
                      <Ionicons name="close" size={16} color={V2.dim} />
                    </Pressable>
                    <Pressable
                      onPress={() => void answer(r, true)}
                      style={styles.reqAccept}
                      accessibilityRole="button"
                      accessibilityLabel={`Accept ${r.display_name}`}>
                      <Text style={styles.reqAcceptText}>Accept</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ))
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.list} refreshControl={refresh} keyboardShouldPersistTaps="handled">
          {pinned.length > 0 ? (
            <>
              <V2Section>{pinned.length === 1 ? 'Your campfire' : 'Your campfires'}</V2Section>
              {pinned.map((c) => (
                <PinnedCampfire key={c.id} chat={c} live={live.get(chatLiveKey(c)) ?? 0} onPress={() => open(c)} />
              ))}
            </>
          ) : null}

          {rest.length > 0 ? (
            <V2Section>{segment === 'groups' ? 'Groups & houses' : 'Messages'}</V2Section>
          ) : null}
          {rest.map((c) => {
            const p = c.kind === 'dm' ? presence.get(c.friendId) : undefined;
            const roomLive = c.kind !== 'dm' ? (live.get(chatLiveKey(c)) ?? 0) : 0;
            const line =
              c.kind === 'dm'
                ? // Live tiers only on the list; "Active 7m ago" is the thread header's job.
                  p?.state
                  ? presenceLine(p, formatRelativeTime)
                  : null
                : roomLive > 0
                  ? `${roomLive} locked in now`
                  : null;
            const unread = c.unread ?? 0;
            return (
              <Pressable
                key={`${c.kind}:${c.id}`}
                onPress={() => open(c)}
                style={styles.row}
                accessibilityRole="button"
                accessibilityLabel={`${c.name}${unread > 0 ? `, ${unread} unread` : ''}`}>
                <View>
                  {c.kind === 'dm' ? <Face name={c.name} url={c.avatarUrl} /> : <RoomTile kind={c.kind} />}
                  {c.kind === 'dm' ? (
                    <PresenceDot presence={p} style={styles.faceDot} />
                  ) : roomLive > 0 ? (
                    <View style={[styles.faceDot, styles.roomDot]} />
                  ) : null}
                </View>
                <View style={styles.rowText}>
                  <View style={styles.rowTop}>
                    <Text style={[styles.rowName, unread > 0 && styles.rowNameUnread]} numberOfLines={1}>
                      {c.name}
                    </Text>
                    {c.lastAt ? <Text style={styles.rowTime}>{formatRelativeTime(c.lastAt)}</Text> : null}
                  </View>
                  {line ? (
                    c.kind === 'dm' ? (
                      <PresenceText line={line} presence={p} />
                    ) : (
                      <Text style={[styles.rowLine, { color: V2.ember2 }]} numberOfLines={1}>
                        {line}
                      </Text>
                    )
                  ) : null}
                  <Text style={[styles.rowLine, unread > 0 && styles.rowLineUnread]} numberOfLines={1}>
                    {c.lastLine ?? (c.kind === 'forest' ? `${c.memberCount} members` : 'Say hi')}
                  </Text>
                </View>
                {unread > 0 ? (
                  <View style={styles.unread}>
                    <Text style={styles.unreadText}>{unread > 99 ? '99+' : unread}</Text>
                  </View>
                ) : c.muted ? (
                  <Ionicons name="notifications-off" size={14} color={V2.dim} />
                ) : null}
              </Pressable>
            );
          })}

          {pinned.length === 0 && rest.length === 0 ? (
            query.trim() ? (
              <Empty title="Nothing matches" body="Try another name." />
            ) : segment === 'groups' ? (
              <Empty title="No groups yet" body="Join a campfire or a forest to get its chat." cta="Find a campfire" onCta={() => router.push('/campfires')} />
            ) : (
              <Empty title="No chats yet" body="Message a friend, or join a campfire for a group chat." cta="Find people" onCta={() => router.push('/people')} />
            )
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

function PinnedCampfire({ chat, live, onPress }: { chat: CampfireChat; live: number; onPress: () => void }) {
  const unread = chat.unread ?? 0;
  return (
    <Pressable onPress={onPress} style={styles.pinCard} accessibilityRole="button" accessibilityLabel={`Open ${chat.name}`}>
      <View style={styles.pinTile}>
        <Icon name="campfire" size={26} color={V2.ember2} />
      </View>
      <View style={styles.rowText}>
        <View style={styles.rowTop}>
          <Text style={styles.pinName} numberOfLines={1}>
            {chat.name}
          </Text>
          <Ionicons name="pin" size={12} color={V2.ember2} />
        </View>
        {live > 0 ? (
          <View style={styles.pinLive}>
            <View style={styles.liveDot} />
            <Text style={styles.pinLiveText}>{live} locked in now</Text>
          </View>
        ) : null}
        <Text style={[styles.rowLine, unread > 0 && styles.rowLineUnread]} numberOfLines={1}>
          {chat.lastLine ?? 'No messages yet'}
        </Text>
      </View>
      {unread > 0 ? (
        <View style={styles.unread}>
          <Text style={styles.unreadText}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Face({ name, url, size = 46 }: { name: string; url: string | null; size?: number }) {
  const r = size / 2;
  if (url) return <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: r }} contentFit="cover" />;
  return (
    <View style={[styles.faceFallback, { width: size, height: size, borderRadius: r }]}>
      <Text style={styles.faceInitial}>{(name.trim()[0] ?? '?').toUpperCase()}</Text>
    </View>
  );
}

// Rooms draw a glyph for what they ARE (campfire / forest), never the stored emoji — the chat UI
// carries no emoji icons (device audit B).
function RoomTile({ kind }: { kind: 'campfire' | 'forest' }) {
  return (
    <View style={styles.roomTile}>
      <Icon name={kind === 'forest' ? 'forest' : 'campfire'} size={22} color={kind === 'forest' ? '#39D98A' : V2.ember2} />
    </View>
  );
}

function Empty({ title, body, cta, onCta }: { title: string; body: string; cta?: string; onCta?: () => void }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {cta && onCta ? (
        <Pressable onPress={onCta} style={styles.emptyCta} accessibilityRole="button">
          <Text style={styles.emptyCtaText}>{cta}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  newBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 4,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  searchInput: { flex: 1, color: V2.ink, fontSize: 14, paddingVertical: 0 },
  segment: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 10,
    padding: 3,
    gap: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  segItem: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 999 },
  segOn: { backgroundColor: V2.ember },
  segText: { color: V2.dim, fontSize: 13, fontWeight: '700' },
  segTextOn: { color: V2.ctaInk },
  segBadge: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: V2.gold, alignItems: 'center', justifyContent: 'center' },
  segBadgeText: { color: V2.ctaInk, fontSize: 10.5, fontWeight: '800' },
  loader: { marginTop: 40 },
  list: { paddingHorizontal: 16, paddingBottom: 120 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowName: { flex: 1, color: V2.ink, fontSize: 15, fontWeight: '600' },
  rowNameUnread: { fontWeight: '800' },
  rowTime: { color: V2.dim, fontSize: 11.5 },
  rowLine: { color: V2.dim, fontSize: 13 },
  rowLineUnread: { color: V2.ink, fontWeight: '600' },
  faceDot: { position: 'absolute', right: -1, bottom: -1 },
  roomDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: V2.ember, borderWidth: 2, borderColor: V2.bg },
  faceFallback: { backgroundColor: V2.cardSolid, borderWidth: 1, borderColor: V2.line, alignItems: 'center', justifyContent: 'center' },
  faceInitial: { color: V2.ink, fontSize: 17, fontWeight: '800' },
  roomTile: {
    width: 46,
    height: 46,
    borderRadius: 13,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unread: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: V2.ember, alignItems: 'center', justifyContent: 'center' },
  unreadText: { color: V2.ctaInk, fontSize: 11.5, fontWeight: '800' },
  pinCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    marginBottom: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,122,47,0.35)',
    backgroundColor: 'rgba(255,122,47,0.07)',
  },
  pinTile: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: 'rgba(255,122,47,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,176,90,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinName: { flex: 1, color: V2.ink, fontSize: 16, fontWeight: '800' },
  pinLive: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: V2.ember },
  pinLiveText: { color: V2.ember2, fontSize: 12, fontWeight: '700' },
  reqActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  reqGhost: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: V2.line, alignItems: 'center', justifyContent: 'center' },
  reqAccept: { paddingHorizontal: 14, height: 34, borderRadius: 999, backgroundColor: V2.ember, alignItems: 'center', justifyContent: 'center' },
  reqAcceptText: { color: V2.ctaInk, fontSize: 13, fontWeight: '800' },
  empty: { alignItems: 'center', paddingTop: 48, paddingHorizontal: 24, gap: 6 },
  emptyTitle: { color: V2.ink, fontSize: 16, fontWeight: '800' },
  emptyBody: { color: V2.dim, fontSize: 13.5, textAlign: 'center' },
  emptyCta: { marginTop: 10, paddingHorizontal: 18, height: 40, borderRadius: 999, backgroundColor: V2.ember, justifyContent: 'center' },
  emptyCtaText: { color: V2.ctaInk, fontSize: 14, fontWeight: '800' },
});
