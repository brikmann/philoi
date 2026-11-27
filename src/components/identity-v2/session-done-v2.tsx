// SESSION DONE v2 (agents/11 · PHILOI_v2_DIRECTION §6 "Session Done").
//
// A calm close, not a payout: the brand flame SETTLED in the equipped flame colour, the session time
// as the hero, three quiet stats, an EARNED season progress bar toward the next cosmetic, your people,
// and one primary answer — "Add to your Log". No spear-plant, no confetti, no reward reveal, no
// prestige popup, no box. The v1 screen (lockin-done-screen.tsx) keeps all of that for flag-off.
//
// Data is the same the v1 screen reads — nothing new on the backend:
//   • duration / XP / streak / goal  — props from lock-in/index.tsx
//   • this week                      — fetchMyWeek (0288)
//   • your people                    — fetchPeopleWeek (0288)
//   • season progress                — fetchLockInPassCredit (0227) → pass_xp on the Pass curve
//   • cheers                         — optional `cheers` prop (see CheersRow)
// Posting reuses v1's consent exactly: postSessionToAgora with the audience the user picked, once
// per screen, awaited, and the caption saved on BOTH exits.

import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { TextInput } from '@/components/ui/text-input';
import { Fonts } from '@/constants/theme';
import { useMyGroups } from '@/hooks/use-my-groups';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { postSessionToAgora } from '@/lib/api/agora';
import { fetchMyFeedChannels } from '@/lib/api/feed-channels';
import { fetchLockInPassCredit, type LockInPassCredit } from '@/lib/api/forge-pass';
import { fetchMyWeek, fetchPeopleWeek, weekHeadline, type MyWeek, type PeopleWeek } from '@/lib/api/home';
import { cheerPresetMeta, type ReceivedCheer } from '@/lib/api/lockin-cheers';
import { setCheckInCaption } from '@/lib/api/lock-ins';
import { useAuth } from '@/lib/auth/auth-context';
import { getItem } from '@/lib/economy/catalog';
import {
  cumulativeXpThroughLevel,
  levelFromXp,
  PASS_LEVELS,
  PRESTIGE_LEVEL_XP,
  SEASON_XP_TOTAL,
} from '@/lib/economy/forge-pass';
import { getErrorMessage } from '@/lib/errors';
import { formatDurationClock, formatSessionDuration } from '@/lib/format';
import { GOAL_TYPE_META } from '@/lib/goal-types';
import { fireConfirm } from '@/lib/reward-feedback';
import type { FeedChannel } from '@/types/social';

import type { LockInDoneScreenProps } from '@/components/lockin-done-screen';
import { useEquippedCosmetics } from './equipped';
import { SectionLabel } from './profile-v2';
import { FlameBadge, IdentityAvatar, V2Card } from './renderers';
import { V2, V2_EMBER_GRADIENT, V2_RADIUS } from './tokens';

type Audience =
  | { kind: 'friends' }
  | { kind: 'everyone' }
  | { kind: 'campfire'; id: string }
  | { kind: 'forest'; id: string };

export type SessionDoneV2Props = LockInDoneScreenProps & {
  /** Cheers received during the session. get_my_lockin_cheers only answers while the session is
   *  ACTIVE, so after Stop the done screen cannot read them itself — the caller (which runs
   *  useLockInCheers during the session) has to hand them over. Not wired yet: lock-in/index.tsx is
   *  another session's file. Until it is, the row falls back to who of your people locked in today. */
  cheers?: ReceivedCheer[];
};

// ───────────────────────────── season progress (earned only) ─────────────────────────────

type SeasonTarget = {
  xp: number;
  goalXp: number;
  /** "On Fire" — the next cosmetic the FREE lane mints by climbing. Never a premium-lane item, box,
   *  or embers: this bar is what you earn by showing up, not a pitch. */
  label: string;
  level: number | null;
};

function seasonTargetFor(passXp: number): SeasonTarget {
  const { level } = levelFromXp(passXp);
  const next = PASS_LEVELS.find(
    (l) => l.level > level && l.free.some((r) => r.kind === 'item' || r.kind === 'badge')
  );
  if (next) {
    const reward = next.free.find((r) => r.kind === 'item' || r.kind === 'badge');
    const label =
      reward?.kind === 'item' ? (getItem(reward.itemId)?.name ?? 'a new cosmetic') : reward?.kind === 'badge' ? reward.label : 'a new cosmetic';
    return { xp: passXp, goalXp: cumulativeXpThroughLevel(next.level), label, level: next.level };
  }
  // Past the last earned cosmetic: the bar keeps moving toward the next prestige block.
  const into = Math.max(0, passXp - SEASON_XP_TOTAL);
  const goal = (Math.floor(into / PRESTIGE_LEVEL_XP) + 1) * PRESTIGE_LEVEL_XP;
  return { xp: passXp, goalXp: SEASON_XP_TOTAL + goal, label: 'the next prestige', level: null };
}

function SeasonProgress({ credit }: { credit: LockInPassCredit }) {
  const t = seasonTargetFor(credit.pass_xp);
  const pct = Math.max(0, Math.min(1, t.goalXp > 0 ? t.xp / t.goalXp : 0));
  const tail = t.level != null ? `next: ${t.label} earned at Season level ${t.level}` : `next: ${t.label}`;
  return (
    <V2Card style={styles.seasonCard}>
      <View style={styles.seasonHead}>
        <Text style={styles.seasonTitle}>Season progress</Text>
        {credit.xp + credit.bonus_xp > 0 ? (
          <Text style={styles.seasonGain}>+{(credit.xp + credit.bonus_xp).toLocaleString()}</Text>
        ) : null}
      </View>
      <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}>
        <LinearGradient
          colors={V2_EMBER_GRADIENT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={[styles.fill, { width: `${Math.max(2, pct * 100)}%` }]}
        />
      </View>
      <Text style={styles.seasonSub}>
        {t.xp.toLocaleString()} / {t.goalXp.toLocaleString()} XP · {tail}
      </Text>
    </V2Card>
  );
}

// ───────────────────────────── screen ─────────────────────────────

export function SessionDoneV2({
  goalType,
  goalDetail,
  durationSeconds,
  checkInId,
  xpEarned,
  streakAfter,
  photos,
  workoutRecap = null,
  onDone,
  onShare,
  sharing = false,
  cheers,
}: SessionDoneV2Props) {
  const cosmetics = useEquippedCosmetics();
  const reduceMotion = useReduceMotion();
  const { profile } = useAuth();
  const firstName = profile?.display_name?.split(' ')[0] ?? '';
  const { groups } = useMyGroups();

  const [forests, setForests] = useState<FeedChannel[]>([]);
  const [myWeek, setMyWeek] = useState<MyWeek | null>(null);
  const [peopleWeek, setPeopleWeek] = useState<PeopleWeek | null>(null);
  const [passCredit, setPassCredit] = useState<LockInPassCredit | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchMyFeedChannels()
      .then((cs) => {
        if (!cancelled) setForests(cs.filter((c) => c.kind === 'forest'));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Read AFTER the check-in is written, so this session is in every number. A failed read hides its
  // block; it never draws a zero.
  useEffect(() => {
    let cancelled = false;
    fetchMyWeek()
      .then((w) => {
        if (!cancelled) setMyWeek(w);
      })
      .catch(() => {});
    fetchPeopleWeek()
      .then((w) => {
        if (!cancelled) setPeopleWeek(w);
      })
      .catch(() => {});
    // Null = nothing credited (under 5 min, season not live) — no bar at all, not a "+0".
    fetchLockInPassCredit(checkInId)
      .then((c) => {
        if (!cancelled) setPassCredit(c);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [checkInId]);

  const [audience, setAudience] = useState<Audience>({ kind: 'friends' });
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [note, setNote] = useState('');
  const [captionOpen, setCaptionOpen] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const agoraFired = useRef(false);

  const goalLabel = `${GOAL_TYPE_META[goalType].label}${goalDetail ? ` · ${goalDetail}` : ''}`;
  const exercises = workoutRecap?.exercises ?? [];
  const prCount = exercises.filter((e) => e.is_pr).length;
  const totalSets = exercises.reduce((n, e) => n + e.sets, 0);

  const audienceKey = audience.kind === 'campfire' || audience.kind === 'forest' ? `${audience.kind}:${audience.id}` : audience.kind;
  const audienceLabel =
    audience.kind === 'friends'
      ? 'Friends'
      : audience.kind === 'everyone'
        ? 'Everyone'
        : audience.kind === 'forest'
          ? (forests.find((f) => f.id === audience.id)?.name ?? 'Forest')
          : (groups.find((g) => g.id === audience.id)?.name ?? 'Campfire');

  async function saveNote() {
    const trimmed = note.trim();
    if (!trimmed) return;
    await setCheckInCaption(checkInId, trimmed);
  }

  // Same post as v1's "Share to your people": awaited, once per screen, never widened past the
  // audience picked.
  async function addToLog() {
    if (posting) return;
    setPosting(true);
    setError(null);
    try {
      await saveNote();
      if (!agoraFired.current && profile) {
        await postSessionToAgora({
          checkInId,
          userId: profile.id,
          caption: note.trim() || null,
          photoUris: photos.map((p) => p.uri),
          visibility: audience.kind === 'everyone' ? 'public' : 'friends',
          target:
            audience.kind === 'campfire' || audience.kind === 'forest'
              ? { kind: audience.kind, id: audience.id }
              : { kind: 'everyone' },
        });
        agoraFired.current = true;
      }
      fireConfirm();
      // The Log lives at '/'.
      router.navigate('/');
    } catch (e) {
      setError(getErrorMessage(e, 'Could not add it — try again.'));
    } finally {
      setPosting(false);
    }
  }

  async function done() {
    if (posting) return;
    setPosting(true);
    setError(null);
    try {
      await saveNote();
      onDone();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not save your caption — try again.'));
    } finally {
      setPosting(false);
    }
  }

  const headline = myWeek ? weekHeadline(myWeek) : null;
  const enter = reduceMotion ? undefined : FadeIn.duration(600);

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* The flame, settled: equipped ramp, a still glow behind it, one soft fade in. */}
        <Animated.View entering={enter} style={styles.flameWrap}>
          <View style={[styles.flameGlow, { backgroundColor: cosmetics.flameColor.outer }]} />
          <FlameBadge ramp={cosmetics.flameColor} size={84} disc={false} />
        </Animated.View>
        <Text style={styles.greet}>Locked in{firstName ? `, ${firstName}` : ''}.</Text>

        <Text style={styles.hero} accessibilityLabel={formatSessionDuration(durationSeconds)}>
          {formatDurationClock(durationSeconds)}
        </Text>
        <Text style={styles.goal} numberOfLines={1}>
          {goalLabel.toUpperCase()}
        </Text>

        <View style={styles.stats}>
          <Stat value={`+${Math.round(xpEarned).toLocaleString()}`} label="XP" accent />
          <Stat value={`${streakAfter}`} label="Day streak" />
          <Stat
            value={myWeek ? formatSessionDuration(myWeek.thisWeekSeconds) : '—'}
            label={headline?.ahead ? 'This week · ahead' : 'This week'}
          />
        </View>

        {exercises.length > 0 ? (
          <Text style={styles.gymLine}>
            {exercises.length} exercise{exercises.length === 1 ? '' : 's'} · {totalSets} set{totalSets === 1 ? '' : 's'}
            {prCount > 0 ? ` · ${prCount} PR${prCount === 1 ? '' : 's'}` : ''}
          </Text>
        ) : null}

        {passCredit ? <SeasonProgress credit={passCredit} /> : null}

        <CheersRow cheers={cheers} peopleWeek={peopleWeek} cosmetics={cosmetics} />

        {/* The post: caption + audience, the same one question v1 asks. */}
        <SectionLabel>Your Log</SectionLabel>
        <V2Card style={styles.postCard}>
          <View style={styles.postRow}>
            <View style={styles.thumb}>
              {photos[0] ? (
                <Image source={{ uri: photos[0].uri }} style={styles.thumbImg} />
              ) : (
                <FlameBadge ramp={cosmetics.flameColor} size={22} disc={false} />
              )}
            </View>
            <Pressable style={styles.postText} onPress={() => setCaptionOpen(true)} disabled={posting} accessibilityRole="button">
              <Text style={styles.postTitle} numberOfLines={1}>
                {GOAL_TYPE_META[goalType].label} · {formatSessionDuration(durationSeconds)}
              </Text>
              <Text style={styles.postSub} numberOfLines={1}>
                {note.trim() ? 'Caption added' : 'Add a caption'}
                {photos.length > 0 ? ` · ${Math.min(photos.length, 4)} photo${photos.length === 1 ? '' : 's'}` : ''}
              </Text>
            </Pressable>
            <Pressable
              style={styles.audPill}
              onPress={() => setAudienceOpen((o) => !o)}
              disabled={posting}
              accessibilityRole="button"
              accessibilityState={{ expanded: audienceOpen }}
              accessibilityLabel={`Audience: ${audienceLabel}. Change`}>
              <Text style={styles.audText} numberOfLines={1}>
                {audienceLabel} {audienceOpen ? '▴' : '▾'}
              </Text>
            </Pressable>
          </View>
          {captionOpen || note ? (
            <TextInput
              style={styles.note}
              placeholder="Add a caption…"
              value={note}
              onChangeText={setNote}
              maxLength={140}
              editable={!posting}
              autoFocus={captionOpen && !note}
            />
          ) : null}
          {audienceOpen ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
              <Chip label="Friends" on={audienceKey === 'friends'} onPress={() => setAudience({ kind: 'friends' })} />
              <Chip label="Everyone" on={audienceKey === 'everyone'} onPress={() => setAudience({ kind: 'everyone' })} />
              {groups.map((g) => (
                <Chip key={`c:${g.id}`} label={`${g.emoji} ${g.name}`} on={audienceKey === `campfire:${g.id}`} onPress={() => setAudience({ kind: 'campfire', id: g.id })} />
              ))}
              {forests.map((f) => (
                <Chip key={`f:${f.id}`} label={`${f.emoji} ${f.name}`} on={audienceKey === `forest:${f.id}`} onPress={() => setAudience({ kind: 'forest', id: f.id })} />
              ))}
            </ScrollView>
          ) : null}
        </V2Card>
      </ScrollView>

      <View style={styles.bottom}>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable onPress={() => void addToLog()} disabled={posting} accessibilityRole="button" accessibilityLabel="Add to your Log">
          <LinearGradient colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.cta, posting && styles.dim]}>
            {posting ? <ActivityIndicator color={V2.onEmber} /> : <Text style={styles.ctaText}>Add to your Log</Text>}
          </LinearGradient>
        </Pressable>
        <Pressable onPress={() => void done()} disabled={posting} style={styles.secondary} accessibilityRole="button">
          <Text style={styles.secondaryText}>Done</Text>
        </Pressable>
        {onShare ? (
          <Pressable onPress={onShare} disabled={sharing || posting} style={styles.storyLink} accessibilityRole="button">
            <Text style={styles.storyText}>{sharing ? 'Preparing…' : 'Share to your story'}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function Stat({ value, label, accent = false }: { value: string; label: string; accent?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, accent && { color: V2.ember2 }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Friend cheers when the caller has them; otherwise who of your people locked in today (0288). */
function CheersRow({
  cheers,
  peopleWeek,
  cosmetics,
}: {
  cheers: ReceivedCheer[] | undefined;
  peopleWeek: PeopleWeek | null;
  cosmetics: ReturnType<typeof useEquippedCosmetics>;
}) {
  if (cheers && cheers.length > 0) {
    const uniq = cheers.filter((c, i) => cheers.findIndex((x) => x.fromUserId === c.fromUserId) === i);
    return (
      <>
        <SectionLabel>Cheers</SectionLabel>
        <V2Card style={styles.peopleCard}>
          <View style={styles.faces}>
            {uniq.slice(0, 5).map((c) => (
              <IdentityAvatar key={c.fromUserId} name={c.name} url={c.avatarUrl} size={30} cosmetics={cosmetics} badge={false} style={styles.face} />
            ))}
          </View>
          <Text style={styles.peopleText} numberOfLines={2}>
            {uniq.length === 1 ? uniq[0].name : `${uniq[0].name} and ${uniq.length - 1} more`} cheered you on ·{' '}
            {uniq.slice(0, 3).map((c) => cheerPresetMeta(c.preset).emoji).join(' ')}
          </Text>
        </V2Card>
      </>
    );
  }
  if (!peopleWeek || peopleWeek.people === 0) return null;
  return (
    <>
      <SectionLabel>Your people</SectionLabel>
      <V2Card style={styles.peopleCard}>
        <View style={styles.faces}>
          {peopleWeek.faces.slice(0, 5).map((f) => (
            <IdentityAvatar key={f.userId} name={f.name} url={f.avatarUrl} size={30} cosmetics={cosmetics} badge={false} style={styles.face} />
          ))}
        </View>
        <Text style={styles.peopleText} numberOfLines={2}>
          {peopleWeek.activeToday > 0
            ? `${peopleWeek.activeToday} of your people locked in today`
            : `${formatSessionDuration(peopleWeek.thisWeekSeconds)} together this week`}
        </Text>
      </V2Card>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  scroll: { paddingHorizontal: 16, paddingTop: 28, paddingBottom: 24, gap: 12, alignItems: 'stretch' },
  flameWrap: { alignSelf: 'center', width: 120, height: 120, alignItems: 'center', justifyContent: 'center' },
  flameGlow: { position: 'absolute', width: 110, height: 110, borderRadius: 55, opacity: 0.14 },
  greet: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 15, textAlign: 'center' },
  hero: {
    color: V2.ink,
    fontFamily: Fonts.black,
    fontSize: 56,
    letterSpacing: -1,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  goal: { color: V2.faint, fontFamily: Fonts.black, fontSize: 11, letterSpacing: 1.2, textAlign: 'center', marginTop: -6 },
  stats: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: V2_RADIUS.card,
    backgroundColor: V2.card,
    paddingVertical: 12,
    marginTop: 6,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 6 },
  statValue: { color: V2.ink, fontFamily: Fonts.black, fontSize: 20, fontVariant: ['tabular-nums'] },
  statLabel: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 11 },
  gymLine: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5, textAlign: 'center', fontVariant: ['tabular-nums'] },
  seasonCard: { gap: 8 },
  seasonHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  seasonTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  seasonGain: { color: V2.ember2, fontFamily: Fonts.bodyBold, fontSize: 12.5, fontVariant: ['tabular-nums'] },
  track: { height: 8, borderRadius: 4, backgroundColor: V2.line, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  seasonSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12, fontVariant: ['tabular-nums'] },
  peopleCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  faces: { flexDirection: 'row' },
  face: { marginRight: -8 },
  peopleText: { flex: 1, color: V2.ink, fontFamily: Fonts.bodySemiBold, fontSize: 13, marginLeft: 8 },
  postCard: { gap: 10 },
  postRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: V2_RADIUS.tile,
    backgroundColor: V2.cardSolid,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbImg: { width: 40, height: 40 },
  postText: { flex: 1 },
  postTitle: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  postSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12 },
  audPill: {
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: V2_RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 130,
  },
  audText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12 },
  note: {
    color: V2.ink,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: V2_RADIUS.tile,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: Fonts.body,
    fontSize: 14,
  },
  chips: { gap: 8 },
  chip: { borderWidth: 1, borderColor: V2.line, borderRadius: V2_RADIUS.pill, paddingHorizontal: 12, paddingVertical: 7 },
  chipOn: { borderColor: V2.ember, backgroundColor: 'rgba(255,122,47,0.12)' },
  chipText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5 },
  chipTextOn: { color: V2.ink },
  bottom: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 18, gap: 6, backgroundColor: V2.bg },
  error: { color: V2.afterglow, fontFamily: Fonts.bodySemiBold, fontSize: 13, textAlign: 'center' },
  cta: { height: 52, borderRadius: V2_RADIUS.pill, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.7 },
  ctaText: { color: V2.onEmber, fontFamily: Fonts.black, fontSize: 16 },
  secondary: { height: 44, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  storyLink: { alignItems: 'center', paddingVertical: 4 },
  storyText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5 },
});
