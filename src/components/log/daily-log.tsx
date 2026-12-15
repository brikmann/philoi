import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { AgoraCommentsSheet } from '@/components/agora/agora-comments-sheet';
import { usePublicLoadouts, useRefreshPublicLoadoutsOnFocus } from '@/hooks/use-public-loadouts';
import { AfterglowSection } from '@/components/log/afterglow-section';
import { ClubEventsStrip } from '@/components/log/club-events-strip';
import type { HomeMode } from '@/components/log/log-modes';
import { logKindOf, LogPostCard, StudyMoment } from '@/components/log/log-post-card';
import { PlaceTiles, placeColor } from '@/components/log/place-tiles';
import { StoryRail } from '@/components/log/story-rail';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { VerifyCampusCard } from '@/components/identity-v2/verify-campus-card';
import { V2_COMPOSE_HREF } from '@/components/nav/bottom-bar-v2';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAfterglowMode } from '@/lib/afterglow-mode';
import { onAgoraRemoved } from '@/lib/agora-just-posted';
import { blockAgoraUser, deleteAgoraPost, fetchAgoraFeed, reportAgora, setMilestoneInAgora } from '@/lib/api/agora';
import { fetchMyFriends } from '@/lib/api/friends';
import { fetchPlaceFeed, fetchPlaceTiles, type PlaceTile } from '@/lib/api/place-feed';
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
//
// PEOPLE ↔ PLACES (21_FIX_map_nav_v4 §E2; the pill is LogModes). In Places the feed itself is
// untouched — only the stories row becomes place tiles. Tapping a tile swaps the list's data to that
// place's posts (get_place_feed, 0327: anyone's post made there, by each post's own audience — NOT
// narrowed by the your-campus rule above, the place already is your campus) with a "Library · n here
// now" line that opens the place. Tapping it again, or going back to People, restores the feed and
// the scroll position it had. Without 0327 on the server the filter shows a quiet empty state.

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

/** "48 here now" when the count clears the server's privacy threshold; otherwise no number. */
function hereNow(t: PlaceTile): string {
  if (t.live_count !== null) return `${t.live_count} here now`;
  if (t.friends_here > 0) return t.friends_here === 1 ? '1 friend here now' : `${t.friends_here} friends here now`;
  return t.level === 'quiet' ? 'quiet right now' : 'live now';
}

export function DailyLog({ mode = 'people' }: { mode?: HomeMode }) {
  const router = useRouter();
  const [items, setItems] = useState<AgoraItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [usedScope, setUsedScope] = useState<AgoraScope>('log');
  const [commenting, setCommenting] = useState<AgoraItem | null>(null);
  // Your own card's Delete, someone else's Report / Block (QA 2026-12-15: the Log had neither).
  const [moreFor, setMoreFor] = useState<AgoraItem | null>(null);
  const [removeFor, setRemoveFor] = useState<AgoraItem | null>(null);
  const [removing, setRemoving] = useState(false);
  const [liveFriendIds, setLiveFriendIds] = useState<Set<string>>(() => new Set());
  const [friendIds, setFriendIds] = useState<Set<string> | null>(null);
  const done = useRef(false);
  const { session, profile } = useAuth();
  const myId = session?.user.id;
  const myUni = norm(profile?.university);
  // The friend set the last load filtered with, so paging filters the same way.
  const friendsRef = useRef<Set<string>>(new Set());
  const { isSaved, toggle } = useLogSaves();

  // ── Places (§E2) ──
  const listRef = useRef<FlatList<AgoraItem>>(null);
  const scrollY = useRef(0);
  const feedScrollY = useRef(0);
  const [tiles, setTiles] = useState<PlaceTile[] | null>(null);
  const [place, setPlace] = useState<PlaceTile | null>(null);
  // null = loading; 'unavailable' = the server has no place feed yet (pre-0327).
  const [placeItems, setPlaceItems] = useState<AgoraItem[] | 'unavailable' | null>(null);
  const [placeLoadingMore, setPlaceLoadingMore] = useState(false);
  const placeDone = useRef(false);
  // Drops a slow response for a place the user has already left.
  const placeReq = useRef(0);

  // Back to People clears the place filter (adjusted during render, like the Home screen's pane).
  // A late place response is harmless: nothing reads placeItems without a place.
  const [seenMode, setSeenMode] = useState(mode);
  if (mode !== seenMode) {
    setSeenMode(mode);
    if (mode === 'people' && place) {
      setPlace(null);
      setPlaceItems(null);
    }
  }

  // Leaving a filter puts the feed back where it was when the first tile was tapped.
  const filtered = place !== null;
  const wasFiltered = useRef(false);
  useEffect(() => {
    if (wasFiltered.current && !filtered) {
      const y = feedScrollY.current;
      requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: y, animated: false }));
    }
    wasFiltered.current = filtered;
  }, [filtered]);

  const loadTiles = useCallback(async () => {
    const next = await fetchPlaceTiles(profile?.university);
    setTiles(next);
    // Keep the open filter's header current (its live count).
    setPlace((cur) => (cur ? (next.find((t) => t.place_id === cur.place_id) ?? cur) : cur));
  }, [profile?.university]);

  useFocusEffect(
    useCallback(() => {
      if (mode === 'places') void loadTiles();
    }, [mode, loadTiles])
  );

  const loadPlace = useCallback(async (placeId: string) => {
    const req = ++placeReq.current;
    placeDone.current = false;
    try {
      const raw = await fetchPlaceFeed(placeId, null, PAGE);
      if (req !== placeReq.current) return;
      if (raw === null) {
        setPlaceItems('unavailable');
        return;
      }
      if (raw.length < PAGE) placeDone.current = true;
      const withMeta = await withPostMeta(raw);
      if (req === placeReq.current) setPlaceItems(withMeta);
    } catch {
      if (req === placeReq.current) setPlaceItems((prev) => (Array.isArray(prev) ? prev : []));
    }
  }, []);

  const onSelectPlace = useCallback(
    (t: PlaceTile) => {
      if (place?.place_id === t.place_id) {
        // Same tile again: back to the unchanged feed, where it was.
        placeReq.current++;
        setPlace(null);
        setPlaceItems(null);
        return;
      }
      if (!place) feedScrollY.current = scrollY.current;
      setPlace(t);
      setPlaceItems(null);
      void loadPlace(t.place_id);
    },
    [place, loadPlace]
  );

  const loadMorePlace = useCallback(async () => {
    if (!place || !Array.isArray(placeItems) || !placeItems.length || placeDone.current || placeLoadingMore) return;
    const req = placeReq.current;
    setPlaceLoadingMore(true);
    try {
      const last = placeItems[placeItems.length - 1];
      const raw = await fetchPlaceFeed(place.place_id, { created_at: last.created_at, id: last.id }, PAGE);
      if (req !== placeReq.current || raw === null) return;
      if (raw.length < PAGE) placeDone.current = true;
      const more = await withPostMeta(raw);
      if (req !== placeReq.current) return;
      setPlaceItems((prev) => {
        if (!Array.isArray(prev)) return prev;
        const seen = new Set(prev.map(logItemKey));
        return [...prev, ...more.filter((m) => !seen.has(logItemKey(m)))];
      });
    } catch {
      // Retried by the next end-reached.
    } finally {
      setPlaceLoadingMore(false);
    }
  }, [place, placeItems, placeLoadingMore]);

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
  const authorIds = useMemo(
    () => [...(items ?? []), ...(Array.isArray(placeItems) ? placeItems : [])].map((i) => i.user_id),
    [items, placeItems]
  );
  const loadouts = usePublicLoadouts(authorIds);
  useRefreshPublicLoadoutsOnFocus(authorIds);

  const onToggleSave = useCallback((item: AgoraItem) => toggle(logItemKey(item)), [toggle]);
  const onComment = useCallback((item: AgoraItem) => setCommenting(item), []);
  const onCountChange = useCallback((itemId: string, count: number) => {
    setItems((prev) => prev?.map((i) => (i.id === itemId ? { ...i, comments: count } : i)) ?? prev);
    setPlaceItems((prev) => (Array.isArray(prev) ? prev.map((i) => (i.id === itemId ? { ...i, comments: count } : i)) : prev));
  }, []);

  const dropItem = useCallback((id: string) => {
    setItems((prev) => prev?.filter((i) => i.id !== id) ?? prev);
    setPlaceItems((prev) => (Array.isArray(prev) ? prev.filter((i) => i.id !== id) : prev));
  }, []);

  // A post deleted on its own screen leaves this feed too, not at the next refresh.
  useEffect(() => onAgoraRemoved(dropItem), [dropItem]);

  // Same split as the Agora: your own item gets Delete, someone else's gets report/block (Apple
  // 1.2 — every surface that shows UGC needs both).
  const onMore = useCallback(
    (item: AgoraItem) => (item.user_id === myId ? setRemoveFor(item) : setMoreFor(item)),
    [myId]
  );

  async function confirmRemove() {
    if (!removeFor || removing) return;
    const item = removeFor;
    setRemoving(true);
    try {
      if (item.item_type === 'post') await deleteAgoraPost(item.id);
      // A milestone lives on the author's Journal; taking it out of the feed is the narrower action.
      else await setMilestoneInAgora(item.id, false);
      dropItem(item.id);
      setRemoveFor(null);
    } catch (e) {
      setRemoveFor(null);
      Alert.alert('Could not remove', getErrorMessage(e, 'Something went wrong.'));
    } finally {
      setRemoving(false);
    }
  }

  async function handleBlock() {
    if (!moreFor || !myId) return;
    const target = moreFor;
    try {
      await blockAgoraUser(myId, target.user_id);
      setItems((prev) => prev?.filter((i) => i.user_id !== target.user_id) ?? prev);
      setPlaceItems((prev) => (Array.isArray(prev) ? prev.filter((i) => i.user_id !== target.user_id) : prev));
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  async function handleReport() {
    if (!moreFor || !myId) return;
    const target = moreFor;
    try {
      await reportAgora({
        reporterId: myId,
        reportedUserId: target.user_id,
        reason: 'Reported from the Log',
        postId: target.item_type === 'post' ? target.id : null,
      });
      dropItem(target.id);
      Alert.alert('Reported', 'Thanks — we’ll take a look. You won’t see this post again.');
    } catch (e) {
      Alert.alert('Could not report', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  const placeList = Array.isArray(placeItems) ? placeItems : [];

  return (
    <>
      <FlatList
        ref={listRef}
        data={filtered ? placeList : shown}
        keyExtractor={logItemKey}
        onScroll={(e) => {
          scrollY.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={64}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={
          <View>
            {/* Scrolls away with the feed (audit B #6); dismissible, remembered per account. */}
            <VerifyCampusCard />
            {/* The only thing Places changes until a tile is tapped: this row (quick crossfade). */}
            <Animated.View key={mode} entering={FadeIn.duration(180)}>
              {mode === 'places' ? (
                <PlaceTiles tiles={tiles} selectedId={place?.place_id ?? null} onSelect={onSelectPlace} />
              ) : (
                <StoryRail items={friendItems} liveFriendIds={liveFriendIds} />
              )}
            </Animated.View>
            {place ? (
              <Pressable
                style={styles.placeLine}
                onPress={() => router.navigate({ pathname: '/map', params: { place: place.place_id } } as never)}
                accessibilityRole="button"
                accessibilityLabel={`${place.name}, ${hereNow(place)}`}
                accessibilityHint="Opens the place">
                <View style={[styles.placeDot, { backgroundColor: placeColor(place.category) }]} />
                <Text style={styles.placeLineText} numberOfLines={1}>
                  <Text style={styles.placeLineName}>{place.short_label}</Text>
                  {` · ${hereNow(place)}`}
                </Text>
                <Icon name="forward" size={14} color={V2.dim} />
              </Pressable>
            ) : null}
            {filtered ? null : <AfterglowSection items={items ?? []} />}
            {filtered ? null : <ClubEventsStrip />}
            {!filtered && items && items.length > 0 && (usedScope === 'all' || usedScope === 'everyone') ? (
              <Text style={styles.fallback}>
                {usedScope === 'all' ? 'Nothing from friends yet, so here’s your campfires.' : 'Nothing from friends yet, so here’s your campus.'}
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const props = { item, saved: isSaved(logItemKey(item)), onComment, onToggleSave, onMore, loadout: loadouts[item.user_id] };
          return logKindOf(item) === 'moment' ? <StudyMoment {...props} /> : <LogPostCard {...props} />;
        }}
        ListEmptyComponent={
          filtered ? (
            placeItems === null ? (
              <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
            ) : (
              <View style={styles.empty}>
                <Text style={styles.placeEmpty}>
                  {placeItems === 'unavailable'
                    ? `Posts from ${place.short_label} will show up here soon.`
                    : `Nothing posted at ${place.short_label} yet.`}
                </Text>
              </View>
            )
          ) : items === null ? (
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
        ListFooterComponent={
          (filtered ? placeLoadingMore : loadingMore) ? <ActivityIndicator color={Colors.navEmber} style={styles.more} /> : null
        }
        onEndReached={() => void (filtered ? loadMorePlace() : loadMore())}
        onEndReachedThreshold={0.6}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await Promise.all([
                load(),
                mode === 'places' ? loadTiles() : null,
                place ? loadPlace(place.place_id) : null,
              ]);
              setRefreshing(false);
            }}
            tintColor={Colors.navEmber}
          />
        }
      />
      <AgoraCommentsSheet item={commenting} onClose={() => setCommenting(null)} onCountChange={onCountChange} />
      <ReportBlockSheet visible={moreFor !== null} onClose={() => setMoreFor(null)} onReport={handleReport} onBlock={handleBlock} />
      <ConfirmDialog
        visible={removeFor !== null}
        title={removeFor?.item_type === 'post' ? 'Delete this post?' : 'Take this off the Log?'}
        body={removeFor?.item_type === 'post' ? 'It disappears for everyone.' : 'It stays on your Journal — it just stops showing here.'}
        confirmLabel={removeFor?.item_type === 'post' ? 'Delete' : 'Remove'}
        busy={removing}
        onCancel={() => setRemoveFor(null)}
        onConfirm={() => void confirmRemove()}
      />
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
  placeLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  placeDot: { width: 8, height: 8, borderRadius: 4 },
  placeLineText: { flexShrink: 1, fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.dim },
  placeLineName: { fontFamily: Fonts.bodyBold, color: V2.ink },
  placeEmpty: { fontFamily: Fonts.body, fontSize: 13, color: Colors.spaceDim, textAlign: 'center' },
});
