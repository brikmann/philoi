import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { AgoraCommentsSheet } from '@/components/agora/agora-comments-sheet';
import { usePublicLoadouts, useRefreshPublicLoadoutsOnFocus } from '@/hooks/use-public-loadouts';
import { AfterglowSection } from '@/components/log/afterglow-section';
import { ClubEventsStrip } from '@/components/log/club-events-strip';
import { logKindOf, LogPostCard, StudyMoment } from '@/components/log/log-post-card';
import { StoryRail } from '@/components/log/story-rail';
import { VerifyCampusCard } from '@/components/identity-v2/verify-campus-card';
import { V2_COMPOSE_HREF } from '@/components/nav/bottom-bar-v2';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAfterglowMode } from '@/lib/afterglow-mode';
import { fetchAgoraFeed } from '@/lib/api/agora';
import { fetchMyFriends } from '@/lib/api/friends';
import { useAuth } from '@/lib/auth/auth-context';
import { fetchFriendsOnMap } from '@/lib/api/presence';
import { getErrorMessage } from '@/lib/errors';
import { logItemKey, useLogSaves } from '@/lib/log-saves';
import { withPostMeta } from '@/lib/log-meta';
import type { AgoraItem, AgoraScope } from '@/types/database';

// THE DAILY LOG (PHILOI_v2_DIRECTION §6, agent doc 02) — the v2 home feed, behind UI_V2.
//
// Same backend as the v1 Home feed: get_agora_feed, newest first, no algorithm and nothing injected
// (0280). What changes is the shape:
//   · one column, photo/video posts leading at full width with a campus-location chip;
//   · comment-only (no likes, ever) + a save-to-Log bookmark;
//   · a live-campus rail across the top (a taste of the Map) and the Afterglow section under it;
//   · auto-logged study moments woven in as quiet one-liners, so the whole picture shows.
//
// FRIENDS MODE (FEED_AND_NAV §3): this list is the Log's Friends mode; LogModes double-taps it over to
// the Places deck. The top is the STORY RAIL (your avatar + Post, then friends who posted today) —
// it replaced the live-spots rail, whose job (where is campus live?) is the Places deck now.
//
// Scope is 'log' (QA3 C): friends + you + your rooms, plus anyone's post dialled 'public', plus
// 'campus' posts when you're a verified student of that campus — each post's own dial and blocks are
// enforced by get_agora_feed (supabase/pending/qa3_log_feed_scope.sql). On a server without 'log'
// that call comes back empty and the old chain runs: 'friends', then 'all' (friends + your rooms),
// then 'everyone', so the Log never opens on a void — the v1 feed's rule, kept — and says it fell back.
//
// YOUR CAMPUS ONLY (audit A #6). Both 'log' and 'everyone' carry anyone's 'public' post from ANY
// school (0322), so a brand-new UofT account with no friends opened on a Laurier stranger's post.
// Every page is narrowed here, client-side, to: you, your friends, your own campfires/forests, and
// strangers from your own university. With nothing left, the empty state asks you to invite or post.
// (Server-side, 'log'/'everyone' still return cross-campus public posts; this is display-only.)

const PAGE = 30;

const norm = (u: string | null | undefined) => (u ?? '').trim().toLowerCase();

/** The Log's audience rule (audit A #6): see the header. */
function inMyWorld(i: AgoraItem, myId: string | undefined, friends: Set<string>, myUni: string): boolean {
  if (i.user_id === myId || friends.has(i.user_id)) return true;
  if (i.audience === 'campfire' || i.audience === 'forest') return true;
  return myUni !== '' && norm(i.university) === myUni;
}
const SCOPES: AgoraScope[] = ['log', 'friends', 'all', 'everyone'];

/**
 * Never open the Log on a study moment: if the newest items are a run of quiet moments, the newest
 * photo/video post is lifted above that run. Display order only, within what's loaded — nothing is
 * ranked, and every item still appears exactly once.
 */
function leadWithMedia(items: AgoraItem[]): AgoraItem[] {
  if (items.length === 0 || logKindOf(items[0]) !== 'moment') return items;
  const firstMedia = items.findIndex((i) => logKindOf(i) === 'media');
  if (firstMedia <= 0) return items;
  return [items[firstMedia], ...items.slice(0, firstMedia), ...items.slice(firstMedia + 1)];
}

/** When tonight began: 20:00 local today, or yesterday's 20:00 before 4am (the Afterglow window). */
function tonightStartMs(now = new Date()): number {
  const start = new Date(now);
  if (now.getHours() < 4) start.setDate(start.getDate() - 1);
  start.setHours(20, 0, 0, 0);
  return start.getTime();
}

/**
 * Afterglow (B1_DECISIONS §7): tonight's posts (since 8pm local) rise to the top of the Friends feed.
 * A stable partition, so each half keeps its own order; there are no per-post tags.
 */
function tonightFirst(items: AgoraItem[]): AgoraItem[] {
  const since = tonightStartMs();
  const tonight = items.filter((i) => Date.parse(i.created_at) >= since);
  if (tonight.length === 0 || tonight.length === items.length) return items;
  return [...tonight, ...items.filter((i) => Date.parse(i.created_at) < since)];
}

export function DailyLog() {
  const router = useRouter();
  const [items, setItems] = useState<AgoraItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [usedScope, setUsedScope] = useState<AgoraScope>('log');
  const [commenting, setCommenting] = useState<AgoraItem | null>(null);
  const [liveFriendIds, setLiveFriendIds] = useState<Set<string>>(() => new Set());
  const [friendIds, setFriendIds] = useState<Set<string> | null>(null);
  const done = useRef(false);
  const { session, profile } = useAuth();
  const myId = session?.user.id;
  const myUni = norm(profile?.university);
  // The friend set the last load filtered with, so paging filters the same way.
  const friendsRef = useRef<Set<string>>(new Set());
  const { isSaved, toggle } = useLogSaves();

  const load = useCallback(async () => {
    try {
      setError(null);
      done.current = false;
      // Friends first: the campus filter needs them. A failed read filters as "no friends" (stricter).
      const friendList = await fetchMyFriends().catch(() => null);
      const friendSet = new Set((friendList ?? []).map((x) => x.friend_id));
      friendsRef.current = friendSet;
      // The story rail is friends-only; null (unknown) keeps its old friends-scope fallback.
      setFriendIds(friendList ? friendSet : null);
      let raw: AgoraItem[] = [];
      let next: AgoraItem[] = [];
      let scope: AgoraScope = SCOPES[0];
      for (const s of SCOPES) {
        scope = s;
        raw = await fetchAgoraFeed(s, null, PAGE);
        next = raw.filter((i) => inMyWorld(i, myId, friendSet, myUni));
        // A server without the 'log' arm still answers it with your own posts (get_agora_feed always
        // adds "yourself"), so a 'log' page of only your own posts falls through to the old chain —
        // which, on either server, starts with those same posts plus your friends'.
        if (s === 'log' && next.every((i) => i.user_id === myId)) continue;
        if (next.length > 0) break;
      }
      // Who's on a campus spot right now — only for the rail's green dot; a failure just means no dots.
      fetchFriendsOnMap()
        .then((f) => setLiveFriendIds(new Set(f.map((x) => x.user_id))))
        .catch(() => {});
      if (raw.length < PAGE) done.current = true;
      setUsedScope(scope);
      setItems(await withPostMeta(next));
    } catch (e) {
      setError(getErrorMessage(e, 'Could not load the Log.'));
      setItems((prev) => prev ?? []);
    }
  }, [myId, myUni]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const loadMore = useCallback(async () => {
    if (!items?.length || done.current || loadingMore) return;
    setLoadingMore(true);
    try {
      const last = items[items.length - 1];
      // The cursor is the last item SHOWN; a filtered-out run after it is simply re-skipped.
      const raw = await fetchAgoraFeed(usedScope, { created_at: last.created_at, id: last.id }, PAGE);
      if (raw.length < PAGE) done.current = true;
      const more = await withPostMeta(raw.filter((i) => inMyWorld(i, myId, friendsRef.current, myUni)));
      setItems((prev) => {
        const seen = new Set((prev ?? []).map(logItemKey));
        return [...(prev ?? []), ...more.filter((m) => !seen.has(logItemKey(m)))];
      });
    } catch {
      // A failed page is retried by the next end-reached.
    } finally {
      setLoadingMore(false);
    }
  }, [items, usedScope, loadingMore, myId, myUni]);

  // The cursor pages off the server's order, so `items` stays chronological; only the view reorders.
  const night = useAfterglowMode().on;
  const shown = useMemo(() => {
    const ordered = leadWithMedia(items ?? []);
    return night ? tonightFirst(ordered) : ordered;
  }, [items, night]);
  // Until the friend list loads (or if it fails), only a scope that is friends-only by construction
  // feeds the rail unfiltered.
  const friendItems = useMemo(() => {
    const all = items ?? [];
    if (friendIds) return all.filter((i) => friendIds.has(i.user_id));
    return usedScope === 'friends' ? all : [];
  }, [items, friendIds, usedScope]);
  // One batched read of every author's public loadout (FIX-J: flare/flame/card on feed posts).
  const authorIds = useMemo(() => (items ?? []).map((i) => i.user_id), [items]);
  const loadouts = usePublicLoadouts(authorIds);
  useRefreshPublicLoadoutsOnFocus(authorIds);

  const onToggleSave = useCallback((item: AgoraItem) => toggle(logItemKey(item)), [toggle]);
  const onComment = useCallback((item: AgoraItem) => setCommenting(item), []);
  const onCountChange = useCallback((itemId: string, count: number) => {
    setItems((prev) => prev?.map((i) => (i.id === itemId ? { ...i, comments: count } : i)) ?? prev);
  }, []);

  return (
    <>
      <FlatList
        data={shown}
        keyExtractor={logItemKey}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={
          <View>
            {/* Scrolls away with the feed (audit B #6); dismissible, remembered per account. */}
            <VerifyCampusCard />
            <StoryRail items={friendItems} liveFriendIds={liveFriendIds} />
            <AfterglowSection items={items ?? []} />
            <ClubEventsStrip />
            {items && items.length > 0 && (usedScope === 'all' || usedScope === 'everyone') ? (
              <Text style={styles.fallback}>
                {usedScope === 'all' ? 'Nothing from friends yet, so here’s your campfires.' : 'Nothing from friends yet, so here’s your campus.'}
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const props = { item, saved: isSaved(logItemKey(item)), onComment, onToggleSave, loadout: loadouts[item.user_id] };
          return logKindOf(item) === 'moment' ? <StudyMoment {...props} /> : <LogPostCard {...props} />;
        }}
        ListEmptyComponent={
          items === null ? (
            <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{error ?? 'Your Log is waiting'}</Text>
              <Text style={styles.emptyBody}>Bring your friends in, or post a photo from campus. It all lands here.</Text>
              <Pressable style={styles.emptyBtn} onPress={() => router.push('/invite')} accessibilityRole="button">
                <Text style={styles.emptyBtnText}>Invite friends</Text>
              </Pressable>
              <Pressable style={styles.emptyLink} onPress={() => router.push(V2_COMPOSE_HREF as never)} accessibilityRole="button">
                <Text style={styles.emptyLinkText}>Add to the Log</Text>
              </Pressable>
            </View>
          )
        }
        ListFooterComponent={loadingMore ? <ActivityIndicator color={Colors.navEmber} style={styles.more} /> : null}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.6}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={Colors.navEmber}
          />
        }
      />
      <AgoraCommentsSheet item={commenting} onClose={() => setCommenting(null)} onCountChange={onCountChange} />
    </>
  );
}

function Separator() {
  return <View style={styles.sep} />;
}

const styles = StyleSheet.create({
  list: { paddingBottom: 120 },
  sep: { height: 12 },
  fallback: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim, paddingHorizontal: 16, paddingBottom: 10 },
  loader: { marginTop: Spacing.five },
  more: { marginVertical: Spacing.three },
  empty: { marginTop: Spacing.five, alignItems: 'center', gap: 6, paddingHorizontal: Spacing.four },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink, textAlign: 'center' },
  emptyBody: { fontFamily: Fonts.body, fontSize: 13, color: Colors.spaceDim, textAlign: 'center' },
  emptyBtn: {
    marginTop: Spacing.two,
    paddingVertical: 10,
    paddingHorizontal: 22,
    borderRadius: 999,
    backgroundColor: Colors.navEmber,
  },
  emptyBtnText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#2a1206' },
  emptyLink: { paddingVertical: 8, paddingHorizontal: 12 },
  emptyLinkText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.navEmber },
});
