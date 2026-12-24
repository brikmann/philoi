import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { FlarePerimeter } from '@/components/economy/flare-perimeter';
import { ProfileHero } from '@/components/economy/profile-hero';
import { resolveCosmetics } from '@/components/identity-v2/equipped';
import { PostGrid, PostTabs, type PostTab } from '@/components/identity-v2/profile-v2';
import { FlameBadge } from '@/components/identity-v2/renderers';
import { FriendListeningBlock, FriendProfileIntegrationBlocks } from '@/components/integrations/profile-integration-blocks';
import { IdentityAbout, WorkingToward } from '@/components/identity/identity-card';
import { useProfileIdentity } from '@/components/identity/use-profile-identity';
import { LiveStatusBadge } from '@/components/live-status-badge';
import { ProfileBio } from '@/components/profile/profile-bio';
import { ProfileStatsRow } from '@/components/profile/profile-flex';
import { ShowcaseWall, useShowcaseData } from '@/components/profile/showcase-wall';
import { useTrophyHall } from '@/hooks/use-trophy-hall';
import { ReportBlockSheet } from '@/components/report-block-sheet';
import { SocialGlyph } from '@/components/ui/glyphs-social';
import { Icon } from '@/components/ui/icon';
import { SpaceHeader, SpaceIconButton } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useMotionActive } from '@/hooks/use-motion-active';
import { usePresenceOf } from '@/hooks/use-presence';
import { usePublicLoadout } from '@/hooks/use-public-loadouts';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth/auth-context';
import { respondFriendRequest, sendFriendRequest } from '@/lib/api/friend-requests';
import { removeFriend } from '@/lib/api/friends';
import { fetchRelationshipWith } from '@/lib/api/leaderboard-social';
import { fetchFriendAlertMutes, setFriendAlertMuted } from '@/lib/api/presence';
import { fetchProfilePosts, postTileOfItem, type MyLogPost } from '@/lib/api/my-log';
import { fetchProfileById } from '@/lib/api/profile';
import { campfireUrl } from '@/lib/api/rooms';
import { blockUser } from '@/lib/api/agora';
import { getErrorMessage } from '@/lib/errors';
import type { Profile, ProfileRelationship } from '@/types/database';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// The §16 friend-state-machine button (punchlist 2's friend-button design note) — each state
// reads visually distinct rather than a single flat pill: Add friend (ember filled) -> Requested
// (outline/muted, disabled) animates a quick fill-to-outline crossfade on the actual none-to-
// requested tap so it clearly registers; Friends renders as its own quiet confirmed pill (no
// tap-driven transition into it — that happens via the OTHER person accepting elsewhere).
function FriendActionButton({ relationship, busy, onPress }: { relationship: ProfileRelationship; busy: boolean; onPress: () => void }) {
  const fill = useSharedValue(relationship === 'requested' ? 1 : 0);
  const prevRelationship = useRef(relationship);

  useEffect(() => {
    if (prevRelationship.current === 'none' && relationship === 'requested') {
      fill.value = withTiming(1, { duration: 280 });
    }
    prevRelationship.current = relationship;
  }, [relationship, fill]);

  const animatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(fill.value, [0, 1], [Colors.navEmber, Colors.spacePanel2]),
    borderColor: interpolateColor(fill.value, [0, 1], [Colors.navEmber, Colors.spaceLine]),
  }));

  if (relationship === 'friends') {
    return (
      <View style={[styles.actFriend, styles.actFriendConfirmed]}>
        <UiGlyph name="check" size={14} color={Colors.gold} />
        <Text style={[styles.actFriendText, styles.actFriendTextConfirmed]}>Friends</Text>
      </View>
    );
  }

  return (
    <AnimatedPressable style={[styles.actFriend, animatedStyle]} onPress={onPress} disabled={busy || relationship !== 'none'}>
      {relationship === 'none' ? (
        <SocialGlyph name="personAdd" size={15} color="#2A0F05" />
      ) : (
        <UiGlyph name="check" size={14} color={Colors.spaceDim} />
      )}
      <Text style={[styles.actFriendText, relationship === 'none' && styles.actFriendTextOn]}>
        {relationship === 'none' ? 'Add friend' : 'Requested'}
      </Text>
    </AnimatedPressable>
  );
}

// Viewing someone else's profile (PHILOI_UI_SPEC.md §18, mock 43) — reached by tapping any name
// on the leaderboard/search (§15) or a friend row. NO redundant top-bar title; the name lives in
// the hero with the Friend tag. Distinct route from (tabs)/profile.tsx's own-profile layout since
// mock 43's centered hero + action row + Friend state machine are a meaningfully different shape.
export default function FriendProfileScreen() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  return <FriendProfileView userId={userId} />;
}

/** The profile itself, keyed by id — /friend-profile?userId= and philoi.app/<handle> both render it. */
export function FriendProfileView({ userId }: { userId: string }) {
  const router = useRouter();
  const { profile: myProfile } = useAuth();

  // §4 — their hall feeds the stats row (hours locked in, streak).
  const theirHall = useTrophyHall(userId);
  // THEIR loadout, not yours — every cosmetic on this screen is driven by this one read.
  const loadout = usePublicLoadout(userId);
  // Live status (0245). Last-active is friends-only and the server already nulls it for anyone
  // else, so the header can always ask for it.
  const presence = usePresenceOf(userId === myProfile?.id ? null : userId);
  // Their identity layer (0272). The server has already applied their visibility dial — fields this
  // viewer may not see simply aren't in the row — so this screen renders whatever comes back, and
  // a failed read renders nothing.
  const { identity } = useProfileIdentity(userId === myProfile?.id ? null : userId);
  // Their longest session, under their own photo_visibility. Their PRs are owner-only rows, so the
  // wall's lift tile comes off identity's recent win instead.
  const showcase = useShowcaseData(userId === myProfile?.id ? null : userId, false);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [relationship, setRelationship] = useState<ProfileRelationship>('none');
  const [relationshipBusy, setRelationshipBusy] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Spec 23's per-friend arrival mute, surfaced in this ⋯ sheet too (mock H). null = not read yet.
  const [alertsMuted, setAlertsMuted] = useState<boolean | null>(null);
  // Their flare around the screen edge (mock G) only while this screen is the one on top.
  const motionActive = useMotionActive();
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    if (!userId || userId === myProfile?.id) return;
    fetchProfileById(userId).then(setProfile).catch(() => {});
    fetchRelationshipWith(userId).then(setRelationship).catch(() => {});
  }, [userId, myProfile?.id]);

  useEffect(() => {
    if (!userId || relationship !== 'friends') return;
    let current = true;
    fetchFriendAlertMutes()
      .then((muted) => {
        if (current) setAlertsMuted(muted.has(userId));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [userId, relationship]);

  useEffect(() => {
    if (profile) track('friend_profile_viewed', { user_id: profile.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once per profile load, not on every field change
  }, [Boolean(profile)]);

  if (!userId || userId === myProfile?.id) return null;
  if (!profile) return <View style={styles.safeArea} />;

  // 'requested' is deliberately NOT tappable here (punchlist 2's friend-button state note: it
  // reads as a disabled, already-sent confirmation) — cancelling a sent request happens from
  // wherever pending requests are managed, not by tapping this pill again.
  async function handleAddFriend() {
    if (!userId || relationshipBusy || relationship !== 'none') return;
    setRelationshipBusy(true);
    try {
      await sendFriendRequest(userId);
      setRelationship('requested');
    } catch (e) {
      Alert.alert('Something went wrong', getErrorMessage(e, 'Try again.'));
    } finally {
      setRelationshipBusy(false);
    }
  }

  async function handleRespondIncoming(accept: boolean) {
    if (!userId || relationshipBusy) return;
    setRelationshipBusy(true);
    try {
      await respondFriendRequest(userId, accept);
      setRelationship(accept ? 'friends' : 'none');
    } catch (e) {
      Alert.alert('Something went wrong', getErrorMessage(e, 'Try again.'));
    } finally {
      setRelationshipBusy(false);
    }
  }

  // WS3 · the 1:1 thread (MESSAGING_DM_SPEC.md). Rendered only for an accepted friend, because
  // friends-only is the server's rule too — dm_open_thread refuses a non-friend — and a button
  // whose only outcome is "You can only message friends." is worse than no button.
  function handleMessage() {
    router.push({ pathname: '/dm/[friendId]', params: { friendId: userId } });
  }

  // Sim QA (spec 24): Block fired on one tap from the kebab. It is not undoable from this
  // screen, so it asks first — two buttons, inside Android's three-button cap.
  function handleBlock() {
    if (!myProfile) return;
    Alert.alert(
      'Block this person?',
      "They won't be able to message you, and you won't see their posts or check-ins.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: () => void confirmBlock() },
      ],
    );
  }

  // spec 24 #13 (mock H): the confirm lives in ReportBlockSheet; this is what Remove runs. Quiet on
  // purpose — they aren't told. remove_friend ends live shares and (0341) clears arrival mutes.
  async function confirmRemoveFriend() {
    try {
      await removeFriend(userId);
    } catch (e) {
      Alert.alert('Could not remove', getErrorMessage(e, 'Try again.'));
      return;
    }
    setRelationship('none');
    setAlertsMuted(null);
  }

  async function toggleArrivalAlerts() {
    const next = !alertsMuted;
    setAlertsMuted(next);
    try {
      await setFriendAlertMuted(userId, next);
    } catch (e) {
      setAlertsMuted(!next);
      Alert.alert("Couldn't change that", getErrorMessage(e, 'Try again.'));
    }
  }

  const shareUrl = campfireUrl(profile.handle);
  function handleShare() {
    if (!shareUrl) return;
    void Share.share({ message: `${profile?.display_name ?? 'Someone'} on Philoi: https://${shareUrl}` }).catch(() => {});
  }

  const firstName = profile.display_name?.split(' ')[0] || 'them';
  const flare = loadout.flare?.flare;

  async function confirmBlock() {
    if (!myProfile) return;
    try {
      await blockUser(myProfile.id, userId);
    } catch (e) {
      Alert.alert('Could not block', getErrorMessage(e, 'Try again.'));
      return;
    }
    router.back();
    Alert.alert('User blocked', "You won't see their posts or messages anymore.");
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      {/* The kit header with an empty title — mock 43 keeps the name in the hero, not a top bar. */}
      <SpaceHeader
        title=""
        onBack={() => router.back()}
        right={
          <SpaceIconButton onPress={() => setMoreOpen(true)} label="More options">
            <UiGlyph name="more" size={18} color={Colors.ink} />
          </SpaceIconButton>
        }
      />

      <ScrollView contentContainerStyle={styles.container}>
        {/* THE flex surface: this is the screen a leaderboard or a search result opens, so it is
            where someone's whole loadout lands at once — mock 248's composite, the SAME component
            your own profile draws (ProfileHero): their Flare as the card's border, their Banner as
            the mat, their Card behind it, THEM (photo or initial, never a flame) ringed by their
            Halo, the burning name and their Title. One
            component is what keeps the two profiles from drifting again — this screen once drew no
            card at all, so a card was a flex only its owner could see. */}
        <ProfileHero
          userId={userId}
          name={profile.display_name}
          handle={profile.handle}
          avatarUrl={profile.avatar_url}
          loadout={loadout}
          avatarSize={66}
          // Spec 24 #12 (mock G): THEIR frame round the avatar and THEIR flame beside the name. Both
          // come off their public loadout only, so the viewer's own gear can never land here.
          showHalo
          nameBadge={loadout.flame ? <FlameBadge ramp={resolveCosmetics(loadout).flameColor} size={20} disc={false} /> : null}>
          {/* QA3 · no rank strip on a profile — tier, division and board position stay off every
              profile, competition switch or not. Standings is where a placement lives. */}
          {profile.university || relationship === 'friends' ? (
            <View style={styles.metaRow}>
              {relationship === 'friends' && (
                <View style={styles.friendTag}>
                  <Text style={styles.friendTagText}>Friend</Text>
                </View>
              )}
              {profile.university ? (
                <Text style={styles.uni} numberOfLines={1}>
                  {profile.university}
                </Text>
              ) : null}
            </View>
          ) : null}
          {/* Spec 24 #11 (mock G): their bio under the handle line. */}
          <ProfileBio bio={profile.bio} />
          <LiveStatusBadge presence={presence} variant="pill" lastActive />
        </ProfileHero>

        {/* Spec 24 #6b (mock C): "Listening now", under the bio. Friends only, and only while they
            share it — the server returns no song otherwise, so the block simply isn't there. */}
        {relationship === 'friends' && <FriendListeningBlock userId={userId} style={styles.listening} />}

        <View style={styles.acts}>
          {relationship === 'incoming' ? (
            <>
              <Pressable style={[styles.actFriend, styles.actDecline]} onPress={() => handleRespondIncoming(false)} disabled={relationshipBusy}>
                <Text style={styles.actDeclineText}>Decline</Text>
              </Pressable>
              <Pressable style={[styles.actFriend, styles.actAccept]} onPress={() => handleRespondIncoming(true)} disabled={relationshipBusy}>
                <UiGlyph name="check" size={15} color="#2A0F05" />
                <Text style={styles.actAcceptText}>Accept</Text>
              </Pressable>
            </>
          ) : (
            <FriendActionButton relationship={relationship} busy={relationshipBusy} onPress={handleAddFriend} />
          )}
          {/* WS3 · the entry point this row was missing entirely — you could add someone and race
              them, and not say a word to them. Friends only, matching dm_open_thread's own gate. */}
          {relationship === 'friends' && (
            <Pressable style={styles.actMessage} onPress={handleMessage} accessibilityLabel={`Message ${profile.display_name}`}>
              <SocialGlyph name="chat" size={16} color={Colors.ink} />
              <Text style={styles.actMessageText}>Message</Text>
            </Pressable>
          )}
          {/* No Challenge / Head to head here: a profile is personal, not comparative (rank is a
              belt, challenges are retired). The /challenge and /versus routes still exist. */}
        </View>
        {/* PLUS §3f (F1/F2) · their patterns beside yours. Friends only; the screen itself tells
            "private" (no paywall) from "locked" (Philoi+) via friend_shares_patterns. */}
        {UI_V2 && relationship === 'friends' && (
          <Pressable
            style={styles.actVersus}
            onPress={() => router.push({ pathname: '/friend-patterns', params: { userId, name: profile.display_name } })}
            accessibilityLabel={`${profile.display_name}'s patterns`}>
            <Icon name="chart" size={15} color={Colors.legend} />
            <Text style={styles.actVersusText}>Patterns</Text>
            <Text style={styles.actVersusSub}>Side by side</Text>
          </Pressable>
        )}

        {/* Mock 325's one scroll, the same blocks as your own profile: the aspiration, About,
            stats inline, then the Showcase wall (lifts + longest lock-in). No relics, medals or
            Trophy Hall door — retired-economy cosmetics stay off profiles. */}
        <WorkingToward identity={identity} />
        <IdentityAbout identity={identity} />
        {/* CORE-1 §E.24 (mock 33): This week · Going, under THEIR switches (Listening now sits
            under the bio above). Friends only — get_profile_week returns nothing to anyone else,
            and never their Strava (§B). */}
        {relationship === 'friends' && <FriendProfileIntegrationBlocks userId={userId} style={styles.integrations} />}
        <ProfileStatsRow hall={theirHall} prCount={null} />
        <ShowcaseWall userId={userId} isOwn={false} identity={identity} prs={[]} longest={showcase.longest} />

        {/* 26 §F · their posts, the same grid and viewer as your own profile. */}
        <TheirPosts userId={userId} />
      </ScrollView>

      {/* Spec 24 #12 (mock G): their flare glows round the screen edge, at rest (tier 1) — never
          a lock-in surge, which only the owner's own screen can know. Off while another screen is
          on top, the app is backgrounded, or Reduce Motion is on (the perimeter always breathes). */}
      {flare && motionActive && !reduceMotion ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none" collapsable={false}>
          <FlarePerimeter colour={flare.colour} effect={flare.effect} tier={1} />
        </View>
      ) : null}

      <ReportBlockSheet
        visible={moreOpen}
        onClose={() => setMoreOpen(false)}
        onReport={() => router.push({ pathname: '/report', params: { userId } })}
        onBlock={handleBlock}
        onShare={shareUrl ? handleShare : undefined}
        arrivalAlerts={
          relationship === 'friends' && alertsMuted !== null ? { muted: alertsMuted, onToggle: () => void toggleArrivalAlerts() } : undefined
        }
        removeFriend={
          relationship === 'friends'
            ? { firstName, avatarUrl: profile.avatar_url, onConfirm: () => void confirmRemoveFriend() }
            : undefined
        }
      />
    </SafeAreaView>
  );
}

// ───────────────────────────── their posts (26 §F) ─────────────────────────────
// Read through fetchProfilePosts: the server's per-post audience gate (can_see_agora_post, via
// get_profile_posts or the Log's own get_agora_feed('log') until that exists), so this grid can only
// show what this viewer's Log could already show them. Nothing reads agora_posts directly here.
const THEIR_LIMIT = 30;

function TheirPosts({ userId }: { userId: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ userId: string; posts: MyLogPost[] | null }>({ userId, posts: null });
  const [tab, setTab] = useState<PostTab>('posts');
  useEffect(() => {
    let alive = true;
    fetchProfilePosts(userId, { limit: THEIR_LIMIT })
      .then((items) => {
        if (alive) setState({ userId, posts: items.map(postTileOfItem) });
      })
      .catch(() => {
        if (alive) setState({ userId, posts: [] });
      });
    return () => {
      alive = false;
    };
  }, [userId]);
  const posts = state.userId === userId ? state.posts : null;
  // Nothing to show (none yet, or none this viewer may see): no empty grid, no tabs.
  if (!posts || posts.length === 0) return null;
  return (
    <View style={styles.posts}>
      <PostTabs value={tab} onChange={(t) => t !== 'archive' && setTab(t)} />
      <View style={styles.postsBleed}>
        <PostGrid
          posts={posts}
          lockinsOnly={tab === 'lockins'}
          onOpen={(id) => router.push({ pathname: '/posts/[userId]', params: { userId, start: id } } as never)}
        />
      </View>
      {tab === 'lockins' && !posts.some((p) => p.lockin) ? <Text style={styles.postsEmpty}>No lock-ins posted yet.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  posts: { marginTop: Spacing.three, gap: Spacing.twelve },
  // The grid runs edge to edge (mock §3): out of the container's side padding.
  postsBleed: { marginHorizontal: -Spacing.three },
  postsEmpty: { fontFamily: Fonts.body, fontSize: 13, color: Colors.spaceDim },
  safeArea: {
    flex: 1,
    // Was Colors.cream, an opaque flat fill that painted over the deep-purple radial. These
    // screens don't route through <Screen>, so the radial reaches them from the navigator's
    // scene background — an opaque colour here blocks it (Ember reskin sweep).
    backgroundColor: 'transparent',
  },
  container: {
    paddingHorizontal: Spacing.three,
    paddingTop: 0,
    paddingBottom: Spacing.six,
  },
  integrations: { marginVertical: Spacing.three },
  listening: { marginTop: Spacing.three },
  // Friend tag + university, one line under the title inside the card.
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  uni: {
    flexShrink: 1,
    fontFamily: Fonts.body,
    fontSize: 11.5,
    color: Colors.spaceDim,
  },
  // Gold = earned + identity: being their friend is a standing, not a status light.
  friendTag: {
    backgroundColor: 'rgba(255,209,102,0.12)',
    borderRadius: 6,
    paddingVertical: 2,
    paddingHorizontal: 7,
  },
  friendTagText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 9,
    color: Colors.gold,
  },
  acts: {
    flexDirection: 'row',
    gap: Spacing.two,
    width: '100%',
    marginTop: 14,
  },
  actFriend: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 14,
    paddingVertical: Spacing.two,
  },
  actFriendText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13,
    color: Colors.spaceDim,
  },
  // 'none' -> Add friend text on the ember fill; the fill itself is animated (see FriendActionButton).
  actFriendTextOn: {
    fontFamily: Fonts.bodyBold,
    color: '#2A0F05',
  },
  // 'friends' -> Friends ✓: the kit's gold tone — a quieter confirmed pill, distinct from both the
  // ember CTA and the plain panel 'requested' look.
  actFriendConfirmed: {
    backgroundColor: 'rgba(255,209,102,0.07)',
    borderColor: '#5A4A1E',
  },
  actFriendTextConfirmed: {
    color: Colors.gold,
  },
  // 'incoming' -> Accept (ember filled, the one action) + a secondary Decline (panel) side by side.
  actAccept: {
    backgroundColor: Colors.navEmber,
    borderColor: Colors.navEmber,
  },
  actAcceptText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 13,
    color: '#2A0F05',
  },
  actDecline: {
    backgroundColor: Colors.spacePanel2,
  },
  actDeclineText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13,
    color: Colors.spaceDim,
  },
  // WS3 · Message. A panel button rather than a second ember fill: the row's one primary is the
  // friend action, and two competing fills side by side read as a choice you have to make.
  actMessage: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 14,
    paddingVertical: Spacing.two,
  },
  actMessageText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13,
    color: Colors.ink,
  },
  // A row of its own under the actions (Patterns): a place you go, not a one-tap action. Legend
  // purple — secondary, so it never competes with the ember friend action above.
  actVersus: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    marginTop: Spacing.two,
    borderWidth: 1,
    borderColor: '#3A2D5A',
    backgroundColor: 'rgba(185,139,255,0.08)',
    borderRadius: 14,
    paddingVertical: 10,
  },
  actVersusText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 13,
    color: Colors.legend,
  },
  actVersusSub: {
    fontFamily: Fonts.body,
    fontSize: 11,
    color: Colors.spaceDim,
  },
});
