import { useRouter } from 'expo-router';
import { memo, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ActivityDot } from '@/components/activity/activity-dot';
import { V2_COMPOSE_HREF } from '@/components/nav/bottom-bar-v2';
import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useFriendActivity } from '@/hooks/use-friend-activity';
import { useAuth } from '@/lib/auth/auth-context';
import type { AgoraItem } from '@/types/database';

// THE STORY RAIL (FEED_AND_NAV §3–4): the top of the Friends feed.
//
//   · First circle = YOUR avatar with a + badge, labelled "Post" — this is where posting lives now
//     (it left the footer; the footer's center is Lock-in). Tap → the composer, which auto-detects
//     the spot from GPS (§6).
//   · Then your friends who posted TODAY (present tense — §1 rule 4: it expires with the day), newest
//     first. Tap → their latest post. A friend who is live on a campus spot right now gets a green
//     dot (friends_on_map, 0308 — already ghost/friend/block-gated server-side).
//
// Derived from the loaded feed. The one extra read is CORE-1 §F's friends-only online dot
// (friend_activity, 0323), shown when a friend has the app open and is NOT already wearing the
// on-campus dot — one dot per avatar. No counts, nothing to rank.

const SIZE = 60;
const TODAY_MS = 24 * 60 * 60_000;

type Story = { userId: string; name: string; avatarUrl: string | null; latestId: string; latestType: string };

export function storiesFrom(items: AgoraItem[], myId: string | undefined, now = Date.now()): Story[] {
  const seen = new Map<string, Story>();
  for (const it of items) {
    if (it.user_id === myId || seen.has(it.user_id)) continue;
    if (now - new Date(it.created_at).getTime() > TODAY_MS) continue;
    seen.set(it.user_id, {
      userId: it.user_id,
      name: it.display_name || 'Friend',
      avatarUrl: it.avatar_url ?? null,
      latestId: it.id,
      latestType: it.item_type,
    });
  }
  return [...seen.values()];
}

export const StoryRail = memo(function StoryRail({ items, liveFriendIds }: { items: AgoraItem[]; liveFriendIds: Set<string> }) {
  const router = useRouter();
  const { profile, session } = useAuth();
  const myId = session?.user.id;
  const stories = useMemo(() => storiesFrom(items, myId), [items, myId]);
  const activity = useFriendActivity(useMemo(() => stories.map((s) => s.userId), [stories]));
  const myName = profile?.display_name || profile?.handle || 'You';

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
      <Pressable
        style={styles.item}
        onPress={() => router.push(V2_COMPOSE_HREF as never)}
        accessibilityRole="button"
        accessibilityLabel="Post something">
        <View style={[styles.ring, styles.ringMine]}>
          <MatchAvatar name={myName} avatarUrl={profile?.avatar_url ?? null} size={SIZE - 8} />
          <View style={styles.plusBadge}>
            <Icon name="plus" size={13} color={V2.ctaInk} />
          </View>
        </View>
        <Text style={[styles.label, styles.labelMine]} numberOfLines={1}>
          Post
        </Text>
      </Pressable>

      {stories.map((s) => {
        const live = liveFriendIds.has(s.userId);
        return (
          <Pressable
            key={s.userId}
            style={styles.item}
            onPress={() => router.push({ pathname: '/agora/[id]', params: { id: s.latestId, type: s.latestType } })}
            accessibilityRole="button"
            accessibilityLabel={live ? `${s.name}, on campus now` : `${s.name}'s latest post`}>
            <View style={[styles.ring, live && styles.ringLive]}>
              <MatchAvatar name={s.name} avatarUrl={s.avatarUrl} size={SIZE - 8} />
              {live ? <View style={styles.liveDot} /> : <ActivityDot online={activity[s.userId]?.online} avatarSize={SIZE - 8} />}
            </View>
            <Text style={styles.label} numberOfLines={1}>
              {s.name.split(' ')[0]}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  rail: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 12, gap: 12 },
  item: { width: SIZE + 4, alignItems: 'center', gap: 5 },
  ring: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 2,
    borderColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringMine: { borderColor: V2.line, borderStyle: 'dashed' },
  ringLive: { borderColor: '#39D98A' },
  plusBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: V2.ember2,
    borderWidth: 2,
    borderColor: V2.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: '#39D98A',
    borderWidth: 2,
    borderColor: V2.bg,
  },
  label: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: V2.ink, maxWidth: SIZE + 4 },
  labelMine: { color: V2.ember2, fontFamily: Fonts.bodyBold },
});
