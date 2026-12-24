import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AgoraCommentsSheet } from '@/components/agora/agora-comments-sheet';
import { ClubWeekCard } from '@/components/club/club-week-card';
import { ForestBrandingSheet } from '@/components/discover/branding-editor';
import { ForestAvatar, ForestSheet, SheetRow } from '@/components/forests/forest-bits';
import { ForestCampfireSheet } from '@/components/forests/forest-campfire-sheet';
import { ForestReportSheet } from '@/components/forests/forest-report-sheet';
import {
  CampfireTile,
  CircleLogo,
  KindPill,
  LIVE_GREEN,
  RoomLiveLine,
  RoomTile,
  circleStatLine,
} from '@/components/forests/kinds';
import { logKindOf, LogPostCard, StudyMoment } from '@/components/log/log-post-card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { ScreenBackground } from '@/components/ui/screen-background';
import { SPACE_GUTTER, SpaceButton, SpaceEmpty, SpaceHeader } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useChatSupport } from '@/hooks/use-chat-support';
import { usePublicLoadouts } from '@/hooks/use-public-loadouts';
import { onAgoraPost } from '@/lib/agora-just-posted';
import { blockAgoraUser, fetchAgoraItem, reportAgora } from '@/lib/api/agora';
import { brandColorFor } from '@/lib/api/branding';
import { fetchRoomWeek, type RoomWeek } from '@/lib/api/club';
import { fetchDiscoverRooms } from '@/lib/api/discover';
import {
  closeForest,
  fetchForest,
  fetchForestFeed,
  joinForest,
  leaveForest,
  removeForestMember,
  removeForestPost,
  respondForestRequest,
} from '@/lib/api/forests';
import { joinGroupWithCode, requestToJoinGroup } from '@/lib/api/groups';
import { useAuth } from '@/lib/auth/auth-context';
import { openComposer } from '@/lib/compose/open-composer';
import { getErrorMessage } from '@/lib/errors';
import { withPostMeta } from '@/lib/log-meta';
import { logItemKey, useLogSaves } from '@/lib/log-saves';
import type { AgoraItem } from '@/types/database';
import type { ForestCampfire, ForestDetail, ForestMember } from '@/types/social';

// A CIRCLE (spec 26 §C, mock §2; the DB still calls it a forest). A Circle answers WHO: your people,
// persistent and async. So the page is the people and what they post, not a live dashboard.
//
//   Header  cover · purple logo square · name · ONE stat line ("412 members · 3 out now") · purpose ·
//           Joined ✓ / Chat / ＋ Post. Nothing else: the club's weekly hours and the standings switch
//           moved into ⋯ → Insights (members only; the switch is the owner's), and the
//           "Start a campfire" row moved down into the Rooms tab.
//   Tabs    Posts · Rooms · Members · Events.
//           · Posts   the Log's own cards (LogPostCard / StudyMoment), so a circle post looks the same
//                     everywhere it shows up.
//           · Rooms   the commitment funnel: rooms in this circle someone is locked in at right now
//                     (green dot), then its campfires (ember flame, Ask / Join), then one dashed
//                     "＋ Start a campfire".
//           · Members everyone, with the owner's waiting-to-join list on top.
//           · Events  no model yet; it says so and points at the chat.
//
// "＋ Post" opens the one composer (/compose) with Posting to = this circle (openComposer, spec 26 §E).
//
// Moderation is unchanged: owners approve requests, remove members and posts, close the circle;
// anyone can report it. Every menu is a sheet (Android drops an Alert's fourth button silently).
//
// A request-only circle you haven't been let into returns can_read=false: the header and the request
// button only, nothing of what's inside.

type Tab = 'posts' | 'rooms' | 'members' | 'events';
const TABS: { key: Tab; label: string }[] = [
  { key: 'posts', label: 'Posts' },
  { key: 'rooms', label: 'Rooms' },
  { key: 'members', label: 'Members' },
  { key: 'events', label: 'Events' },
];

const FEED_PAGE = 20;

type ForestBrand = ForestDetail & { logo_url?: string | null; brand_color?: string | null };

export default function CircleScreen() {
  const router = useRouter();
  // `open=chat` is what 0284's forest_message push carries: an installed build without the room
  // chat lands here, a build with it goes on into the chat.
  const { id, open } = useLocalSearchParams<{ id: string; open?: string }>();
  const { profile } = useAuth();
  const chatSupported = useChatSupport() === true;
  const { isSaved, toggle: toggleSave } = useLogSaves();

  const [forest, setForest] = useState<ForestBrand | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'failed'>('loading');
  const [feed, setFeed] = useState<AgoraItem[]>([]);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const [feedDone, setFeedDone] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Live lock-ins per room/campfire id (get_discoverable_rooms' online_count). Absent = not listed. */
  const [liveById, setLiveById] = useState<Record<string, { online: number; last: string | null }>>({});

  const [menuOpen, setMenuOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [brandingOpen, setBrandingOpen] = useState(false);
  const [campfireOpen, setCampfireOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [commentsFor, setCommentsFor] = useState<AgoraItem | null>(null);
  const [postFor, setPostFor] = useState<AgoraItem | null>(null);
  const [memberFor, setMemberFor] = useState<ForestMember | null>(null);
  const [removeMemberFor, setRemoveMemberFor] = useState<ForestMember | null>(null);
  const [roomWeek, setRoomWeek] = useState<RoomWeek | null>(null);
  const [tab, setTab] = useState<Tab>('posts');

  const runId = useRef(0);

  const load = useCallback(async () => {
    if (!id) return;
    const run = (runId.current += 1);
    try {
      const f = (await fetchForest(id)) as ForestBrand | null;
      if (run !== runId.current) return;
      if (!f) {
        setState('missing');
        return;
      }
      setForest(f);
      setState('ready');
      // Insights (⋯): the club's week + standings flag. Failing alone just leaves the row out.
      fetchRoomWeek('forest', id)
        .then((w) => {
          if (run === runId.current) setRoomWeek(w);
        })
        .catch(() => {});
      if (f.can_read && (f.campfires ?? []).length > 0) {
        // Who's locked in where, for the Rooms tab. A private campfire isn't listed; it stays a campfire.
        fetchDiscoverRooms(undefined, 100)
          .then((rows) => {
            if (run !== runId.current) return;
            const next: Record<string, { online: number; last: string | null }> = {};
            for (const r of rows) next[r.id] = { online: r.online_count, last: r.last_activity_at };
            setLiveById(next);
          })
          .catch(() => {});
      }
      if (f.can_read) {
        // The feed failing alone leaves the rest of the circle usable, but it says it failed: read as
        // "Nothing posted yet", a failed load looked exactly like a post that never went out.
        let rows: AgoraItem[];
        try {
          rows = await withPostMeta(await fetchForestFeed(id, null, FEED_PAGE));
        } catch (e) {
          if (run !== runId.current) return;
          console.warn('[circle] feed failed to load', e);
          setFeedError(getErrorMessage(e, 'Could not load the posts.'));
          setFeedLoaded(true);
          return;
        }
        if (run !== runId.current) return;
        setFeedError(null);
        setFeed(rows);
        setFeedDone(rows.length < FEED_PAGE);
        setFeedLoaded(true);
      } else {
        setFeed([]);
        setFeedLoaded(true);
      }
    } catch {
      if (run === runId.current) setState((s) => (s === 'ready' ? s : 'failed'));
    }
  }, [id]);

  // On focus, so a post you just wrote or a campfire you just joined shows on the way back.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  // A post made from "＋ Post" (openComposer, lane = this circle) lands on top the moment the
  // composer announces it — the focus refetch above may run before its upload has finished.
  useEffect(
    () =>
      onAgoraPost(({ id: postId, itemType, channel }) => {
        if (!id || channel !== `forest:${id}`) return;
        setTab('posts');
        fetchAgoraItem(postId, itemType)
          .then((item) => (item ? withPostMeta([item]) : []))
          .then(([item]) => {
            if (!item) return;
            setFeed((prev) => [item, ...prev.filter((i) => i.id !== item.id)]);
            setFeedLoaded(true);
          })
          .catch(() => {
            // It posted; the next focus refetch shows it.
          });
      }),
    [id]
  );

  const authorIds = useMemo(() => feed.map((i) => i.user_id), [feed]);
  const loadouts = usePublicLoadouts(authorIds);

  async function loadMore() {
    if (!id || loadingMore || feedDone || feed.length === 0) return;
    setLoadingMore(true);
    try {
      const last = feed[feed.length - 1];
      const rows = await withPostMeta(await fetchForestFeed(id, { created_at: last.created_at, id: last.id }, FEED_PAGE));
      const seen = new Set(feed.map((i) => i.id));
      setFeed((prev) => [...prev, ...rows.filter((r) => !seen.has(r.id))]);
      setFeedDone(rows.length < FEED_PAGE);
    } catch {
      setFeedDone(true);
    } finally {
      setLoadingMore(false);
    }
  }

  /** Every write here ends the same way: run it, say why if it failed, re-read the circle. */
  async function act(fn: () => Promise<unknown>, failTitle: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      Alert.alert(failTitle, getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  const join = () => act(() => joinForest(id), 'Could not join');

  async function confirmLeave() {
    setLeaveOpen(false);
    await act(() => leaveForest(id), 'Could not leave');
  }

  async function confirmClose() {
    if (busy) return;
    setBusy(true);
    try {
      await closeForest(id);
      setCloseOpen(false);
      router.back();
    } catch (e) {
      setCloseOpen(false);
      Alert.alert('Could not close the circle', getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  async function openCampfire(c: ForestCampfire) {
    if (c.is_member) {
      router.push(`/group/${c.id}`);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      if (c.join_code) {
        // The circle's whole point: tap the code, land in the campfire.
        const group = await joinGroupWithCode(c.join_code);
        router.push(`/group/${group.id}`);
      } else if (c.privacy === 'gated') {
        await requestToJoinGroup(c.id);
        Alert.alert('Request sent', 'The campfire’s owner will let you in.');
      }
    } catch (e) {
      Alert.alert('Could not join', getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setBusy(false);
    }
  }

  function openProfile(userId: string) {
    if (userId === profile?.id) router.push('/profile');
    else router.push({ pathname: '/friend-profile', params: { userId } });
  }

  function tapMember(m: ForestMember) {
    // Owners get a menu (view / remove); everyone else goes straight to the profile.
    if (forest?.is_owner && m.user_id !== profile?.id) setMemberFor(m);
    else openProfile(m.user_id);
  }

  async function confirmRemoveMember() {
    const m = removeMemberFor;
    setRemoveMemberFor(null);
    if (!m) return;
    await act(() => removeForestMember(id, m.user_id), 'Could not remove');
  }

  async function removePost(item: AgoraItem) {
    try {
      await removeForestPost(item.id);
      setFeed((prev) => prev.filter((i) => i.id !== item.id));
    } catch (e) {
      Alert.alert('Could not remove', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  async function reportPost(item: AgoraItem) {
    if (!profile) return;
    try {
      await reportAgora({ reporterId: profile.id, reportedUserId: item.user_id, reason: 'Reported from a circle', postId: item.id });
      setFeed((prev) => prev.filter((i) => i.id !== item.id));
      Alert.alert('Reported', 'Thanks — we’ll take a look. You won’t see this post again.');
    } catch (e) {
      Alert.alert('Could not report', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  async function blockAuthor(item: AgoraItem) {
    if (!profile) return;
    try {
      await blockAgoraUser(profile.id, item.user_id);
      setFeed((prev) => prev.filter((i) => i.user_id !== item.user_id));
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  function compose() {
    if (!forest) return;
    openComposer({ lane: { kind: 'forest', id: forest.id, name: forest.name } });
  }

  const isMember = forest?.my_status === 'active';
  const isPending = forest?.my_status === 'pending';
  const postMine = postFor?.user_id === profile?.id;
  // 0284 · the circle chat, for members, on a server that has it.
  const canChat = chatSupported && isMember;

  function openChat() {
    if (!forest) return;
    router.push({ pathname: '/forest-chat/[id]', params: { id: forest.id } } as never);
  }

  // Once per circle, not per render: back from the chat must land on the circle, not bounce in again.
  const chatOpenedFor = useRef<string | null>(null);
  useEffect(() => {
    if (open !== 'chat' || !canChat || !forest || chatOpenedFor.current === forest.id) return;
    chatOpenedFor.current = forest.id;
    router.push({ pathname: '/forest-chat/[id]', params: { id: forest.id } } as never);
  }, [open, canChat, forest, router]);

  const onComment = useCallback((item: AgoraItem) => setCommentsFor(item), []);
  const onToggleSave = useCallback((item: AgoraItem) => toggleSave(logItemKey(item)), [toggleSave]);
  const onMore = useCallback((item: AgoraItem) => setPostFor(item), []);

  const campfires = forest?.campfires ?? [];
  const liveRooms = campfires
    .filter((c) => (liveById[c.id]?.online ?? 0) > 0)
    .sort((a, b) => (liveById[b.id]?.online ?? 0) - (liveById[a.id]?.online ?? 0));
  const liveIds = new Set(liveRooms.map((c) => c.id));
  const quietCampfires = campfires.filter((c) => !liveIds.has(c.id));
  const pendingCount = forest?.is_owner ? (forest.pending ?? []).length : 0;
  const showInsights = Boolean(isMember && roomWeek);

  if (state === 'loading' || state !== 'ready' || !forest) {
    return (
      <ScreenBackground>
        <SafeAreaView edges={['top']} style={styles.safeArea}>
          <SpaceHeader title="Circle" />
          {state === 'loading' ? (
            <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
          ) : (
            <View style={styles.emptyWrap}>
              <Icon name="friends" size={32} color={Colors.spaceDim} />
              <SpaceEmpty
                title={state === 'missing' ? 'This circle isn’t here anymore.' : 'Couldn’t reach this circle just now.'}
                action={
                  state === 'failed' ? (
                    <SpaceButton label="Try again" variant="secondary" onPress={() => void load()} style={styles.emptyBtn} />
                  ) : undefined
                }
              />
            </View>
          )}
        </SafeAreaView>
      </ScreenBackground>
    );
  }

  const coverColor = brandColorFor(forest.id, forest.brand_color);

  return (
    <ScreenBackground>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* ── header: cover, logo, name, one stat line, purpose, three buttons ── */}
        <View style={[styles.cover, { backgroundColor: coverColor }]}>
          {forest.cover_url ? (
            <Image source={{ uri: forest.cover_url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} accessible={false} />
          ) : null}
          <SafeAreaView edges={['top']} style={styles.coverBar}>
            <Chrome label="Back" onPress={() => (router.canGoBack() ? router.back() : router.navigate('/forests'))}>
              <UiGlyph name="back" size={18} color={Colors.ink} />
            </Chrome>
            <Chrome label="Circle options" onPress={() => setMenuOpen(true)}>
              <UiGlyph name="more" size={18} color={Colors.ink} />
            </Chrome>
          </SafeAreaView>
        </View>

        <View style={styles.head}>
          <View style={styles.headTop}>
            <CircleLogo
              id={forest.id}
              name={forest.name}
              emoji={forest.emoji}
              logoUrl={forest.logo_url}
              brandColor={forest.brand_color}
              size={62}
            />
            <View style={styles.headText}>
              <Text style={styles.name} numberOfLines={2}>
                {forest.name}
              </Text>
              <Text style={styles.stat} numberOfLines={1}>
                {circleStatLine(forest.member_count)}
                {forest.locked_in_now > 0 ? <Text style={styles.statLive}>{` · ${forest.locked_in_now} out now`}</Text> : null}
              </Text>
            </View>
          </View>
          {forest.purpose ? <Text style={styles.purpose}>{forest.purpose}</Text> : null}

          {isMember ? (
            <View style={styles.btnRow}>
              <HeadButton
                label="Joined ✓"
                onPress={forest.is_owner ? undefined : () => setLeaveOpen(true)}
                accessibilityLabel={forest.is_owner ? 'You started this circle' : 'Joined. Tap to leave'}
              />
              <HeadButton
                label="Chat"
                icon="chat"
                dim={!canChat}
                onPress={canChat ? openChat : undefined}
                accessibilityLabel={canChat ? 'Circle chat' : 'Circle chat is on its way'}
              />
              <HeadButton label="＋ Post" primary onPress={compose} accessibilityLabel="Post to this circle" />
            </View>
          ) : isPending ? (
            <View style={styles.btnRow}>
              <HeadButton label="Requested" accessibilityLabel="Your request is with the owner" />
            </View>
          ) : (
            <View style={styles.btnRow}>
              <HeadButton
                label={forest.visibility === 'request' ? 'Request to join' : 'Join'}
                primary
                busy={busy}
                onPress={() => void join()}
                accessibilityLabel={forest.visibility === 'request' ? 'Request to join this circle' : 'Join this circle'}
              />
            </View>
          )}

          {pendingCount > 0 ? (
            <Pressable onPress={() => setTab('members')} accessibilityRole="button" style={styles.pendingNote}>
              <Text style={styles.pendingText}>
                {pendingCount} waiting to join ›
              </Text>
            </Pressable>
          ) : null}
        </View>

        {!forest.can_read ? (
          <Text style={styles.locked}>
            {isPending
              ? 'Your request is with the owner. Once you’re in, its posts, rooms and members open up.'
              : 'This circle is request-to-join. Its posts, rooms and members open up once the owner lets you in.'}
          </Text>
        ) : (
          <>
            {/* ── Posts · Rooms · Members · Events ── */}
            <View style={styles.tabs} accessibilityRole="tablist">
              {TABS.map((t) => {
                const on = tab === t.key;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => setTab(t.key)}
                    style={styles.tab}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}>
                    <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
                    <View style={[styles.underline, on && styles.underlineOn]} />
                  </Pressable>
                );
              })}
            </View>

            {tab === 'posts' ? (
              <View style={styles.posts}>
                {!feedLoaded ? (
                  <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
                ) : feedError && feed.length === 0 ? (
                  <Pressable onPress={() => void load()} accessibilityRole="button" style={styles.pad}>
                    <Text style={styles.quiet}>{`The posts didn’t load — ${feedError} Tap to retry.`}</Text>
                  </Pressable>
                ) : feed.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyTitle}>{isMember ? 'Nothing posted yet' : 'No posts yet'}</Text>
                    <Text style={styles.quiet}>
                      {isMember ? 'Be the first: a photo from a run, a page you’re on, a session you just finished.' : 'Join to post here.'}
                    </Text>
                    {isMember ? <KindPill label="＋ Post" onPress={compose} style={styles.emptyCta} /> : null}
                  </View>
                ) : (
                  feed.map((item) => {
                    const props = {
                      item,
                      saved: isSaved(logItemKey(item)),
                      onComment,
                      onToggleSave,
                      onMore,
                      loadout: loadouts[item.user_id],
                    };
                    return logKindOf(item) === 'moment' ? (
                      <StudyMoment key={logItemKey(item)} {...props} />
                    ) : (
                      <LogPostCard key={logItemKey(item)} {...props} />
                    );
                  })
                )}
                {!feedDone && feed.length > 0 ? (
                  <Pressable style={styles.moreBtn} onPress={() => void loadMore()} disabled={loadingMore} accessibilityRole="button">
                    {loadingMore ? <ActivityIndicator color={Colors.spaceDim} /> : <Text style={styles.moreText}>Load more</Text>}
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {tab === 'rooms' ? (
              <View style={styles.pad}>
                <Text style={styles.sec}>Live now</Text>
                {liveRooms.length === 0 ? (
                  <Text style={styles.quiet}>Nobody in this circle is locked in together right now.</Text>
                ) : (
                  liveRooms.map((c) => (
                    <View key={c.id} style={styles.li}>
                      <Pressable
                        style={styles.liMain}
                        onPress={() => router.push({ pathname: '/room/[id]', params: { id: c.id } } as never)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${c.name}, room`}>
                        <RoomTile emoji={c.emoji} live />
                        <View style={styles.liText}>
                          <Text style={styles.liName} numberOfLines={1}>
                            {c.name}
                          </Text>
                          <RoomLiveLine lockedIn={liveById[c.id]?.online ?? 0} lastActiveAt={liveById[c.id]?.last} />
                        </View>
                      </Pressable>
                      <KindPill
                        label="Enter"
                        onPress={() => router.push({ pathname: '/room/[id]', params: { id: c.id } } as never)}
                        accessibilityLabel={`Enter ${c.name}`}
                      />
                    </View>
                  ))
                )}

                <Text style={styles.sec}>Campfires in this circle</Text>
                {quietCampfires.length === 0 ? (
                  <Text style={styles.quiet}>
                    {liveRooms.length > 0 ? 'Every campfire here is live right now.' : 'No campfires yet. Start the first: that’s where challenges and dares run.'}
                  </Text>
                ) : (
                  quietCampfires.map((c) => <CampfireRow key={c.id} campfire={c} busy={busy} onPress={() => void openCampfire(c)} />)
                )}

                {isMember ? (
                  <Pressable style={styles.addRow} onPress={() => setCampfireOpen(true)} accessibilityRole="button" accessibilityLabel="Start a campfire">
                    <UiGlyph name="add" size={14} color={Colors.spaceDim} />
                    <Text style={styles.addText}>Start a campfire</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {tab === 'members' ? (
              <View style={styles.pad}>
                {forest.is_owner && forest.pending && forest.pending.length > 0 ? (
                  <>
                    <Text style={styles.sec}>Waiting to join</Text>
                    {forest.pending.map((p) => (
                      <View key={p.user_id} style={styles.li}>
                        <Pressable onPress={() => openProfile(p.user_id)} accessibilityRole="button" accessibilityLabel={p.display_name}>
                          <ForestAvatar name={p.display_name} url={p.avatar_url} size={34} />
                        </Pressable>
                        <Text style={[styles.liName, styles.flex]} numberOfLines={1}>
                          {p.display_name}
                        </Text>
                        <KindPill
                          label="Decline"
                          tone="quiet"
                          disabled={busy}
                          onPress={() => void act(() => respondForestRequest(id, p.user_id, false), 'Could not decline')}
                        />
                        <KindPill
                          label="Approve"
                          disabled={busy}
                          onPress={() => void act(() => respondForestRequest(id, p.user_id, true), 'Could not approve')}
                        />
                      </View>
                    ))}
                    <Text style={styles.sec}>Members</Text>
                  </>
                ) : null}
                <View style={styles.members}>
                  {(forest.members ?? []).map((m) => (
                    <Pressable key={m.user_id} style={styles.member} onPress={() => tapMember(m)} accessibilityRole="button" accessibilityLabel={m.display_name}>
                      <ForestAvatar name={m.display_name} url={m.avatar_url} size={44} live={m.locked_in} />
                      <Text style={styles.memberName} numberOfLines={1}>
                        {m.display_name.split(' ')[0]}
                      </Text>
                      {m.role === 'owner' ? <Text style={styles.memberRole}>owner</Text> : null}
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {tab === 'events' ? (
              <View style={[styles.pad, styles.emptyCard]}>
                <Icon name="calendar" size={22} color={Colors.spaceDim} />
                <Text style={styles.emptyTitle}>No events yet</Text>
                <Text style={styles.quiet}>Events are on their way. For now, plan the next meetup in the circle chat.</Text>
                {canChat ? <KindPill label="Open chat" tone="quiet" onPress={openChat} style={styles.emptyCta} /> : null}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* ── ⋯ : Insights (members), report, and the owner's tools ── */}
      <ForestSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={forest.name}>
        {showInsights ? (
          <SheetRow
            label="Insights"
            onPress={() => {
              setMenuOpen(false);
              setInsightsOpen(true);
            }}
          />
        ) : null}
        {forest.is_owner ? (
          <SheetRow
            label="Cover, logo and colour"
            onPress={() => {
              setMenuOpen(false);
              setBrandingOpen(true);
            }}
          />
        ) : null}
        <SheetRow
          label="Report this circle"
          onPress={() => {
            setMenuOpen(false);
            setReportOpen(true);
          }}
        />
        {isMember && !forest.is_owner ? (
          <SheetRow
            label="Leave this circle"
            onPress={() => {
              setMenuOpen(false);
              setLeaveOpen(true);
            }}
          />
        ) : null}
        {forest.is_owner ? (
          <SheetRow
            label="Close this circle"
            danger
            onPress={() => {
              setMenuOpen(false);
              setCloseOpen(true);
            }}
          />
        ) : null}
        <SheetRow label="Cancel" onPress={() => setMenuOpen(false)} />
      </ForestSheet>

      {/* Insights: the circle's week together and its standings switch (0292). Members only; the
          switch is the owner's. Moved off the header (spec 26 §C). */}
      <ForestSheet visible={insightsOpen} onClose={() => setInsightsOpen(false)} title="Insights">
        {roomWeek ? (
          <View style={styles.insights}>
            <ClubWeekCard
              kind="forest"
              id={forest.id}
              week={roomWeek}
              canManage={forest.is_owner}
              onChanged={(enabled) => setRoomWeek((w) => (w ? { ...w, standingsEnabled: enabled } : w))}
            />
          </View>
        ) : null}
      </ForestSheet>

      <ForestReportSheet
        forestId={forest.id}
        visible={reportOpen}
        onClose={() => setReportOpen(false)}
        onReported={() => Alert.alert('Reported', 'Thanks — a person will look at this circle.')}
      />

      {/* Spec 24 item 1: the Search card's cover, logo and colour. Owner only (0339). */}
      <ForestBrandingSheet forestId={forest.id} name={forest.name} visible={brandingOpen} onClose={() => setBrandingOpen(false)} />

      <ForestCampfireSheet
        forestId={forest.id}
        visible={campfireOpen}
        onClose={() => setCampfireOpen(false)}
        onCreated={(group) => {
          setCampfireOpen(false);
          router.push(`/group/${group.id}`);
        }}
      />

      {/* A post's ⋯ — yours or the owner's gets Remove; someone else's gets report/block. */}
      <ForestSheet visible={postFor !== null} onClose={() => setPostFor(null)}>
        {postFor && (postMine || forest.is_owner) ? (
          <SheetRow
            label={postMine ? 'Delete post' : 'Remove from circle'}
            danger
            onPress={() => {
              const item = postFor;
              setPostFor(null);
              void removePost(item);
            }}
          />
        ) : null}
        {postFor && !postMine ? (
          <>
            <SheetRow
              label="Report post"
              onPress={() => {
                const item = postFor;
                setPostFor(null);
                void reportPost(item);
              }}
            />
            <SheetRow
              label="Block user"
              danger
              onPress={() => {
                const item = postFor;
                setPostFor(null);
                void blockAuthor(item);
              }}
            />
          </>
        ) : null}
        <SheetRow label="Cancel" onPress={() => setPostFor(null)} />
      </ForestSheet>

      <ForestSheet visible={memberFor !== null} onClose={() => setMemberFor(null)} title={memberFor?.display_name}>
        <SheetRow
          label="View profile"
          onPress={() => {
            const m = memberFor;
            setMemberFor(null);
            if (m) openProfile(m.user_id);
          }}
        />
        <SheetRow
          label="Remove from circle"
          danger
          onPress={() => {
            setRemoveMemberFor(memberFor);
            setMemberFor(null);
          }}
        />
        <SheetRow label="Cancel" onPress={() => setMemberFor(null)} />
      </ForestSheet>

      <AgoraCommentsSheet
        item={commentsFor}
        onClose={() => setCommentsFor(null)}
        onCountChange={(itemId, count) => setFeed((prev) => prev.map((i) => (i.id === itemId ? { ...i, comments: count } : i)))}
      />

      <ConfirmDialog
        visible={leaveOpen}
        title="Leave this circle?"
        body="You can rejoin any time. Campfires you’re in stay yours."
        confirmLabel="Leave"
        destructive={false}
        busy={busy}
        onCancel={() => setLeaveOpen(false)}
        onConfirm={() => void confirmLeave()}
      />
      <ConfirmDialog
        visible={closeOpen}
        title="Close this circle?"
        body="It disappears for everyone. Its campfires keep running on their own."
        confirmLabel="Close circle"
        busy={busy}
        onCancel={() => setCloseOpen(false)}
        onConfirm={() => void confirmClose()}
      />
      <ConfirmDialog
        visible={removeMemberFor !== null}
        title={`Remove ${removeMemberFor?.display_name ?? 'this member'}?`}
        body="They can’t rejoin, and their posts in this circle are removed."
        confirmLabel="Remove"
        busy={busy}
        onCancel={() => setRemoveMemberFor(null)}
        onConfirm={() => void confirmRemoveMember()}
      />
    </ScreenBackground>
  );
}

function Chrome({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable onPress={onPress} style={styles.chrome} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
      {children}
    </Pressable>
  );
}

function HeadButton({
  label,
  icon,
  primary = false,
  busy = false,
  dim = false,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  icon?: 'chat';
  primary?: boolean;
  busy?: boolean;
  /** Drawn but not available yet (the circle chat on a server without 0284). */
  dim?: boolean;
  onPress?: () => void;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress || busy}
      style={({ pressed }) => [styles.btn, primary && styles.btnPrimary, dim && styles.btnIdle, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityState={{ disabled: !onPress || busy, busy }}
      accessibilityLabel={accessibilityLabel}>
      {busy ? (
        <ActivityIndicator size="small" color={primary ? Colors.onEmber : Colors.ink} />
      ) : (
        <>
          {icon ? <Icon name={icon} size={15} color={Colors.ink} /> : null}
          <Text style={[styles.btnText, primary && styles.btnTextPrimary]} numberOfLines={1}>
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

function CampfireRow({ campfire: c, busy, onPress }: { campfire: ForestCampfire; busy: boolean; onPress: () => void }) {
  const can = c.is_member || Boolean(c.join_code) || c.privacy === 'gated';
  const sub = [
    `${c.member_count} ${c.member_count === 1 ? 'member' : 'members'}`,
    c.join_code ? `code ${c.join_code}` : c.privacy === 'gated' ? 'ask to join' : c.privacy === 'private' ? 'invite only' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={styles.li}>
      <Pressable style={styles.liMain} onPress={onPress} disabled={busy || !can} accessibilityRole="button" accessibilityLabel={`${c.name}, campfire`}>
        <CampfireTile />
        <View style={styles.liText}>
          <Text style={styles.liName} numberOfLines={1}>
            {c.emoji ? `${c.emoji} ` : ''}
            {c.name}
          </Text>
          <Text style={styles.liSub} numberOfLines={1}>
            {sub}
          </Text>
        </View>
      </Pressable>
      {c.is_member ? (
        <KindPill label="Open" tone="quiet" onPress={onPress} accessibilityLabel={`Open ${c.name}`} />
      ) : c.join_code ? (
        <KindPill label="Join" disabled={busy} onPress={onPress} accessibilityLabel={`Join ${c.name}`} />
      ) : c.privacy === 'gated' ? (
        <KindPill label="Ask to join" tone="quiet" disabled={busy} onPress={onPress} accessibilityLabel={`Ask to join ${c.name}`} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scroll: { paddingBottom: Spacing.six + 40 },
  loader: { marginTop: Spacing.five },
  flex: { flex: 1 },
  pressed: { opacity: 0.75 },
  cover: { height: 150 },
  coverBar: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: SPACE_GUTTER, paddingTop: 6 },
  chrome: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.scrimDeep,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Spacing.two,
  },
  head: { paddingHorizontal: SPACE_GUTTER, marginTop: -30 },
  headTop: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  headText: { flex: 1, paddingBottom: 2 },
  name: { fontFamily: Fonts.black, fontSize: 20, color: Colors.ink },
  stat: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: Colors.spaceDim, marginTop: 2 },
  statLive: { color: LIVE_GREEN },
  purpose: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 19, color: Colors.muted, marginTop: 10 },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  btn: {
    flex: 1,
    height: 40,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  btnPrimary: { backgroundColor: Colors.navEmber, borderColor: Colors.navEmber },
  btnIdle: { opacity: 0.55 },
  btnText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.ink },
  btnTextPrimary: { color: Colors.onEmber },
  pendingNote: { marginTop: 10, alignSelf: 'flex-start' },
  pendingText: { fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.gold },
  locked: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    lineHeight: 19,
    color: Colors.spaceDim,
    textAlign: 'center',
    marginTop: Spacing.four,
    paddingHorizontal: Spacing.four,
  },
  tabs: {
    flexDirection: 'row',
    gap: 20,
    paddingHorizontal: SPACE_GUTTER,
    marginTop: Spacing.three,
    borderBottomWidth: 1,
    borderBottomColor: Colors.spaceLine,
  },
  tab: { paddingTop: 6 },
  tabText: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: Colors.spaceDim, paddingBottom: 8 },
  tabTextOn: { fontFamily: Fonts.bodyBold, color: Colors.ink },
  underline: { height: 2, borderRadius: 1, backgroundColor: 'transparent' },
  underlineOn: { backgroundColor: Colors.navEmber },
  posts: { paddingTop: Spacing.two },
  pad: { paddingHorizontal: SPACE_GUTTER, paddingTop: Spacing.two },
  sec: {
    fontFamily: Fonts.bodyBold,
    fontSize: 11.5,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: Colors.spaceDim,
    marginTop: Spacing.three,
    marginBottom: Spacing.two,
  },
  quiet: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 18, color: Colors.spaceDim },
  emptyCard: { alignItems: 'center', gap: 6, paddingVertical: Spacing.four, paddingHorizontal: Spacing.four },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink },
  emptyCta: { marginTop: Spacing.two },
  li: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.spaceLine,
  },
  liMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.twelve, minWidth: 0 },
  liText: { flex: 1, minWidth: 0, gap: 2 },
  liName: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  liSub: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: Spacing.three,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.18)',
    paddingVertical: Spacing.twelve,
  },
  addText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.spaceDim },
  moreBtn: { alignSelf: 'center', paddingVertical: Spacing.two },
  moreText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.spaceDim },
  members: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.twelve, paddingTop: Spacing.two },
  member: { width: 60, alignItems: 'center' },
  memberName: { fontFamily: Fonts.bodySemiBold, fontSize: 10.5, color: Colors.spaceDim, marginTop: 4, maxWidth: 60 },
  memberRole: { fontFamily: Fonts.bodyBold, fontSize: 8.5, color: Colors.gold },
  insights: { paddingBottom: Spacing.two },
  emptyWrap: { alignItems: 'center', marginTop: Spacing.six, paddingHorizontal: Spacing.four },
  emptyBtn: { alignSelf: 'stretch' },
});
