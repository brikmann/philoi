import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, type ReactNode } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { ItemArt } from '@/components/economy/item-art';
import { PushOffBanner } from '@/components/push-off-banner';
import { RankBadge } from '@/components/rank-badge';
import { FlameLogo } from '@/components/ui/flame-logo';
import { Screen } from '@/components/ui/screen';
import { SpaceEmpty, SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useNotifications } from '@/hooks/use-notifications';
import { useAuth } from '@/lib/auth/auth-context';
import { competitionOptedIn } from '@/lib/competition';
import { getItem } from '@/lib/economy/catalog';
import { formatRelativeTime } from '@/lib/format';
import { RANK_TIER_METAL } from '@/lib/rank-tiers';
import type { NotificationEvent, NotificationImageShape, RankTierName } from '@/types/database';

// The bell feed (§F1, mock 106).
//
// Opening it marks everything read — the badge is "there is something you haven't looked at", and
// you are now looking at it. Per-row read state would mean a list of individually-dismissable
// items, which is an inbox; this is an activity log.
//
// Standing rows ("You're #9 of 9") are competition, which is opt-in (0289). The server stopped
// writing them for anyone who hasn't opted in, but the rows written before that still sit in the
// log — so they only draw for someone who has turned "Show me global standings" on.
const STANDING_TYPES = new Set(['daily_placement', 'season_ending']);

// Economy v2: ranks are retired. Every rank row (ranked_up, friend_ranked_up, rank_dropped,
// season_new_rank, ...) is hidden — including historical rows the server wrote before the purge.
const isRankRow = (n: NotificationEvent) => /rank/i.test(n.type);

export default function NotificationsScreen() {
  const router = useRouter();
  const { items: allItems, loading, error, refreshItems, markAllRead } = useNotifications();
  const { profile } = useAuth();
  const competing = competitionOptedIn(profile);
  const items = useMemo(
    () =>
      allItems.filter(
        (n) => (competing || !STANDING_TYPES.has(n.type)) && !(ECONOMY_V2_ENABLED && isRankRow(n))
      ),
    [allItems, competing]
  );

  // Mock 352: grouped Today / Earlier, one header each, community-first rows unchanged.
  const rows = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const out: ({ kind: 'header'; key: string; label: string } | { kind: 'n'; key: string; n: NotificationEvent })[] = [];
    let section: 'today' | 'earlier' | null = null;
    for (const n of items) {
      const s = new Date(n.created_at) >= startOfToday ? 'today' : 'earlier';
      if (s !== section) {
        section = s;
        out.push({ kind: 'header', key: `h:${s}`, label: s === 'today' ? 'Today' : 'Earlier' });
      }
      out.push({ kind: 'n', key: n.id, n });
    }
    return out;
  }, [items]);

  useEffect(() => {
    // Load and clear the badge together. markAllRead refetches, so this is one round trip, not two.
    markAllRead();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount; markAllRead is stable per user but re-running on every identity change would re-mark on each render
  }, []);

  function open(n: NotificationEvent) {
    if (!n.route) return;
    // 🔴 CRASH GUARD. A malformed row can carry an unfilled dynamic segment — e.g. route
    // '/group/[groupId]' with route_params holding the literal placeholder "[group id]" instead of
    // a real UUID. Pushed blind, that literal reached the target screen's `where id = $1` and threw
    // `invalid input syntax for type uuid: "[group id]"`, crashing the app from the bell. Every
    // `[param]` the route declares must have a real, non-placeholder value before we navigate;
    // otherwise the tap is a no-op (the row still renders) rather than a crash.
    const needed = [...n.route.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]);
    const params = (n.route_params ?? {}) as Record<string, unknown>;
    const missing = needed.some((key) => {
      const v = params[key];
      return typeof v !== 'string' || v.trim() === '' || /^\[.*\]$/.test(v.trim());
    });
    if (missing) {
      if (__DEV__) console.warn('notification: skipping tap, bad route params', n.route, params);
      return;
    }
    // The route was stored when the event was written, so this needs no per-type switch and an old
    // row keeps working after a screen is renamed.
    router.push({ pathname: n.route as never, params: n.route_params as never });
  }

  return (
    // Top edge only: the global footer owns the bottom inset.
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Notifications" />

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {/* The feed fills either way; this is for the half of delivery the feed can't see. */}
      <PushOffBanner />

      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        contentContainerStyle={items.length === 0 ? styles.emptyWrap : styles.list}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refreshItems} tintColor={Colors.navEmber} />}
        ListEmptyComponent={
          loading ? null : (
            <View style={styles.empty}>
              <FlameLogo size={56} />
              <SpaceEmpty
                title="Nothing yet"
                body="Friend requests, challenges and campfire activity will show up here."
              />
            </View>
          )
        }
        renderItem={({ item }) =>
          item.kind === 'header' ? (
            <Text style={styles.section}>{item.label}</Text>
          ) : (
            <Row n={item.n} onPress={() => open(item.n)} />
          )
        }
      />
    </Screen>
  );
}

function Row({ n, onPress }: { n: NotificationEvent; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!n.route}
      style={({ pressed }) => [
        styles.row,
        n.read_at === null && styles.rowUnread,
        pressed && n.route ? styles.rowPressed : null,
      ]}
      accessibilityRole={n.route ? 'button' : undefined}>
      <NotificationLeadingArt n={n} />
      <View style={styles.rowText}>
        <Text style={styles.title} numberOfLines={2}>
          {n.title}
        </Text>
        {n.body ? (
          <Text style={styles.body} numberOfLines={2}>
            {n.body}
          </Text>
        ) : null}
        <Text style={styles.time}>{formatRelativeTime(n.created_at)}</Text>
      </View>
      {/* Unread marker rather than a highlighted row: the whole list is marked read on open, so a
          background wash would flash and vanish. A dot is a quieter way to say "this arrived since
          you last looked" for the split second it is true. */}
      {n.read_at === null ? <View style={styles.unreadDot} /> : null}
    </Pressable>
  );
}

// ── Composed leading art (client-side, from type + payload) ───────────────────────────────────
//
// A rank-up draws its RankBadge, a cosmetic unlock its own ItemArt, a result a glyph — so the row's
// face carries meaning instead of the generic flame. Social events (nudges, fires, requests,
// messages) fall through to the actor avatar the server already resolved into image_url, and an
// unknown or art-less type still shows the flame. Nothing here depends on the server: the face is
// derived from the row's own `type` + `payload`, so it always matches the current cosmetics.

const RANK_NUMERAL_TO_DIVISION: Record<string, number> = { I: 1, II: 2, III: 3 };

/**
 * `payload.rank` is the server's label — `initcap(tier_key) || ' ' || numeral` (migration 0121), so
 * "Gold II" / "Primordial". The first word lowercased IS the tier enum key, and the numeral maps to
 * the STORED division (1→I, 2→II, 3→III, 0121's own direction) — exactly what RankBadge expects. A
 * label we can't resolve returns null and the row falls back to the flame.
 */
function parseRankLabel(label: string | undefined): { tier: RankTierName; division: number | null } | null {
  if (!label) return null;
  const parts = label.trim().split(/\s+/);
  const last = parts[parts.length - 1];
  let division: number | null = null;
  let tierWord = label.trim();
  if (RANK_NUMERAL_TO_DIVISION[last] != null) {
    division = RANK_NUMERAL_TO_DIVISION[last];
    tierWord = parts.slice(0, -1).join(' ');
  }
  const tier = tierWord.toLowerCase() as RankTierName;
  if (!(tier in RANK_TIER_METAL)) return null;
  return { tier, division };
}

/** A small trophy — gold for a win, muted outline for a loss. */
function ResultGlyph({ won = false }: { won?: boolean }) {
  const c = won ? Colors.gold : Colors.spaceDim;
  return (
    <Svg width={24} height={24} viewBox="0 0 40 40">
      <Path d="M13 8 h14 v6 a7 7 0 0 1 -14 0 Z" fill={won ? c : 'none'} stroke={c} strokeWidth={won ? 0 : 2} />
      <Path d="M27 9.5 h3.5 a3.5 3.5 0 0 1 -3.5 4.5 M13 9.5 h-3.5 a3.5 3.5 0 0 0 3.5 4.5" fill="none" stroke={c} strokeWidth={2} />
      <Path d="M18.2 20 h3.6 v5.4 h-3.6 Z" fill={c} />
      <Path d="M14 25.6 h12 v2.6 a1.6 1.6 0 0 1 -1.6 1.6 h-8.8 a1.6 1.6 0 0 1 -1.6 -1.6 Z" fill={c} />
    </Svg>
  );
}

/** The 44px masked slot, shared with the avatar/flame path, backing composed art on a dark disc. */
function ArtSlot({ shape, children }: { shape: NotificationImageShape; children: ReactNode }) {
  return <View style={[styles.art, styles.artCompose, SHAPE_STYLE[shape]]}>{children}</View>;
}

function NotificationLeadingArt({ n }: { n: NotificationEvent }) {
  switch (n.type) {
    case 'ranked_up': {
      const parsed = parseRankLabel(typeof n.payload?.rank === 'string' ? n.payload.rank : undefined);
      if (parsed) {
        return (
          <ArtSlot shape="hexagon">
            <RankBadge tier={parsed.tier} division={parsed.division ?? undefined} size={32} />
          </ArtSlot>
        );
      }
      break; // no usable label → flame fallback
    }
    case 'reward_ready': {
      const key = typeof n.payload?.relic === 'string' ? n.payload.relic : null;
      const item = key ? getItem(key) : undefined;
      if (item) {
        return (
          <ArtSlot shape="rounded">
            <ItemArt item={item} size={30} motion="off" />
          </ArtSlot>
        );
      }
      break; // unknown key → flame fallback
    }
    case 'campfire_settled':
      // A team match tells BOTH sides "Full time" (0173) and the payload doesn't say who won, so a
      // gold trophy would congratulate the losers. Placement / group settles pay everyone — gold.
      if (n.payload?.shape === 'team_match') {
        return (
          <ArtSlot shape="rounded">
            <ResultGlyph />
          </ArtSlot>
        );
      }
      return (
        <ArtSlot shape="rounded">
          <ResultGlyph won />
        </ArtSlot>
      );
    case 'challenge_won':
      return (
        <ArtSlot shape="rounded">
          <ResultGlyph won />
        </ArtSlot>
      );
    case 'challenge_lost':
    case 'challenge_forfeited':
      return (
        <ArtSlot shape="rounded">
          <ResultGlyph />
        </ArtSlot>
      );
  }
  // social + everything else: the actor avatar / flame the server resolved.
  return <LeadingArt url={n.image_url} shape={n.image_shape} />;
}

/**
 * The spec's leading art, masked per subject: circle for avatars, hexagon for ranks, rounded
 * square for campfires and boxes, flame when there is no subject image.
 *
 * Hexagon is approximated with a heavy border radius rather than an SVG clip — react-native-svg
 * cannot mask an <Image> without a mask element, and at 44px the difference between a hexagon and
 * a squircle is not visible. Worth revisiting if the art ever gets bigger.
 */
function LeadingArt({ url, shape }: { url: string | null; shape: NotificationImageShape }) {
  if (!url) {
    return (
      <View style={[styles.art, styles.artFallback]}>
        <FlameLogo size={22} />
      </View>
    );
  }
  return <Image source={{ uri: url }} style={[styles.art, SHAPE_STYLE[shape]]} contentFit="cover" />;
}

const SHAPE_STYLE: Record<NotificationImageShape, { borderRadius: number }> = {
  circle: { borderRadius: 999 },
  hexagon: { borderRadius: 14 },
  rounded: { borderRadius: 12 },
  square: { borderRadius: 4 },
  flame: { borderRadius: 999 },
};

const ART = 44;

const styles = StyleSheet.create({
  section: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12.5,
    color: Colors.spaceDim,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: Spacing.two,
    marginBottom: 2,
  },
  error: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    color: Colors.danger,
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: Spacing.two,
  },
  // The Messages inbox's list shape: standalone panels, 6 apart, no separators.
  list: {
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: Spacing.five,
    gap: 6,
  },
  emptyWrap: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  empty: {
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    padding: Spacing.twelve,
    borderRadius: 14,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  // Arrived since you last looked — a legend ring for the split second it is true (see the dot).
  rowUnread: {
    borderColor: '#3A2D5A',
  },
  rowPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.99 }],
  },
  art: {
    width: ART,
    height: ART,
    backgroundColor: Colors.spacePanel2,
  },
  artFallback: {
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Composed art (rank badge / item art / result glyph) on a dark disc, centred and clipped to the
  // per-type shape so it reads like the avatars beside it.
  artCompose: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: Colors.spaceBg,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13.5,
    color: Colors.ink,
  },
  body: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    color: Colors.spaceDim,
  },
  time: {
    fontFamily: Fonts.body,
    fontSize: 10.5,
    color: Colors.spaceFaint,
    marginTop: 1,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.navEmber,
  },
});
