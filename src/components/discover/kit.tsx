import { Image } from 'expo-image';
import { useCallback, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { ActivityDot } from '@/components/activity/activity-dot';
import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { Icon } from '@/components/ui/icon';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { brandColorFor, initialsFor, inkOn, stableIndex, type Branding } from '@/lib/api/branding';
import type { JoinOutcome } from '@/lib/api/discover';
import { sendFriendRequest } from '@/lib/api/friend-requests';
import { getErrorMessage } from '@/lib/errors';

// The Discover kit (ShareSpot ss2): the pieces every Search surface is built from, so the board
// (345), the active search (349) and the browse pages (354–357) read as one system.
//   • SectionHead — "Trending rooms ›": the header IS the link to the full browse page.
//   • PersonTile / PersonRow — circular avatar, name, why, inline + Add.
//   • CoverCard — cover photo on the brand colour + square logo + 2-line purpose (spec 24 mock A).
//   • TopicTile — #topic with its post count.
//   • JoinButton / AddButton — the inline action with busy / done states.

// Banner gradients from the mocks (green run club, ember study, cyan gaming, pink art, legend).
const BANNERS: readonly [string, string][] = [
  ['#1FA463', '#0F7A52'],
  ['#FF7A2F', '#C9461C'],
  ['#45C9D6', '#2A8F9C'],
  ['#F08DB5', '#C2477E'],
  ['#9D6BFF', '#6A3FC9'],
  ['#FFB05A', '#D9792A'],
];

/** A stable banner for an id, so a room keeps its colour across screens. */
export function bannerFor(id: string): readonly [string, string] {
  return BANNERS[stableIndex(id, BANNERS.length)];
}

export function SectionHead({ title, onSeeAll, right }: { title: string; onSeeAll?: () => void; right?: ReactNode }) {
  const body = (
    <View style={styles.headRow}>
      <Text style={styles.head} accessibilityRole="header">
        {title}
      </Text>
      {right ?? (onSeeAll ? <Icon name="forward" size={16} color={Colors.spaceDim} /> : null)}
    </View>
  );
  if (!onSeeAll) return body;
  return (
    <Pressable onPress={onSeeAll} accessibilityRole="link" accessibilityLabel={`${title}, see all`} hitSlop={6}>
      {body}
    </Pressable>
  );
}

// ── people ──────────────────────────────────────────────────────────────────────────────────────

export type AddState = 'busy' | 'sent';

/** One add-friend state map per screen. Errors surface through `error`. */
export function useAddFriend() {
  const [state, setState] = useState<Record<string, AddState>>({});
  const [error, setError] = useState<string | null>(null);
  const add = useCallback(async (userId: string) => {
    setError(null);
    setState((s) => ({ ...s, [userId]: 'busy' }));
    try {
      await sendFriendRequest(userId);
      setState((s) => ({ ...s, [userId]: 'sent' }));
    } catch (e) {
      setState((s) => {
        const next = { ...s };
        delete next[userId];
        return next;
      });
      setError(getErrorMessage(e, "Couldn't send that request."));
    }
  }, []);
  return { state, add, error };
}

export function AddButton({
  name,
  state,
  isFriend,
  onPress,
}: {
  name: string;
  state?: AddState;
  isFriend?: boolean;
  onPress: () => void;
}) {
  if (isFriend) {
    return (
      <View style={[styles.add, styles.addDone]}>
        <Text style={styles.addDoneText}>Friends</Text>
      </View>
    );
  }
  const sent = state === 'sent';
  return (
    <Pressable
      onPress={onPress}
      disabled={!!state}
      style={({ pressed }) => [styles.add, sent && styles.addDone, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={sent ? `Request sent to ${name}` : `Add ${name}`}>
      {state === 'busy' ? (
        <ActivityIndicator size="small" color={Colors.ink} />
      ) : (
        <>
          <Icon name={sent ? 'check' : 'plus'} size={12} color={sent ? Colors.green : Colors.onEmber} />
          <Text style={sent ? styles.addDoneText : styles.addText}>{sent ? 'Sent' : 'Add'}</Text>
        </>
      )}
    </Pressable>
  );
}

export function PersonTile({
  name,
  avatarUrl,
  sub,
  live,
  isFriend,
  addState,
  onAdd,
  onPress,
}: {
  name: string;
  avatarUrl: string | null;
  sub: string | null;
  live?: boolean;
  isFriend?: boolean;
  addState?: AddState;
  onAdd: () => void;
  onPress: () => void;
}) {
  return (
    <View style={styles.tile}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Open ${name}'s Campfire`} style={styles.tileTop}>
        <MatchAvatar name={name} avatarUrl={avatarUrl} size={56} live={live} />
        <Text style={styles.tileName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.tileSub} numberOfLines={1}>
          {sub ?? ' '}
        </Text>
      </Pressable>
      <AddButton name={name} state={addState} isFriend={isFriend} onPress={onAdd} />
    </View>
  );
}

export function PersonRow({
  name,
  avatarUrl,
  sub,
  live,
  online,
  isFriend,
  addState,
  onAdd,
  onPress,
}: {
  name: string;
  avatarUrl: string | null;
  sub: string | null;
  live?: boolean;
  /** CORE-1 §F friends-only online dot (friend_activity). Skipped when `live` already draws one. */
  online?: boolean;
  isFriend?: boolean;
  addState?: AddState;
  onAdd?: () => void;
  onPress: () => void;
}) {
  return (
    <View style={styles.row}>
      <Pressable onPress={onPress} style={styles.rowMain} accessibilityRole="button" accessibilityLabel={`Open ${name}'s Campfire`}>
        <View>
          <MatchAvatar name={name} avatarUrl={avatarUrl} size={44} live={live} />
          {live ? null : <ActivityDot online={online} avatarSize={44} />}
        </View>
        <View style={styles.flex}>
          <Text style={styles.rowName} numberOfLines={1}>
            {name}
          </Text>
          {sub ? (
            <Text style={styles.rowSub} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {onAdd ? <AddButton name={name} state={addState} isFriend={isFriend} onPress={onAdd} /> : null}
    </View>
  );
}

// ── rooms & clubs ───────────────────────────────────────────────────────────────────────────────

export type JoinState = 'busy' | JoinOutcome['kind'];

export function JoinButton({ label, state, onPress }: { label: string; state?: JoinState; onPress: () => void }) {
  const done = state === 'joined' || state === 'requested';
  return (
    <Pressable
      onPress={onPress}
      disabled={state === 'busy' || done}
      style={({ pressed }) => [styles.join, done && styles.joinDone, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={done ? (state === 'joined' ? `Joined ${label}` : `Requested ${label}`) : `Join ${label}`}>
      {state === 'busy' ? (
        <ActivityIndicator size="small" color={Colors.navEmber2} />
      ) : (
        <Text style={[styles.joinText, done && styles.joinDoneText]}>
          {state === 'joined' ? 'Joined' : state === 'requested' ? 'Requested' : 'Join'}
        </Text>
      )}
    </Pressable>
  );
}

/** One join-state map per screen; `run` wraps any join call that returns a JoinOutcome. */
export function useJoin() {
  const [state, setState] = useState<Record<string, JoinState>>({});
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (id: string, go: () => Promise<JoinOutcome>) => {
    setError(null);
    setState((s) => ({ ...s, [id]: 'busy' }));
    const r = await go();
    setState((s) => {
      const next = { ...s };
      if (r.kind === 'joined' || r.kind === 'requested') next[id] = r.kind;
      else delete next[id];
      return next;
    });
    if (r.kind === 'error') setError(r.message);
  }, []);
  return { state, run, error };
}

// Mock A (spec 24 item 1): an 86px cover photo on the club's brand colour, and a 40px square logo
// over the cover's bottom-left edge. No cover → the colour alone; no logo → initials on the colour.
// Never an emoji. There is no blurhash column, so the colour IS the placeholder: the photo fades in
// over it and a card never pops from blank.
export const COVER_HEIGHT = 86;
const LOGO_SIZE = 40;
/** How far the logo hangs below the cover. */
const LOGO_OVERHANG = 16;
const ACTION_HEIGHT = 34;

/** The cover + logo block on its own: Search cards and the owner's branding editor preview. */
export function BrandCover({ id, name, branding }: { id: string; name: string; branding?: Branding | null }) {
  const color = brandColorFor(id, branding?.brand_color);
  const cover = branding?.cover_url || null;
  const logo = branding?.logo_url || null;
  return (
    <View style={styles.brand} collapsable={false}>
      <View style={[styles.brandCover, { backgroundColor: color }]}>
        {cover ? (
          <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} accessible={false} />
        ) : null}
      </View>
      <View style={[styles.brandLogo, { backgroundColor: color }]}>
        {logo ? (
          <Image source={{ uri: logo }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessible={false} />
        ) : (
          <Text style={[styles.brandInitials, { color: inkOn(color) }]} numberOfLines={1}>
            {initialsFor(name)}
          </Text>
        )}
      </View>
    </View>
  );
}

export function CoverCard({
  id,
  branding,
  title,
  sub,
  tagline,
  online,
  locked,
  width,
  action,
  onPress,
}: {
  id: string;
  /** cover_url / logo_url / brand_color (0339). Absent or null → the derived colour + initials. */
  branding?: Branding | null;
  title: string;
  sub?: string | null;
  /** The club's purpose line ("What you're reading, what to read next…"). Wraps to two lines. */
  tagline?: string | null;
  /** Live count; hidden at 0. */
  online?: number;
  /** Code-gated room. */
  locked?: boolean;
  /** Fixed width for a swipe row; full width when absent. */
  width?: number;
  action?: ReactNode;
  onPress: () => void;
}) {
  const live = online && online > 0 ? online : 0;
  return (
    <View style={[styles.cover, width ? { width } : null]}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Open ${title}`}>
        <BrandCover id={id} name={title} branding={branding} />
        {/* No fixed height anywhere below: the purpose line always has room for its second line. */}
        <View style={styles.coverBody}>
          <View style={styles.titleRow}>
            {locked ? <Icon name="lock" size={13} color={Colors.gold} /> : null}
            <Text style={styles.coverTitle} numberOfLines={1}>
              {title}
            </Text>
          </View>
          {tagline ? (
            <Text style={styles.coverTagline} numberOfLines={2}>
              {tagline}
            </Text>
          ) : null}
          {sub || live ? (
            <View style={styles.metaRow}>
              {sub ? (
                <Text style={styles.coverSub} numberOfLines={1}>
                  {sub}
                </Text>
              ) : null}
              {live ? (
                <View style={styles.online}>
                  <View style={styles.onlineDot} />
                  <Text style={styles.onlineText} numberOfLines={1}>
                    {live} locked in
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </Pressable>
      {/* Join sits on the cover's bottom-right edge, opposite the logo, so the text below gets the
          card's full width — in a 220px swipe card too. */}
      {action ? (
        <View style={styles.coverAction} collapsable={false}>
          {action}
        </View>
      ) : null}
    </View>
  );
}

// ── topics ──────────────────────────────────────────────────────────────────────────────────────

export function TopicTile({ tag, count, onPress }: { tag: string; count: number; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.topic, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Posts about ${tag}`}>
      <Text style={styles.topicTag} numberOfLines={1}>
        {tag}
      </Text>
      <Text style={styles.topicCount}>{count === 0 ? 'be the first' : `${formatCount(count)} ${count === 1 ? 'post' : 'posts'}`}</Text>
    </Pressable>
  );
}

export function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return String(n);
}

export function EmptyLine({ children, onPress }: { children: ReactNode; onPress?: () => void }) {
  if (!onPress) return <Text style={styles.empty}>{children}</Text>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Text style={[styles.empty, styles.emptyLink]}>{children}</Text>
    </Pressable>
  );
}

export function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return <Text style={styles.error}>{message}</Text>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.four,
    marginBottom: Spacing.twelve,
  },
  head: { fontFamily: Fonts.bodyBold, fontSize: 17, color: Colors.ink },

  add: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 64,
    height: 30,
    paddingHorizontal: Spacing.twelve,
    borderRadius: Radius.pill,
    backgroundColor: Colors.navEmber2,
  },
  addText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.onEmber },
  addDone: { backgroundColor: Colors.spacePanel2, borderWidth: 1, borderColor: Colors.spaceLine },
  addDoneText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.muted },

  tile: {
    width: 128,
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
    borderRadius: 16,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  tileTop: { alignItems: 'center', gap: 4, alignSelf: 'stretch' },
  tileName: { marginTop: 6, fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink, maxWidth: '100%' },
  tileSub: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim, maxWidth: '100%' },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingVertical: Spacing.twelve,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.spaceLine,
  },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Spacing.twelve },
  rowName: { fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink },
  rowSub: { marginTop: 2, fontFamily: Fonts.body, fontSize: 13, color: Colors.spaceDim },

  join: {
    minWidth: 72,
    height: 34,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    borderColor: Colors.navEmber2,
  },
  joinText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.navEmber2 },
  joinDone: { borderColor: Colors.spaceLine, backgroundColor: Colors.spacePanel2 },
  joinDoneText: { color: Colors.muted },

  cover: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  brand: { height: COVER_HEIGHT + LOGO_OVERHANG },
  brandCover: { height: COVER_HEIGHT, overflow: 'hidden' },
  brandLogo: {
    position: 'absolute',
    left: Spacing.twelve,
    top: COVER_HEIGHT + LOGO_OVERHANG - LOGO_SIZE,
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: Colors.spacePanel,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandInitials: { fontFamily: Fonts.bodyBold, fontSize: 14, letterSpacing: 0.3 },
  coverAction: {
    position: 'absolute',
    top: COVER_HEIGHT - ACTION_HEIGHT / 2,
    right: Spacing.twelve,
    borderRadius: Radius.pill,
    backgroundColor: Colors.spacePanel,
  },
  coverBody: { paddingTop: Spacing.two, paddingHorizontal: Spacing.twelve, paddingBottom: Spacing.twelve },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  coverTitle: { flexShrink: 1, fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink },
  coverTagline: { marginTop: 3, fontFamily: Fonts.body, fontSize: 13, lineHeight: 18, color: Colors.muted },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginTop: 6 },
  coverSub: { flexShrink: 1, fontFamily: Fonts.body, fontSize: 12.5, color: Colors.spaceDim },
  online: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 },
  onlineDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#39D98A' },
  onlineText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: '#39D98A' },

  topic: {
    width: 132,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.twelve,
    borderRadius: 16,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    gap: 4,
  },
  topicTag: { fontFamily: Fonts.bodyBold, fontSize: 16, color: Colors.navEmber2 },
  topicCount: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },

  empty: { fontFamily: Fonts.body, fontSize: 14, color: Colors.spaceDim, paddingVertical: Spacing.twelve },
  emptyLink: { color: Colors.navEmber2 },
  error: { fontFamily: Fonts.body, fontSize: 13, color: Colors.danger, paddingVertical: Spacing.two },
});
