import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { bannerFor, EmptyLine, ErrorLine, PersonRow, useAddFriend, useJoin, type JoinState } from '@/components/discover/kit';
import {
  CIRCLE_PURPLE,
  CircleLogo,
  KindPill,
  LIVE_GREEN,
  LiveDot,
  RoomLiveLine,
  RoomTile,
  circleStatLine,
} from '@/components/forests/kinds';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { NavGlyph } from '@/components/ui/nav-glyph';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useFriendActivity } from '@/hooks/use-friend-activity';
import { agoraPhotoUrl } from '@/lib/api/agora';
import { formatClipLength, getAgoraVideoUrls, itemVideo } from '@/lib/api/agora-video';
import { brandColorFor } from '@/lib/api/branding';
import {
  fetchDiscoverRooms,
  joinClub,
  openCampfire,
  openClub,
  openRoom,
  searchAgoraPosts,
  searchPeopleByInterest,
  type DiscoverRoom,
} from '@/lib/api/discover';
import { fetchForests } from '@/lib/api/forests';
import { searchPeople } from '@/lib/api/friend-requests';
import { fetchCampusPulse, fetchSearchHome, type CampusPulse, type TrendingCircle } from '@/lib/api/live26';
import type { AgoraItem } from '@/types/database';
import type { ForestSummary } from '@/types/social';

// SEARCH (spec 26 §B, mock §1). One query, every surface, one word per thing: Circles, Rooms,
// People, Posts. Each kind keeps its own look everywhere (spec 27 §1, components/forests/kinds):
// a Circle is a purple logo square with "412 members"; a Room is a green live dot with
// "9 locked in" and never a member count; a person is a round avatar.
//
// EMPTY STATE (no query): three things to tap before you type —
//   1. Trending circles   get_search_home().trending_circles (0347), ranked server-side by distinct
//                         posters this week. Until 0347 is on a server, the circles with a pulse from
//                         get_forests('active'): real rows, a different ranking, never invented ones.
//   2. Live rooms         get_search_home().live_rooms, else get_discoverable_rooms by online_count.
//                         When nobody is locked in anywhere, the most recently active rooms, each saying
//                         "Quiet: last session 2h ago" — a room always shows a live state.
//   3. Campus right now   get_campus_pulse() topics, ranked by distinct people; a tap runs the search.
//                         Under the server's floor it says the campus is waking up, never a small number.
//
// RESULTS: each row has ONE action. Circle → Join / Joined ✓. Room → Enter (the room's own
// "Lock in here" does the rest). Person → Add. Posts are a row of 4:5 thumbnails.

type Filter = 'all' | 'clubs' | 'rooms' | 'people' | 'posts';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'clubs', label: 'Circles' },
  { key: 'rooms', label: 'Rooms' },
  { key: 'people', label: 'People' },
  { key: 'posts', label: 'Posts' },
];

type Person = {
  user_id: string;
  display_name: string;
  handle: string | null;
  avatar_url: string | null;
  sub: string | null;
  is_friend: boolean;
};

type Results = { people: Person[]; rooms: DiscoverRoom[]; clubs: ForestSummary[]; posts: AgoraItem[] };

const EMPTY: Results = { people: [], rooms: [], clubs: [], posts: [] };

/** One trending card, whichever source it came from. */
type TrendCard = {
  id: string;
  name: string;
  emoji: string | null;
  logo_url: string | null;
  cover_url: string | null;
  brand_color: string | null;
  member_count: number;
  /** Posts this week (get_search_home) — null from the fallback, which has no weekly count. */
  posts_7d: number | null;
  locked_in_now: number;
};

/** A live-rooms row, from get_search_home or the discover list. */
type LiveRoomRow = {
  id: string;
  name: string;
  emoji: string | null;
  online_count: number;
  tail: string | null;
  last_activity_at: string | null;
};

type Home = { circles: TrendCard[]; rooms: LiveRoomRow[]; roomsLive: boolean; pulse: CampusPulse | null };

function fromTrending(c: TrendingCircle): TrendCard {
  return {
    id: c.id,
    name: c.name,
    emoji: c.emoji,
    logo_url: c.logo_url,
    cover_url: c.cover_url,
    brand_color: null,
    member_count: c.member_count,
    posts_7d: c.posts_7d,
    locked_in_now: 0,
  };
}

function fromForest(f: ForestSummary): TrendCard {
  const b = f as ForestSummary & { logo_url?: string | null; brand_color?: string | null };
  return {
    id: f.id,
    name: f.name,
    emoji: f.emoji || null,
    logo_url: b.logo_url ?? null,
    cover_url: f.cover_url,
    brand_color: b.brand_color ?? null,
    member_count: f.member_count,
    posts_7d: null,
    locked_in_now: f.locked_in_now,
  };
}

async function loadHome(): Promise<Home> {
  const [home, pulse] = await Promise.all([
    fetchSearchHome().catch(() => null),
    fetchCampusPulse().catch(() => null),
  ]);

  let circles = (home?.trending_circles ?? []).map(fromTrending);
  if (circles.length === 0) {
    // 0347 not on this server yet (or nothing posted this week): the circles with a pulse.
    const rows = await fetchForests('active').catch(() => [] as ForestSummary[]);
    circles = rows
      .filter((f) => f.pulse)
      .slice(0, 10)
      .map(fromForest);
  }

  let rooms: LiveRoomRow[] = (home?.live_rooms ?? [])
    .filter((r) => r.online_count > 0)
    .slice(0, 5)
    .map((r) => ({
      id: r.id,
      name: r.name,
      emoji: null,
      online_count: r.online_count,
      tail: r.course_code ?? r.place_label,
      last_activity_at: null,
    }));
  let roomsLive = rooms.length > 0;
  if (!roomsLive) {
    const listed = await fetchDiscoverRooms(undefined, 40).catch(() => [] as DiscoverRoom[]);
    const toRow = (r: DiscoverRoom): LiveRoomRow => ({
      id: r.id,
      name: r.name,
      emoji: r.emoji || null,
      online_count: r.online_count,
      tail: r.course_code,
      last_activity_at: r.last_activity_at,
    });
    const live = listed.filter((r) => r.online_count > 0).sort((a, b) => b.online_count - a.online_count);
    if (live.length > 0) {
      rooms = live.slice(0, 5).map(toRow);
      roomsLive = true;
    } else {
      rooms = listed
        .filter((r) => r.last_activity_at)
        .sort((a, b) => (b.last_activity_at ?? '').localeCompare(a.last_activity_at ?? ''))
        .slice(0, 3)
        .map(toRow);
    }
  }

  return { circles, rooms, roomsLive, pulse };
}

export default function SearchScreen() {
  const router = useRouter();
  const { q, filter: initialFilter } = useLocalSearchParams<{ q?: string; filter?: string }>();
  const [query, setQuery] = useState(() => (typeof q === 'string' ? q : ''));
  const [filter, setFilter] = useState<Filter>(() =>
    initialFilter === 'circles' ? 'clubs' : FILTERS.some((f) => f.key === initialFilter) ? (initialFilter as Filter) : 'all',
  );
  // Results remember the query they answer, so "loading" is derived rather than set in the effect.
  const [answered, setAnswered] = useState<{ key: string; results: Results }>({ key: '', results: EMPTY });
  const [home, setHome] = useState<Home | null>(null);
  const seq = useRef(0);
  const homeSeq = useRef(0);
  const adds = useAddFriend();
  const joins = useJoin();

  const term = query.trim().replace(/^#/, '');

  // The empty state re-reads on focus: back from a circle you just joined, its card says so.
  useFocusEffect(
    useCallback(() => {
      const mine = ++homeSeq.current;
      loadHome()
        .then((h) => {
          if (mine === homeSeq.current) setHome(h);
        })
        .catch(() => {
          if (mine === homeSeq.current) setHome({ circles: [], rooms: [], roomsLive: false, pulse: null });
        });
    }, []),
  );

  useEffect(() => {
    if (term.length < 2) return;
    const mine = ++seq.current;
    // Debounced: one round per pause in typing. Only the newest round may land. Every surface is
    // fetched regardless of the chip, so flipping chips is instant and never refetches.
    const timer = setTimeout(() => {
      Promise.all([
        searchPeople(term, 12).catch(() => []),
        searchPeopleByInterest(term, 12).catch(() => []),
        fetchDiscoverRooms(term, 12).catch(() => []),
        fetchForests('active', term).catch(() => []),
        searchAgoraPosts(term, null, 12).catch(() => []),
      ]).then(([named, tagged, rooms, clubs, posts]) => {
        if (mine !== seq.current) return;
        // Tagged people lead (that's the auto-detect), then name matches not already shown.
        const people: Person[] = tagged.map((p) => ({
          user_id: p.user_id,
          display_name: p.display_name,
          handle: p.handle,
          avatar_url: p.avatar_url,
          sub: [p.patron_name, p.program_abbrev, `tagged ‘${p.matched_label}’`].filter(Boolean).join(' · '),
          is_friend: p.is_friend,
        }));
        const seen = new Set(people.map((p) => p.user_id));
        for (const p of named) {
          if (seen.has(p.user_id)) continue;
          people.push({
            user_id: p.user_id,
            display_name: p.display_name,
            handle: p.handle,
            avatar_url: p.avatar_url,
            sub: [p.handle ? `@${p.handle}` : null, p.university].filter(Boolean).join(' · ') || null,
            is_friend: p.relationship === 'friends',
          });
        }
        setAnswered({ key: term, results: { people, rooms, clubs: clubs.slice(0, 12), posts } });
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [term]);

  const hasQuery = term.length >= 2;
  const loading = hasQuery && answered.key !== term;
  const r = hasQuery && !loading ? answered.results : EMPTY;
  // CORE-1 §F: the friends-only online dot on people results. Only friends can ever come back, so
  // only friends are asked about.
  const activity = useFriendActivity(r.people.filter((p) => p.is_friend).map((p) => p.user_id));
  const show = (f: Filter) => filter === 'all' || filter === f;
  const total =
    (show('people') ? r.people.length : 0) +
    (show('rooms') ? r.rooms.length : 0) +
    (show('clubs') ? r.clubs.length : 0) +
    (show('posts') ? r.posts.length : 0);

  const joinCircle = (id: string) => joins.run(id, () => joinClub(id));

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <View style={styles.top}>
        <View style={styles.bar}>
          <NavGlyph name="search" size={17} color={Colors.spaceDim} />
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Search circles, rooms, people"
            placeholderTextColor={Colors.spaceFaint}
            autoCorrect={false}
            autoCapitalize="none"
            autoFocus={!q}
            returnKeyType="search"
            accessibilityLabel="Search"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={17} color={Colors.spaceFaint} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.navigate('/social'))}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Close search">
          <Text style={styles.cancel}>Cancel</Text>
        </Pressable>
      </View>

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {FILTERS.map((f) => {
            const on = f.key === filter;
            return (
              <Pressable
                key={f.key}
                onPress={() => setFilter(f.key)}
                style={[styles.chip, on && styles.chipOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}>
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {!hasQuery ? (
          <SearchHome
            home={home}
            filter={filter}
            onTopic={(tag) => setQuery(tag)}
            onOpenCircle={(id) => openClub(router, id)}
            onOpenRoom={(id) => openRoom(router, id)}
            onSeeCircles={() => router.push('/forests')}
            onSeeRooms={() => router.push('/discover/rooms')}
          />
        ) : null}
        {loading ? <ActivityIndicator color={Colors.navEmber} style={styles.loader} /> : null}

        {show('clubs') && r.clubs.length > 0 ? (
          <>
            <Text style={styles.section}>Circles</Text>
            {r.clubs.map((c) => (
              <CircleRow key={c.id} circle={c} state={joins.state[c.id]} onPress={() => openClub(router, c.id)} onJoin={() => void joinCircle(c.id)} />
            ))}
          </>
        ) : null}

        {show('rooms') && r.rooms.length > 0 ? (
          <>
            <Text style={styles.section}>Rooms</Text>
            {r.rooms.map((room) => (
              <RoomRow
                key={room.id}
                room={{
                  id: room.id,
                  name: room.name,
                  emoji: room.emoji || null,
                  online_count: room.online_count,
                  tail: room.course_code,
                  last_activity_at: room.last_activity_at,
                }}
                locked={room.join_policy === 'code'}
                onPress={() => openRoom(router, room.id)}
              />
            ))}
          </>
        ) : null}
        <ErrorLine message={joins.error} />

        {show('people') && r.people.length > 0 ? (
          <>
            <Text style={styles.section}>People</Text>
            {r.people.map((p) => (
              <PersonRow
                key={p.user_id}
                name={p.display_name}
                avatarUrl={p.avatar_url}
                sub={p.sub}
                online={activity[p.user_id]?.online}
                isFriend={p.is_friend}
                addState={adds.state[p.user_id]}
                onAdd={() => adds.add(p.user_id)}
                onPress={() => openCampfire(router, { userId: p.user_id, handle: p.handle })}
              />
            ))}
            <ErrorLine message={adds.error} />
          </>
        ) : null}

        {show('posts') && r.posts.length > 0 ? (
          <>
            <Text style={styles.section}>Posts</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbs}>
              {r.posts.map((p) => (
                <PostThumb key={p.id} item={p} />
              ))}
            </ScrollView>
          </>
        ) : null}

        {hasQuery && !loading && total === 0 ? <EmptyLine>Nothing for “{term}” yet.</EmptyLine> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

// ── empty state ─────────────────────────────────────────────────────────────────────────────────

function SearchHome({
  home,
  filter,
  onTopic,
  onOpenCircle,
  onOpenRoom,
  onSeeCircles,
  onSeeRooms,
}: {
  home: Home | null;
  filter: Filter;
  onTopic: (tag: string) => void;
  onOpenCircle: (id: string) => void;
  onOpenRoom: (id: string) => void;
  onSeeCircles: () => void;
  onSeeRooms: () => void;
}) {
  if (!home) return <ActivityIndicator color={Colors.navEmber} style={styles.loader} />;
  const showCircles = filter === 'all' || filter === 'clubs';
  const showRooms = filter === 'all' || filter === 'rooms';
  const showPulse = filter === 'all' || filter === 'posts';
  const pulse = home.pulse;
  const topics = (pulse?.topics ?? []).slice(0, 12);
  const totals = pulse && pulse.active_people_24h != null && pulse.locked_in_now != null ? pulse : null;

  return (
    <View>
      {showCircles ? (
        <>
          <SectionTitle title="Trending circles" onSeeAll={onSeeCircles} />
          {home.circles.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.trendRow}>
              {home.circles.map((c) => (
                <TrendingCard key={c.id} circle={c} onPress={() => onOpenCircle(c.id)} />
              ))}
            </ScrollView>
          ) : (
            <QuietCard
              title="No circle is trending yet"
              body="Circles rise here when lots of different people post in them. Browse them all, or start one for your people."
              cta="Browse circles"
              onPress={onSeeCircles}
            />
          )}
        </>
      ) : null}

      {showRooms ? (
        <>
          <SectionTitle title={home.roomsLive || home.rooms.length === 0 ? 'Live rooms' : 'Rooms'} onSeeAll={onSeeRooms} />
          {home.rooms.length > 0 ? (
            home.rooms.map((room) => <RoomRow key={room.id} room={room} onPress={() => onOpenRoom(room.id)} />)
          ) : (
            <QuietCard
              title="No one's locked in in a room right now"
              body="Rooms are where people lock in together, live. Open one and whoever walks in next joins you."
              cta="See rooms"
              onPress={onSeeRooms}
            />
          )}
        </>
      ) : null}

      {showPulse ? (
        <>
          <SectionTitle title="Campus right now" />
          {totals ? (
            <View style={styles.pulseLine}>
              <LiveDot />
              <Text style={styles.pulseText}>
                <Text style={styles.pulseLive}>{totals.active_people_24h?.toLocaleString()} active</Text>
                {` · ${totals.locked_in_now?.toLocaleString()} locked in`}
              </Text>
            </View>
          ) : null}
          {topics.length > 0 ? (
            <View style={styles.topics}>
              {topics.map((t) => (
                <Pressable
                  key={t.tag}
                  onPress={() => onTopic(t.tag)}
                  style={({ pressed }) => [styles.topic, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Search ${t.tag}, ${t.people} people posting`}>
                  <Text style={styles.topicText}>
                    {t.tag.startsWith('#') ? t.tag : `#${t.tag}`}
                    <Text style={styles.topicCount}>{` · ${t.people} ${t.people === 1 ? 'person' : 'people'}`}</Text>
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <Text style={styles.waking}>
              {totals
                ? 'No topic has caught on yet today. When a few people post about the same thing, it shows up here.'
                : 'Campus is waking up. When a few people post about the same thing, it shows up here.'}
            </Text>
          )}
        </>
      ) : null}

    </View>
  );
}

function SectionTitle({ title, onSeeAll }: { title: string; onSeeAll?: () => void }) {
  return (
    <View style={styles.secRow}>
      <Text style={styles.secTitle} accessibilityRole="header">
        {title}
      </Text>
      {onSeeAll ? (
        <Pressable onPress={onSeeAll} hitSlop={8} accessibilityRole="link" accessibilityLabel={`${title}, see all`}>
          <Text style={styles.seeAll}>See all</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function QuietCard({ title, body, cta, onPress }: { title: string; body: string; cta: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.quiet, pressed && styles.pressed]} accessibilityRole="button">
      <Text style={styles.quietTitle}>{title}</Text>
      <Text style={styles.quietBody}>{body}</Text>
      <Text style={styles.quietCta}>{cta} ›</Text>
    </Pressable>
  );
}

const TREND_W = 156;

function TrendingCard({ circle: c, onPress }: { circle: TrendCard; onPress: () => void }) {
  const color = brandColorFor(c.id, c.brand_color);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.trend, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Open ${c.name}, circle, ${c.member_count} members`}>
      <View style={[styles.trendCover, { backgroundColor: color }]}>
        {c.cover_url ? <Image source={{ uri: c.cover_url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} /> : null}
        <View style={styles.trendLogo}>
          <CircleLogo id={c.id} name={c.name} emoji={c.emoji} logoUrl={c.logo_url} brandColor={c.brand_color} size={34} />
        </View>
      </View>
      <View style={styles.trendBody}>
        <Text style={styles.trendName} numberOfLines={1}>
          {c.name}
        </Text>
        <Text style={styles.trendMeta} numberOfLines={1}>
          {circleStatLine(c.member_count)}
        </Text>
        {c.posts_7d != null && c.posts_7d > 0 ? (
          <Text style={styles.trendMeta} numberOfLines={1}>
            <Text style={styles.trendUp}>{`↑ ${c.posts_7d} ${c.posts_7d === 1 ? 'post' : 'posts'}`}</Text> this week
          </Text>
        ) : c.locked_in_now > 0 ? (
          <Text style={[styles.trendMeta, styles.trendUp]} numberOfLines={1}>
            {c.locked_in_now} out now
          </Text>
        ) : (
          <Text style={styles.trendMeta} numberOfLines={1}>
            Active today
          </Text>
        )}
      </View>
    </Pressable>
  );
}

// ── result rows ─────────────────────────────────────────────────────────────────────────────────

function CircleRow({
  circle: c,
  state,
  onPress,
  onJoin,
}: {
  circle: ForestSummary;
  state?: JoinState;
  onPress: () => void;
  onJoin: () => void;
}) {
  const b = c as ForestSummary & { logo_url?: string | null; brand_color?: string | null };
  const joined = c.my_status === 'active' || state === 'joined';
  const requested = c.my_status === 'pending' || state === 'requested';
  return (
    <View style={styles.row}>
      <Pressable style={styles.rowMain} onPress={onPress} accessibilityRole="button" accessibilityLabel={`Open ${c.name}, circle`}>
        <CircleLogo id={c.id} name={c.name} emoji={c.emoji} logoUrl={b.logo_url} brandColor={b.brand_color} size={42} />
        <View style={styles.rowText}>
          <Text style={styles.rowName} numberOfLines={1}>
            {c.name}
          </Text>
          {c.purpose ? (
            <Text style={styles.rowPurpose} numberOfLines={2}>
              {c.purpose}
            </Text>
          ) : null}
          <Text style={styles.rowSub} numberOfLines={1}>
            {circleStatLine(c.member_count)}
            {c.locked_in_now > 0 ? <Text style={styles.rowLive}>{` · ${c.locked_in_now} out now`}</Text> : null}
          </Text>
        </View>
      </Pressable>
      {joined ? (
        <KindPill label="Joined ✓" tone="done" accessibilityLabel={`Joined ${c.name}`} />
      ) : requested ? (
        <KindPill label="Requested" tone="done" accessibilityLabel={`Requested to join ${c.name}`} />
      ) : (
        <KindPill label="Join" busy={state === 'busy'} onPress={onJoin} accessibilityLabel={`Join ${c.name}`} />
      )}
    </View>
  );
}

function RoomRow({ room, locked = false, onPress }: { room: LiveRoomRow; locked?: boolean; onPress: () => void }) {
  return (
    <View style={styles.row}>
      <Pressable style={styles.rowMain} onPress={onPress} accessibilityRole="button" accessibilityLabel={`Open ${room.name}, room`}>
        <RoomTile emoji={room.emoji} size={38} live={room.online_count > 0} />
        <View style={styles.rowText}>
          <Text style={styles.rowName} numberOfLines={1}>
            {room.name}
          </Text>
          <RoomLiveLine lockedIn={room.online_count} lastActiveAt={room.last_activity_at} tail={[room.tail, locked ? 'code to enter' : null].filter(Boolean).join(' · ') || null} />
        </View>
      </Pressable>
      <KindPill label="Enter" tone="quiet" onPress={onPress} accessibilityLabel={`Enter ${room.name}`} />
    </View>
  );
}

const THUMB_W = 96;

/** A post as a 4:5 thumbnail: its photo, a video's poster frame (with ▶ length), or its words. */
function PostThumb({ item }: { item: AgoraItem }) {
  const router = useRouter();
  const video = itemVideo(item);
  const photo = video ? null : (agoraPhotoUrl(item.photo_path) ?? item.attachments?.find((a) => a.kind === 'art')?.snapshot.art_url ?? null);
  const [poster, setPoster] = useState<string | null>(null);
  useEffect(() => {
    if (!video) return;
    let live = true;
    getAgoraVideoUrls(item.id).then((u) => {
      if (live) setPoster(u?.posterUrl ?? null);
    });
    return () => {
      live = false;
    };
  }, [item.id, video]);
  const image = photo ?? poster;
  const [a, b] = bannerFor(item.user_id);
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/agora/[id]', params: { id: item.id, type: item.item_type } } as never)}
      style={({ pressed }) => [styles.thumb, pressed && styles.pressed]}
      accessibilityRole="imagebutton"
      accessibilityLabel={`Post by ${item.display_name}${video ? ', video' : ''}${item.body ? `: ${item.body}` : ''}`}>
      {image ? (
        <Image source={{ uri: image }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
      ) : (
        <LinearGradient colors={[a, b]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, styles.thumbText]}>
          <Text style={styles.thumbBody} numberOfLines={5}>
            {item.body ?? ''}
          </Text>
        </LinearGradient>
      )}
      {video ? (
        <View style={styles.thumbBadge}>
          <Ionicons name="play" size={9} color="#fff" />
          <Text style={styles.thumbBadgeText}>{formatClipLength(video.duration_s)}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.spaceBg },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
  },
  bar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    height: 46,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.pill,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.navEmber,
  },
  input: { flex: 1, fontFamily: Fonts.body, fontSize: 15, color: Colors.ink, paddingVertical: 0 },
  cancel: { fontFamily: Fonts.bodySemiBold, fontSize: 15, color: Colors.muted },
  chips: { gap: Spacing.two, paddingHorizontal: Spacing.three, paddingVertical: Spacing.twelve },
  chip: {
    paddingHorizontal: Spacing.three,
    height: 34,
    justifyContent: 'center',
    borderRadius: Radius.pill,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  chipOn: { backgroundColor: Colors.ink, borderColor: Colors.ink },
  chipText: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: Colors.muted },
  chipTextOn: { color: Colors.spaceBg },
  body: { paddingHorizontal: Spacing.three, paddingBottom: 120 },
  section: { marginTop: Spacing.three, marginBottom: Spacing.one, fontFamily: Fonts.bodyBold, fontSize: 16, color: Colors.ink },
  loader: { marginTop: Spacing.four },
  pressed: { opacity: 0.75 },

  secRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Spacing.three, marginBottom: Spacing.two },
  secTitle: { fontFamily: Fonts.bodyBold, fontSize: 12, letterSpacing: 0.7, textTransform: 'uppercase', color: Colors.spaceDim },
  seeAll: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.navEmber2 },

  trendRow: { gap: 10, paddingRight: Spacing.three },
  trend: {
    width: TREND_W,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  trendCover: { height: 70 },
  trendLogo: { position: 'absolute', left: 8, bottom: -15 },
  trendBody: { paddingTop: 20, paddingHorizontal: 10, paddingBottom: 10, gap: 1 },
  trendName: { fontFamily: Fonts.bodyBold, fontSize: 13.5, color: Colors.ink },
  trendMeta: { fontFamily: Fonts.body, fontSize: 11.5, color: Colors.spaceDim },
  trendUp: { fontFamily: Fonts.bodySemiBold, color: LIVE_GREEN },

  quiet: {
    padding: Spacing.three,
    borderRadius: 14,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: Colors.spaceLine,
    gap: 4,
  },
  quietTitle: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  quietBody: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 18, color: Colors.spaceDim },
  quietCta: { marginTop: 4, fontFamily: Fonts.bodyBold, fontSize: 12.5, color: CIRCLE_PURPLE },

  pulseLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: Spacing.two },
  pulseText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.spaceDim },
  pulseLive: { color: LIVE_GREEN },
  topics: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  topic: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radius.pill,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  topicText: { fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.ink },
  topicCount: { fontFamily: Fonts.body, color: Colors.spaceDim },
  waking: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 18, color: Colors.spaceDim },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.spaceLine,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.twelve, minWidth: 0 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowName: { fontFamily: Fonts.bodyBold, fontSize: 14.5, color: Colors.ink },
  rowPurpose: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 17, color: Colors.muted },
  rowSub: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },
  rowLive: { fontFamily: Fonts.bodySemiBold, color: LIVE_GREEN },

  thumbs: { gap: 6, paddingRight: Spacing.three },
  thumb: { width: THUMB_W, aspectRatio: 4 / 5, borderRadius: 10, overflow: 'hidden', backgroundColor: Colors.spacePanel2 },
  thumbText: { padding: 8, justifyContent: 'flex-end' },
  thumbBody: { fontFamily: Fonts.bodySemiBold, fontSize: 11, lineHeight: 14, color: '#fff' },
  thumbBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  thumbBadgeText: { fontFamily: Fonts.bodyBold, fontSize: 10, color: '#fff' },
});
