// CHALLENGES v2 (PHILOI_v2_DIRECTION §6 "Challenges", agents/12).
//
// Tabs Active / Discover / Done. Three card types, mapped off the rows the production tab already
// reads — no new RPCs:
//
//   Solo goal — a personal `Challenge` (useMyChallenges), minus campfire-minted counters
//               (challenge_source_id), exactly the cut the v1 tab makes.
//   Duel      — a `SocialChallenge` where isDuel() (shape 'duel', legacy mode 'h2h').
//   Campfire  — every other `SocialChallenge` (collective / placement / team match).
//
// Discover is "what your campfires are running that you're not in": get_circle_active_challenges
// per campfire you belong to (the same read the campfire's pinned strip uses), filtered to
// !i_am_in. There is no cross-campus public-challenge read yet, so Discover is scoped to your fires.
//
// Copy rule (§10): rewards read as earned XP. No prices, no boxes, never "buy".

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useId, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Fonts } from '@/constants/theme';
import { useMyChallenges } from '@/hooks/use-my-challenges';
import { useMyGroups } from '@/hooks/use-my-groups';
import { useSocialChallenges } from '@/hooks/use-social-challenges';
import { fetchCircleActiveChallenges, joinCampfireChallenge } from '@/lib/api/social-challenges';
import { useAuth } from '@/lib/auth/auth-context';
import {
  challengeTitle,
  formatCountProgress,
  formatMetricValue,
  isDuel,
  isPlacement,
  isTeamMatch,
} from '@/lib/challenge-metric';
import { getErrorMessage } from '@/lib/errors';
import type { Challenge, CircleActiveChallenge, SocialChallenge } from '@/types/database';

import { useEquippedCosmetics } from './equipped';
import { SectionLabel } from './profile-v2';
import { IdentityAvatar, V2Card } from './renderers';
import { V2, V2_EMBER_GRADIENT, V2_RADIUS } from './tokens';

type Tab = 'active' | 'discover' | 'done';
type DiscoverRow = CircleActiveChallenge & { circle_name: string; circle_emoji: string };

const DAY_MS = 86_400_000;

// ───────────────────────────── small helpers ─────────────────────────────

/** "3 days left" / "Ends today" / null when the thing has no deadline. */
function daysLeftLabel(endIso: string | null | undefined): string | null {
  if (!endIso) return null;
  const ms = new Date(endIso).getTime() - Date.now();
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return 'Ending';
  const days = Math.ceil(ms / DAY_MS);
  if (days <= 1) return 'Ends today';
  return `${days} days left`;
}

/** A personal goal's deadline, from its period: a day goal resets at midnight, a week goal 7 days
 * after period_start, a one-time goal has none. */
function goalDeadline(c: Challenge): string | null {
  if (c.period === 'once') return null;
  if (c.period === 'day') {
    const end = new Date();
    end.setHours(24, 0, 0, 0);
    return end.toISOString();
  }
  const start = new Date(c.period_start).getTime();
  if (Number.isNaN(start)) return null;
  return new Date(start + 7 * DAY_MS).toISOString();
}

function goalTitle(c: Challenge): string {
  return c.label?.trim() || `${c.target} ${c.unit}`;
}

/** A social row's score, in its own metric. A counted race keeps its unit. */
function scoreText(c: SocialChallenge, value: number | null): string {
  if (value == null) return '—';
  if (c.race_metric === 'count') return Math.round(value).toLocaleString('en-US');
  return formatMetricValue(c.race_metric, value);
}

function isLive(c: SocialChallenge): boolean {
  return c.status === 'draft' || c.status === 'pending' || c.status === 'active';
}

// ───────────────────────────── shared bits ─────────────────────────────

function ProgressBar({ ratio }: { ratio: number }) {
  const pct = Math.max(0, Math.min(1, ratio));
  const grad = `v2chbar-${useId()}`;
  return (
    <View style={styles.barTrack}>
      {pct > 0 ? (
        <View style={[styles.barFill, { width: `${pct * 100}%` }]}>
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={grad} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={V2_EMBER_GRADIENT[0]} />
                <Stop offset="0.6" stopColor={V2_EMBER_GRADIENT[1]} />
                <Stop offset="1" stopColor={V2_EMBER_GRADIENT[2]} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${grad})`} />
          </Svg>
        </View>
      ) : null}
    </View>
  );
}

function KindTag({ icon, label }: { icon: keyof typeof Ionicons.glyphMap; label: string }) {
  return (
    <View style={styles.kindTag}>
      <Ionicons name={icon} size={11} color={V2.ember2} />
      <Text style={styles.kindText}>{label.toUpperCase()}</Text>
    </View>
  );
}

/** A plain initial disc for someone whose cosmetics this screen has no read for. */
function InitialDisc({ name, size, url, ring = V2.line }: { name: string; size: number; url?: string | null; ring?: string }) {
  return (
    <View style={[styles.disc, { width: size, height: size, borderRadius: size / 2, borderColor: ring }]}>
      {url ? (
        <Image source={{ uri: url }} style={{ width: size - 4, height: size - 4, borderRadius: size / 2 }} />
      ) : (
        <Text style={[styles.discInitial, { fontSize: size * 0.4 }]}>{(name.trim().charAt(0) || '?').toUpperCase()}</Text>
      )}
    </View>
  );
}

function XpEarned({ xp, done }: { xp: number; done?: boolean }) {
  if (!xp) return null;
  return (
    <Text style={styles.xp}>
      {done ? `+${xp} XP earned` : `${xp} XP to earn`}
    </Text>
  );
}

// ───────────────────────────── the three cards ─────────────────────────────

function SoloGoalCard({ goal, onPress }: { goal: Challenge; onPress: () => void }) {
  const done = !!goal.completed_at;
  const left = done ? null : daysLeftLabel(goalDeadline(goal));
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Solo goal, ${goalTitle(goal)}`}>
      <V2Card style={styles.cardGap}>
        <View style={styles.rowBetween}>
          <KindTag icon="flag" label="Solo goal" />
          {done ? <Text style={styles.doneChip}>Done</Text> : null}
        </View>
        <Text style={styles.title} numberOfLines={2}>
          {goalTitle(goal)}
        </Text>
        <ProgressBar ratio={goal.target > 0 ? goal.progress / goal.target : 0} />
        <View style={styles.rowBetween}>
          <Text style={styles.meta}>
            {Math.round(goal.progress)}/{goal.target} {goal.unit}
          </Text>
          {left ? <Text style={styles.meta}>{left}</Text> : null}
        </View>
      </V2Card>
    </Pressable>
  );
}

function DuelCard({
  c,
  myName,
  myAvatar,
  onPress,
}: {
  c: SocialChallenge;
  myName: string;
  myAvatar: string | null;
  onPress: () => void;
}) {
  const cosmetics = useEquippedCosmetics();
  const opponent = c.opponent_name ?? 'Opponent';
  const mine = c.my_score ?? 0;
  const theirs = c.opponent_score ?? 0;
  const finished = c.status === 'completed' || c.status === 'expired';
  const awaiting = c.status === 'draft' || c.status === 'pending';

  let verdict: string;
  if (awaiting) verdict = c.my_state === 'invited' ? 'You’re invited — tap to answer' : `Waiting on ${opponent}`;
  else if (finished) verdict = c.winner_id == null ? 'Draw' : c.winner_id === c.opponent_id ? `${opponent} took it` : 'You won';
  else if (mine === theirs) verdict = 'Dead even';
  else verdict = mine > theirs ? 'You’re ahead' : `${opponent} is ahead`;

  const left = finished || awaiting ? null : daysLeftLabel(c.ends_at);
  const iWon = finished && c.winner_id != null && c.winner_id !== c.opponent_id;

  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Duel with ${opponent}, ${verdict}`}>
      <V2Card style={styles.cardGap}>
        <View style={styles.rowBetween}>
          <KindTag icon="flash" label="Duel" />
          {left ? <Text style={styles.meta}>{left}</Text> : null}
        </View>
        <Text style={styles.title} numberOfLines={2}>
          {challengeTitle(c)}
        </Text>
        <View style={styles.versus}>
          <View style={styles.side}>
            <IdentityAvatar name={myName} url={myAvatar} size={46} cosmetics={cosmetics} />
            <Text style={styles.sideName} numberOfLines={1}>
              You
            </Text>
            <Text style={[styles.score, mine >= theirs && !awaiting && styles.scoreLead]}>{scoreText(c, c.my_score)}</Text>
          </View>
          <Text style={styles.vs}>VS</Text>
          <View style={styles.side}>
            <InitialDisc name={opponent} size={46} />
            <Text style={styles.sideName} numberOfLines={1}>
              {opponent}
            </Text>
            <Text style={[styles.score, theirs > mine && !awaiting && styles.scoreLead]}>
              {scoreText(c, c.opponent_score)}
            </Text>
          </View>
        </View>
        <View style={styles.rowBetween}>
          <Text style={styles.verdict}>{verdict}</Text>
          <XpEarned xp={c.payout_xp} done={iWon} />
        </View>
      </V2Card>
    </Pressable>
  );
}

function CampfireCard({
  c,
  myName,
  myAvatar,
  onPress,
}: {
  c: SocialChallenge;
  myName: string;
  myAvatar: string | null;
  onPress: () => void;
}) {
  const finished = c.status === 'completed' || c.status === 'expired';
  const members = c.member_count ?? c.accepted_count ?? 0;
  const doneCount = c.completed_count ?? 0;
  const ranked = isPlacement(c) || isTeamMatch(c);

  // Group progress. A collective goal is "N of M finished"; a counted race has a real bar; a ranked
  // board or team match has no shared target, so the bar is omitted and the line is the score.
  let ratio: number | null = null;
  let line: string;
  if (c.race_metric === 'count' && c.target_count) {
    ratio = (c.my_score ?? 0) / c.target_count;
    line = formatCountProgress(c, c.my_score ?? 0);
  } else if (ranked) {
    line = c.my_score != null ? `Your score · ${scoreText(c, c.my_score)}` : 'Ranked board';
  } else {
    ratio = members > 0 ? doneCount / members : 0;
    line = `${doneCount} of ${members} finished`;
  }

  // STUB — crew faces. get_my_social_challenges carries roster COUNTS, not the roster itself, and
  // no client read returns participants' avatars. Until one does, the stack is you (real photo)
  // plus anonymous discs for the rest of the accepted crew, capped at three, then "+N".
  const crew = Math.max(0, (c.accepted_count || members) - 1);
  const shown = Math.min(crew, 3);
  const extra = crew - shown;
  const left = finished ? null : daysLeftLabel(c.ends_at);

  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Campfire challenge, ${challengeTitle(c)}`}>
      <V2Card style={styles.cardGap}>
        <View style={styles.rowBetween}>
          <KindTag icon="flame" label={c.circle_name ? `${c.circle_emoji ?? ''} ${c.circle_name}`.trim() : 'Campfire'} />
          {left ? <Text style={styles.meta}>{left}</Text> : finished ? <Text style={styles.doneChip}>Done</Text> : null}
        </View>
        <Text style={styles.title} numberOfLines={2}>
          {challengeTitle(c)}
        </Text>
        {ratio != null ? <ProgressBar ratio={ratio} /> : null}
        <View style={styles.rowBetween}>
          <View style={styles.crew}>
            <InitialDisc name={myName} url={myAvatar} size={26} ring={V2.ember} />
            {Array.from({ length: shown }, (_, i) => (
              <View key={i} style={styles.crewOverlap}>
                <InitialDisc name="·" size={26} />
              </View>
            ))}
            {extra > 0 ? <Text style={styles.crewMore}>+{extra}</Text> : null}
          </View>
          <Text style={styles.meta}>{line}</Text>
        </View>
        <XpEarned xp={c.payout_xp} done={finished && c.status === 'completed'} />
      </V2Card>
    </Pressable>
  );
}

function DiscoverCard({
  c,
  busy,
  onJoin,
  onPress,
}: {
  c: DiscoverRow;
  busy: boolean;
  onJoin: () => void;
  onPress: () => void;
}) {
  const left = daysLeftLabel(c.ends_at);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${challengeTitle(c)} in ${c.circle_name}`}>
      <V2Card style={styles.cardGap}>
        <View style={styles.rowBetween}>
          <KindTag icon={isDuel(c) ? 'flash' : 'flame'} label={`${c.circle_emoji} ${c.circle_name}`.trim()} />
          {left ? <Text style={styles.meta}>{left}</Text> : null}
        </View>
        <Text style={styles.title} numberOfLines={2}>
          {challengeTitle(c)}
        </Text>
        <Text style={styles.meta}>
          Hosted by {c.host_name} · {c.participant_count} in
        </Text>
        <View style={styles.rowBetween}>
          <XpEarned xp={c.payout_xp} />
          <Pressable
            onPress={onJoin}
            disabled={busy}
            style={styles.joinBtn}
            accessibilityRole="button"
            accessibilityLabel={`Join ${challengeTitle(c)}`}>
            {busy ? <ActivityIndicator size="small" color={V2.onEmber} /> : <Text style={styles.joinLabel}>Join</Text>}
          </Pressable>
        </View>
      </V2Card>
    </Pressable>
  );
}

// ───────────────────────────── the screen ─────────────────────────────

export function ChallengesV2Screen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { challenges, loading, error, refetch } = useMyChallenges();
  const { challenges: social, loading: socialLoading, refetch: refetchSocial } = useSocialChallenges();
  const { groups } = useMyGroups();
  const [tab, setTab] = useState<Tab>('active');

  const [discover, setDiscover] = useState<DiscoverRow[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [discoverToken, setDiscoverToken] = useState(0);

  const myName = profile?.display_name ?? 'You';
  const myAvatar = profile?.avatar_url ?? null;

  const groupKey = groups.map((g) => g.id).join(',');
  useEffect(() => {
    if (tab !== 'discover' || groups.length === 0) return;
    let live = true;
    const run = async () => {
      setDiscoverLoading(true);
      setDiscoverError(null);
      try {
        const per = await Promise.all(
          groups.map((g) =>
            fetchCircleActiveChallenges(g.id)
              .then((rows) => rows.map((r) => ({ ...r, circle_name: g.name, circle_emoji: g.emoji })))
              .catch(() => [] as DiscoverRow[])
          )
        );
        if (!live) return;
        setDiscover(
          per
            .flat()
            .filter((r) => !r.i_am_in)
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
        );
      } catch (e) {
        if (live) setDiscoverError(getErrorMessage(e, 'Could not load challenges to join.'));
      } finally {
        if (live) setDiscoverLoading(false);
      }
    };
    void run();
    return () => {
      live = false;
    };
    // groupKey stands in for `groups` so a refetch returning the same fires does not refire this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, groupKey, discoverToken]);

  const { active, done } = useMemo(() => {
    const personal = challenges.filter((c) => !c.challenge_source_id);
    return {
      active: {
        goals: personal.filter((c) => !c.completed_at),
        social: social.filter(isLive),
      },
      done: {
        goals: personal.filter((c) => c.completed_at),
        social: social.filter((c) => c.status === 'completed' || c.status === 'expired'),
      },
    };
  }, [challenges, social]);

  const openGoal = (id: string) =>
    router.push({ pathname: '/challenge-info/[challengeId]', params: { challengeId: id, kind: 'goal' } });
  const openSocial = (id: string) => router.push({ pathname: '/challenge-info/[challengeId]', params: { challengeId: id } });
  const create = () => router.push('/challenge/create');

  async function join(row: DiscoverRow) {
    setJoiningId(row.id);
    setDiscoverError(null);
    try {
      await joinCampfireChallenge(row.id);
      setDiscover((prev) => prev.filter((r) => r.id !== row.id));
      refetchSocial();
    } catch (e) {
      setDiscoverError(getErrorMessage(e, "That didn't go through."));
    } finally {
      setJoiningId(null);
    }
  }

  function renderSocial(c: SocialChallenge) {
    return isDuel(c) ? (
      <DuelCard key={c.id} c={c} myName={myName} myAvatar={myAvatar} onPress={() => openSocial(c.id)} />
    ) : (
      <CampfireCard key={c.id} c={c} myName={myName} myAvatar={myAvatar} onPress={() => openSocial(c.id)} />
    );
  }

  const refreshing = loading || socialLoading || (tab === 'discover' && discoverLoading);
  const onRefresh = () => {
    refetch();
    refetchSocial();
    if (tab === 'discover') setDiscoverToken((t) => t + 1);
  };

  const activeCount = active.goals.length + active.social.length;
  const doneCount = done.goals.length + done.social.length;
  const duels = active.social.filter((c) => isDuel(c));
  const fires = active.social.filter((c) => !isDuel(c));

  return (
    <SafeAreaView edges={['top']} style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={V2.ink} />
        </Pressable>
        <Text style={styles.heading}>Challenges</Text>
        <Pressable onPress={create} style={styles.createBtn} accessibilityRole="button" accessibilityLabel="Start a challenge">
          <Ionicons name="add" size={18} color={V2.onEmber} />
          <Text style={styles.createLabel}>New</Text>
        </Pressable>
      </View>

      <View style={styles.tabs} accessibilityRole="tablist">
        {(
          [
            ['active', 'Active', activeCount],
            ['discover', 'Discover', 0],
            ['done', 'Done', doneCount],
          ] as const
        ).map(([key, label, count]) => {
          const on = tab === key;
          return (
            <Pressable
              key={key}
              onPress={() => setTab(key)}
              style={[styles.tab, on && styles.tabOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}>
              <Text style={[styles.tabText, on && styles.tabTextOn]}>{label}</Text>
              {count > 0 ? <Text style={[styles.tabCount, on && styles.tabTextOn]}>{count}</Text> : null}
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={V2.ember} />}>
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {tab === 'active' ? (
          activeCount === 0 && !loading && !socialLoading ? (
            <Empty
              title="Nothing on the go"
              body="Set a solo goal, call out a friend, or rally your campfire. Finish it and the XP is yours."
              cta="Start a challenge"
              onPress={create}
            />
          ) : (
            <>
              {duels.length > 0 ? <SectionLabel>Duels</SectionLabel> : null}
              {duels.map(renderSocial)}
              {fires.length > 0 ? <SectionLabel>Campfire</SectionLabel> : null}
              {fires.map(renderSocial)}
              {active.goals.length > 0 ? <SectionLabel>Solo goals</SectionLabel> : null}
              {active.goals.map((g) => (
                <SoloGoalCard key={g.id} goal={g} onPress={() => openGoal(g.id)} />
              ))}
            </>
          )
        ) : null}

        {tab === 'discover' ? (
          <>
            <SectionLabel>From your campfires</SectionLabel>
            {discoverError ? <Text style={styles.error}>{discoverError}</Text> : null}
            {groups.length === 0 ? (
              <Empty
                title="No campfires yet"
                body="Join a campfire to see the challenges it's running."
                cta="Find a campfire"
                onPress={() => router.push('/campfires')}
              />
            ) : discover.length === 0 && !discoverLoading ? (
              <Empty
                title="You're in everything"
                body="No open challenges in your campfires right now. Start one and see who's in."
                cta="Start a challenge"
                onPress={create}
              />
            ) : (
              discover.map((r) => (
                <DiscoverCard
                  key={r.id}
                  c={r}
                  busy={joiningId === r.id}
                  onJoin={() => join(r)}
                  onPress={() => router.push({ pathname: '/group/[groupId]', params: { groupId: r.circle_id } })}
                />
              ))
            )}
          </>
        ) : null}

        {tab === 'done' ? (
          doneCount === 0 ? (
            <Empty title="Nothing finished yet" body="Challenges you finish land here, with the XP they earned." />
          ) : (
            <>
              {done.social.map(renderSocial)}
              {done.goals.map((g) => (
                <SoloGoalCard key={g.id} goal={g} onPress={() => openGoal(g.id)} />
              ))}
            </>
          )
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Empty({ title, body, cta, onPress }: { title: string; body: string; cta?: string; onPress?: () => void }) {
  return (
    <View style={styles.empty}>
      <Ionicons name="trophy-outline" size={34} color={V2.faint} />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {cta && onPress ? (
        <Pressable onPress={onPress} style={styles.emptyCta} accessibilityRole="button">
          <Text style={styles.createLabel}>{cta}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
  },
  heading: { flex: 1, color: V2.ink, fontFamily: Fonts.black, fontSize: 24 },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: V2.ember,
    borderRadius: V2_RADIUS.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  createLabel: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 13 },
  tabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    padding: 4,
    gap: 4,
    borderRadius: 14,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 10,
  },
  tabOn: { backgroundColor: 'rgba(255,122,47,0.14)' },
  tabText: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 13 },
  tabTextOn: { color: V2.ember2 },
  tabCount: { color: V2.faint, fontFamily: Fonts.bodyBold, fontSize: 11 },
  scroll: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 120, gap: 12 },
  error: { color: V2.afterglow, fontFamily: Fonts.body, fontSize: 13 },
  cardGap: { gap: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  kindTag: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 },
  kindText: { color: V2.ember2, fontFamily: Fonts.bodyBold, fontSize: 10.5, letterSpacing: 0.8 },
  doneChip: {
    color: V2.gold,
    fontFamily: Fonts.bodyBold,
    fontSize: 11,
    borderWidth: 1,
    borderColor: V2.gold,
    borderRadius: V2_RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  title: { color: V2.ink, fontFamily: Fonts.black, fontSize: 17 },
  meta: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5 },
  xp: { color: V2.gold, fontFamily: Fonts.bodyBold, fontSize: 12 },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: V2.line, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4, overflow: 'hidden' },
  versus: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  side: { flex: 1, alignItems: 'center', gap: 4 },
  sideName: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12, maxWidth: 110 },
  score: { color: V2.ink, fontFamily: Fonts.black, fontSize: 20 },
  scoreLead: { color: V2.ember2 },
  vs: { color: V2.faint, fontFamily: Fonts.black, fontSize: 14, letterSpacing: 1 },
  verdict: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 13, flexShrink: 1 },
  disc: {
    backgroundColor: '#241A3A',
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  discInitial: { color: V2.ink, fontFamily: Fonts.black },
  crew: { flexDirection: 'row', alignItems: 'center' },
  crewOverlap: { marginLeft: -9 },
  crewMore: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 11, marginLeft: 6 },
  joinBtn: {
    backgroundColor: V2.ember,
    borderRadius: V2_RADIUS.pill,
    paddingHorizontal: 18,
    paddingVertical: 7,
    minWidth: 70,
    alignItems: 'center',
  },
  joinLabel: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 13 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40, paddingHorizontal: 20 },
  emptyTitle: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18, textAlign: 'center' },
  emptyBody: { color: V2.dim, fontFamily: Fonts.body, fontSize: 13.5, textAlign: 'center', lineHeight: 19 },
  emptyCta: {
    marginTop: 6,
    backgroundColor: V2.ember,
    borderRadius: V2_RADIUS.pill,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
});
