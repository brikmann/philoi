import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IdentityLine } from '@/components/house/identity-line';
import { OwnProfileIntegrationBlocks } from '@/components/integrations/profile-integration-blocks';
import { useNavDrawer } from '@/components/nav/app-drawer';
import { ProfileBio } from '@/components/profile/profile-bio';
import { ProfileClubs } from '@/components/profile/profile-clubs';
import { Icon } from '@/components/ui/icon';
import { ShellIconButton, ShellTopBar } from '@/components/v2/shell/shell-top-bar';
import { Fonts } from '@/constants/theme';
import { useMyRanks } from '@/hooks/use-my-ranks';
import { useNameAccents } from '@/hooks/use-name-accents';
import { useTrophyHall } from '@/hooks/use-trophy-hall';
import { fetchMyProgram } from '@/lib/api/house';
import { formatClipLength, getAgoraVideoUrls } from '@/lib/api/agora-video';
import { fetchMyLogPosts, type MyLogPost } from '@/lib/api/my-log';
import { useAuth } from '@/lib/auth/auth-context';
import { useFloatingFooterClearance } from '@/lib/floating-footer';
import type { MyProgramRow } from '@/types/house';

import { useEquippedCosmetics } from './equipped';
import { CardThemeBackdrop, IdentityAvatar } from './renderers';
import { V2, V2_RADIUS } from './tokens';

// PROFILE / YOU v2 (agents/13_profile.md, PHILOI_v2_DIRECTION §6) — identity, not leaderboard.
//
//   hero card    — the equipped card theme behind, the avatar wearing its flare aura (spinning for
//                  Aurora/Sparkle) + the equipped flame badge, name, @handle, program · school
//                  (patron titles are retired from display — IdentityLine no longer draws them)
//   chips        — streak · program · lifetime XP (no rank belt: ranks are retired)
//   bio · stats  — hours locked in, longest streak, posts (relics retired from profiles)
//   Posts        — 26 §F: tabs (Posts · Lock-ins · Archive) over an Instagram grid, 3-up 4:5 tiles
//                  edge to edge, every tile a door into the posts viewer at that post
//   clubs        — the existing ProfileClubs block
//
// Own profile only. A visitor's profile (?userId=) keeps the production screen until v2 has a
// visitor read for posts (agora_posts is own-rows RLS). Behind UI_V2.

const AVATAR = 84;
/** The profile shows the newest 30 (ten rows); the Archive keeps the rest. */
const GRID_LIMIT = 30;
/** The scroll's side padding, which the grid bleeds back out of (edge to edge, mock §3). */
const SIDE = 16;

export function ProfileV2Screen() {
  const router = useRouter();
  const { profile } = useAuth();
  const cosmetics = useEquippedCosmetics();
  const { ranks } = useMyRanks();
  const hall = useTrophyHall(profile?.id);
  const [program, setProgram] = useState<MyProgramRow | null>(null);
  const [posts, setPosts] = useState<MyLogPost[] | null>(null);
  const [postTab, setPostTab] = useState<PostTab>('posts');
  const userId = profile?.id;
  // Your Philoi+ name accent (0316), via the same Plus-checked read everyone else gets.
  const myAccent = useNameAccents([userId])[userId ?? ''];
  // The v4 shell: no global ☰ — the old drawer is this screen's "Settings and more" menu.
  const { open: openMenu } = useNavDrawer();
  // Full-bleed under the floating bottom bar: the scroll pads itself clear of it.
  const footerClearance = useFloatingFooterClearance();

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let live = true;
      fetchMyProgram()
        .then((p) => live && setProgram(p))
        .catch(() => {});
      fetchMyLogPosts(userId, { limit: GRID_LIMIT })
        .then((p) => live && setPosts(p))
        .catch(() => live && setPosts([]));
      return () => {
        live = false;
      };
    }, [userId])
  );

  if (!profile) return null;

  const universal = ranks.find((r) => r.scope === 'universal');
  const xp = universal?.score ?? 0;
  // No rank belt: ranks / divisions / tiers are retired (launch FIX-H). XP is the one lifetime stat.
  const programLabel = program ? program.program_abbrev || program.name : null;
  // Under an hour reads in minutes: a first week showed "0h Locked in" beside "7m this week"
  // (2026-12-16 sim run), which reads as the session not counting.
  const lockedInLabel = hall
    ? hall.stats.total_seconds < 3600
      ? `${Math.floor(hall.stats.total_seconds / 60)}m`
      : `${Math.floor(hall.stats.total_seconds / 3600).toLocaleString()}h`
    : null;

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <ShellTopBar
          title={profile.handle ? `@${profile.handle}` : 'Profile'}
          right={<ShellIconButton glyph="menu" label="Settings and more" onPress={openMenu} />}
        />
        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(120, footerClearance + 24) }]}>
          {/* ① identity hero, on the equipped card theme */}
          <View style={styles.hero}>
            <CardThemeBackdrop theme={cosmetics.cardTheme} radius={V2_RADIUS.card} />
            <View style={styles.heroTop}>
              <IdentityAvatar name={profile.display_name} url={profile.avatar_url} size={AVATAR} cosmetics={cosmetics} />
              <View style={styles.heroText}>
                <Text style={[styles.name, myAccent ? { color: myAccent } : null]} numberOfLines={1}>
                  {profile.display_name}
                </Text>
                {profile.handle ? <Text style={styles.handle}>@{profile.handle}</Text> : null}
                <IdentityLine userId={profile.id} university={profile.university} style={styles.patron} numberOfLines={2} />
                {/* Spec 24 #11 (mock G): the bio sits under the handle, the same place visitors see it. */}
                <ProfileBio bio={profile.bio} style={styles.bio} />
              </View>
            </View>

            {/* ② identity chips — streak, program, XP (a lifetime stat, never spent) */}
            <View style={styles.chips}>
              <Chip icon="flame" tone={V2.ember} label={`${profile.current_streak}-day streak`} />
              {programLabel ? <Chip icon="school" tone={V2.legend} label={programLabel} /> : null}
              <Chip icon="sparkles" tone={V2.gold} label={`${xp.toLocaleString()} XP`} />
            </View>

            <View style={styles.heroActions}>
              <Pressable style={styles.ghostBtn} onPress={() => router.push('/edit-profile')} accessibilityRole="button">
                <Text style={styles.ghostText}>Edit profile</Text>
              </Pressable>
              <Pressable style={styles.ghostBtn} onPress={() => router.push('/loadout')} accessibilityRole="button">
                <Ionicons name="color-wand-outline" size={13} color={V2.ink} />
                <Text style={styles.ghostText}>Customize</Text>
              </Pressable>
            </View>
          </View>

          {/* ④ stats row */}
          <View style={styles.stats}>
            <Stat value={lockedInLabel ?? '–'} label="Locked in" />
            <Stat value={String(profile.longest_streak ?? 0)} label="Best streak" />
            <Stat value={posts ? String(posts.length >= GRID_LIMIT ? `${GRID_LIMIT}+` : posts.length) : '–'} label="Posts" />
          </View>

          {/* ④¼ Integrations, as they show up (CORE-1 §E.24, mock 33): Listening to · This week · Going */}
          <OwnProfileIntegrationBlocks userId={profile.id} showSteps={profile.show_steps === true} />

          {/* ④½ Your patterns (PHILOI_PLUS_SPEC §3) — this screen is own-profile only, so is the row. */}
          <Pressable
            style={({ pressed }) => [styles.patternsRow, pressed && styles.patternsPressed]}
            onPress={() => router.push('/patterns' as never)}
            accessibilityRole="button"
            accessibilityLabel="Your patterns">
            <Icon name="chart" size={18} color={V2.ember2} />
            <View style={styles.flex}>
              <Text style={styles.patternsTitle}>Your patterns</Text>
              <Text style={styles.patternsSub}>Your term at a glance, your balance, your best hours</Text>
            </View>
            <Icon name="forward" size={16} color={V2.dim} />
          </Pressable>

          {/* ④¾ The Board (v4 shell): it left the bottom bar; it opens from here and from Lock in. */}
          <Pressable
            style={({ pressed }) => [styles.patternsRow, pressed && styles.patternsPressed]}
            onPress={() => router.push({ pathname: '/board', params: { from: 'profile' } })}
            accessibilityRole="button"
            accessibilityLabel="Board">
            <Icon name="chart" size={18} color={V2.legend} />
            <View style={styles.flex}>
              <Text style={styles.patternsTitle}>Board</Text>
              <Text style={styles.patternsSub}>Friends and campus</Text>
            </View>
            <Icon name="forward" size={16} color={V2.dim} />
          </Pressable>

          {/* ⑤ Posts (26 §F, mock §3 phone 1): tabs, then the grid. The Archive is a tab now, not
              the first tile. */}
          <PostTabs
            value={postTab}
            onChange={(t) => (t === 'archive' ? router.push('/archive' as never) : setPostTab(t))}
            archive
          />
          <View style={styles.bleed}>
            <PostGrid
              posts={posts}
              lockinsOnly={postTab === 'lockins'}
              onOpen={(id) => router.push({ pathname: '/posts/[userId]', params: { userId: profile.id, start: id } } as never)}
            />
          </View>
          {posts && posts.length === 0 ? (
            <Text style={styles.empty}>Nothing on your Log yet. Post a moment with the + and it lands here.</Text>
          ) : posts && postTab === 'lockins' && !posts.some((p) => p.lockin) ? (
            <Text style={styles.empty}>Lock-ins you post land here, timelapses too.</Text>
          ) : null}

          {/* ⑥ clubs */}
          <ProfileClubs />
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

// ───────────────────────────── the posts grid (26 §F) ─────────────────────────────
// Shared with friend-profile.tsx: one grid for your profile and theirs.

export type PostTab = 'posts' | 'lockins' | 'archive';

/** ▦ Posts · Lock-ins · Archive (Archive only on your own profile; it opens /archive). */
export function PostTabs({ value, onChange, archive = false }: { value: PostTab; onChange: (t: PostTab) => void; archive?: boolean }) {
  const tabs: { key: PostTab; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
    { key: 'posts', label: 'Posts', icon: 'grid-outline' },
    { key: 'lockins', label: 'Lock-ins', icon: 'lock-closed-outline' },
    ...(archive ? [{ key: 'archive' as const, label: 'Archive', icon: 'albums-outline' as const }] : []),
  ];
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {tabs.map((t) => {
        const on = t.key === value;
        return (
          <Pressable
            key={t.key}
            onPress={() => onChange(t.key)}
            style={[styles.tab, on && styles.tabOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t.label}>
            <Ionicons name={t.icon} size={14} color={on ? V2.ink : V2.dim} />
            <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * 3 columns, 2 px gaps, 4:5 tiles, edge to edge — the caller removes its own side padding. Every
 * tile is a Pressable into the posts viewer. Clips show their poster frame (signed through
 * agora-video's batched cache) with a play badge and length; a lock-in timelapse adds its XP chip;
 * a carousel gets the stacked-squares mark; a text post is a quiet quote tile.
 */
export function PostGrid({
  posts,
  lockinsOnly = false,
  onOpen,
}: {
  posts: MyLogPost[] | null;
  lockinsOnly?: boolean;
  onOpen: (postId: string) => void;
}) {
  const { width } = useWindowDimensions();
  const tileW = Math.floor((width - GAP * 2) / 3);
  const shown = (posts ?? []).filter((p) => !lockinsOnly || p.lockin);
  if (shown.length === 0) return null;
  return (
    <View style={styles.grid}>
      {shown.map((p) => (
        <PostGridTile key={p.id} post={p} width={tileW} onPress={() => onOpen(p.id)} />
      ))}
    </View>
  );
}

const GAP = 2;

function PostGridTile({ post, width, onPress }: { post: MyLogPost; width: number; onPress: () => void }) {
  const isClip = post.kind === 'video' || post.kind === 'timelapse';
  const [poster, setPoster] = useState<string | null>(null);
  useEffect(() => {
    if (!isClip) return;
    let alive = true;
    getAgoraVideoUrls(post.id).then((u) => {
      if (alive) setPoster(u?.posterUrl ?? null);
    });
    return () => {
      alive = false;
    };
  }, [isClip, post.id]);

  const image = isClip ? poster : post.photoUrl;
  const quote = post.body?.trim() || post.lockinLine || '';
  const label =
    post.kind === 'timelapse'
      ? 'Timelapse'
      : post.kind === 'video'
        ? 'Video'
        : post.kind === 'carousel'
          ? 'Photos'
          : post.kind === 'photo'
            ? 'Photo'
            : 'Post';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.tile, { width, height: Math.round((width * 5) / 4) }, pressed && styles.tilePressed]}
      accessibilityRole="button"
      accessibilityLabel={`${label}${quote ? `: ${quote}` : ''}. Open`}>
      {image ? (
        <Image source={{ uri: image }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} />
      ) : post.kind === 'text' ? (
        <Text style={styles.tileQuote} numberOfLines={6}>
          {quote}
        </Text>
      ) : null}
      {isClip && post.durationS != null ? (
        <View style={styles.tileBadge}>
          <Ionicons name="play" size={9} color="#fff" />
          <Text style={styles.tileBadgeText}>{formatClipLength(post.durationS)}</Text>
        </View>
      ) : post.kind === 'carousel' ? (
        <View style={styles.tileBadge}>
          <Ionicons name="copy-outline" size={11} color="#fff" />
        </View>
      ) : null}
      {post.kind === 'timelapse' && post.xp ? (
        <View style={styles.tileXp}>
          <Text style={styles.tileXpText}>+{post.xp} XP</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Chip({ icon, tone, label }: { icon: React.ComponentProps<typeof Ionicons>['name']; tone: string; label: string }) {
  return (
    <View style={[styles.chip, { borderColor: tone + '55' }]}>
      <Ionicons name={icon} size={12} color={tone} />
      <Text style={styles.chipText} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionText}>{children.toUpperCase()}</Text>
      <View style={styles.hairline} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: 16, paddingBottom: 120, gap: 14 },
  hero: { borderRadius: V2_RADIUS.card, borderWidth: 1, borderColor: V2.line, padding: 18, overflow: 'hidden', gap: 14 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  heroText: { flex: 1, gap: 2 },
  name: { color: V2.ink, fontFamily: Fonts.black, fontSize: 22 },
  handle: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 13 },
  patron: { color: V2.ink, opacity: 0.85, fontSize: 12.5, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: V2_RADIUS.pill,
    borderWidth: 1,
    backgroundColor: 'rgba(11,7,24,0.55)',
  },
  chipText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 12, fontVariant: ['tabular-nums'] },
  heroActions: { flexDirection: 'row', gap: 8 },
  ghostBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: V2_RADIUS.tile,
    backgroundColor: 'rgba(11,7,24,0.5)',
    borderWidth: 1,
    borderColor: V2.line,
  },
  ghostText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 13 },
  bio: { color: V2.ink, marginTop: 4 },
  stats: {
    flexDirection: 'row',
    backgroundColor: V2.card,
    borderColor: V2.line,
    borderWidth: 1,
    borderRadius: V2_RADIUS.card,
    paddingVertical: 12,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18, fontVariant: ['tabular-nums'] },
  statLabel: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 11 },
  section: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  sectionText: { color: V2.dim, fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1 },
  hairline: { flex: 1, height: 1, backgroundColor: V2.line },
  bleed: { marginHorizontal: -SIDE },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  tile: {
    overflow: 'hidden',
    backgroundColor: V2.cardSolid,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tilePressed: { opacity: 0.82 },
  tileQuote: { color: V2.dim, fontFamily: Fonts.body, fontSize: 11, lineHeight: 15, textAlign: 'center', padding: 8 },
  tileBadge: {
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
  tileBadgeText: { color: '#fff', fontFamily: Fonts.bodyExtraBold, fontSize: 10, fontVariant: ['tabular-nums'] },
  tileXp: {
    position: 'absolute',
    left: 5,
    bottom: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(255,122,61,0.9)',
  },
  tileXpText: { color: '#fff', fontFamily: Fonts.bodyExtraBold, fontSize: 9.5 },
  tabs: { flexDirection: 'row', gap: 18, borderBottomWidth: 1, borderBottomColor: V2.line, marginTop: 4 },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingBottom: 8, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: V2.ember },
  tabText: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 12.5 },
  tabTextOn: { color: V2.ink },
  patternsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: V2_RADIUS.card,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  patternsPressed: { opacity: 0.85 },
  patternsTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  patternsSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12, marginTop: 1 },
  empty: { color: V2.dim, fontFamily: Fonts.body, fontSize: 13 },
});
