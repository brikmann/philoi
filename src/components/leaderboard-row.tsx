import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { BurningName } from '@/components/burning-name';
import { RankBadge } from '@/components/rank-badge';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { shortName } from '@/lib/format';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRankTier } from '@/lib/rank-tiers';
import { supabase } from '@/lib/supabase';
import type { LeaderboardRow as LeaderboardRowType } from '@/types/database';

type LeaderboardRowProps = {
  rank: number;
  row: LeaderboardRowType;
  isMe: boolean;
  /** Omit for cross-circle leaderboards (e.g. university-leaderboard.tsx) — report/block needs a single circle context, so it's disabled there. */
  groupId?: string;
  onChanged?: () => void;
};

// The avatar is 36px; the ring needs room outside it without shifting the row's layout.
const AVATAR_RING_SIZE = 44;

export function LeaderboardRow({ rank, row, isMe, groupId, onChanged }: LeaderboardRowProps) {
  const router = useRouter();
  const { session } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);

  // Same long-press report/block pattern as feed-item.tsx and chat-panel.tsx — makes a
  // member's profile reportable/blockable from the leaderboard, not just from a message or
  // check-in. circleId gives the report admin-filtering context (see report.tsx).
  async function handleBlock() {
    if (!session) return;
    await supabase.from('blocked_users').insert({ blocker_id: session.user.id, blocked_id: row.user_id });
    onChanged?.();
    Alert.alert('User blocked', "You won't see their posts or messages anymore.");
  }

  return (
    <>
      <Pressable onLongPress={groupId && !isMe ? () => setMoreOpen(true) : undefined} style={[styles.container, isMe && styles.me]}>
        <Text style={styles.rank}>{rank}</Text>
        {/* The plain avatar — halos and titles are retired-economy cosmetics and stay off rows. */}
        <View style={styles.avatarRing}>
          {row.avatar_url ? (
            <Image source={{ uri: row.avatar_url }} style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, styles.avatarFallback]}>
              <Text style={styles.avatarInitial}>{row.display_name.charAt(0).toUpperCase()}</Text>
            </View>
          )}
        </View>
        <View style={styles.nameColumn}>
          <BurningName userId={row.user_id} style={styles.name} numberOfLines={1} suffix={isMe ? ' (you)' : undefined}>
            {shortName(row.display_name)}
          </BurningName>
          <Text style={styles.handle}>@{row.handle ?? 'newcomer'}</Text>
        </View>
        <View style={styles.tierColumn}>
          <View>
            <RankBadge tier={row.tier} division={row.division} size={32} />
          </View>
          <Text style={styles.tierText}>{formatRankTier(row.tier, row.division)}</Text>
          <Text style={styles.xpText}>{Math.round(row.score).toLocaleString()} XP</Text>
        </View>
      </Pressable>
      {groupId && !isMe && (
        <ReportBlockSheet
          visible={moreOpen}
          onClose={() => setMoreOpen(false)}
          onReport={() => router.push(`/report?userId=${row.user_id}&circleId=${groupId}`)}
          onBlock={handleBlock}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.input,
  },
  me: {
    backgroundColor: Colors.achieverBg,
  },
  rank: {
    width: 20,
    fontFamily: Fonts.bodyBold,
    color: Colors.muted,
    textAlign: 'center',
  },
  avatarRing: {
    width: AVATAR_RING_SIZE,
    height: AVATAR_RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarFallback: {
    backgroundColor: Colors.plum,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    color: Colors.cream,
    fontFamily: Fonts.bodyBold,
  },
  nameColumn: {
    flex: 1,
  },
  name: {
    fontFamily: Fonts.bodyBold,
    color: Colors.ink,
  },
  handle: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: Colors.muted,
  },
  tierColumn: {
    alignItems: 'center',
    gap: 2,
  },
  tierText: {
    fontFamily: Fonts.bodyExtraBold,
    fontSize: 11,
    color: Colors.muted,
  },
  xpText: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.muted,
  },
});
