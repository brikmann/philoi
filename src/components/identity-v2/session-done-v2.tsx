// SESSION DONE v2 (agents/11 · PHILOI_v2_DIRECTION §6 "Session Done").
//
// A calm close, not a payout: the brand flame SETTLED in the equipped flame colour, the session time
// as the hero, three quiet stats (XP is lifetime — never spent, no season bar), your people,
// and one primary answer — "Add to your Log". No spear-plant, no confetti, no reward reveal, no
// prestige popup, no box. The v1 screen (lockin-done-screen.tsx) keeps all of that for flag-off.
//
// Data is the same the v1 screen reads — nothing new on the backend:
//   • duration / XP / streak / goal  — props from lock-in/session.tsx
//   • this week                      — fetchMyWeek (0288)
//   • your people                    — fetchPeopleWeek (0288)
//   • cheers                         — optional `cheers` prop (see CheersRow)
// Posting reuses v1's consent exactly: postSessionToAgora with the audience the user picked, once
// per screen, awaited, and the caption saved on every exit.
//
// Noah, 2026-12-16: posting to the Log is the DEFAULT. "Post to your Log" is a switch, on unless you
// turn it off; the one button finishes (posting first when it's on), and "Share to your story" posts
// to the Log first too, so a story never goes out without the session being in your feed.

import { router } from 'expo-router';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/ui/icon';
import { TextInput } from '@/components/ui/text-input';
import { Fonts } from '@/constants/theme';
import { useMyGroups } from '@/hooks/use-my-groups';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { postSessionToAgora } from '@/lib/api/agora';
import { fetchMyFeedChannels } from '@/lib/api/feed-channels';
import { fetchMyWeek, fetchPeopleWeek, weekHeadline, type MyWeek, type PeopleWeek } from '@/lib/api/home';
import { cheerPresetMeta, type ReceivedCheer } from '@/lib/api/lockin-cheers';
import { fetchLockInMusic, type LockInMusic } from '@/lib/api/integrations';
import { setCheckInCaption } from '@/lib/api/lock-ins';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { formatDurationClock, formatSessionDuration } from '@/lib/format';
import { sessionLabel } from '@/lib/goal-types';
import { isSpotifySupported } from '@/lib/spotify';
import { fireConfirm } from '@/lib/reward-feedback';
import type { FeedChannel } from '@/types/social';

import { LockInMusicChip } from '@/components/integrations/spotify-attribution';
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

// `cheers` (on LockInDoneScreenProps): received during the session. get_my_lockin_cheers only
// answers while the session is ACTIVE, so after Stop this screen cannot read them itself —
// lock-in/session.tsx snapshots useLockInCheers' list at Stop and hands it over. With none, the row
// falls back to who of your people locked in today.
export type SessionDoneV2Props = LockInDoneScreenProps;

// ───────────────────────────── screen ─────────────────────────────

export function SessionDoneV2({
  goalType,
  category,
  goalDetail,
  durationSeconds,
  placeName = null,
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
    return () => {
      cancelled = true;
    };
  }, [checkInId]);

  // The song this lock-in started to (CORE-1 §E.20, mock 28). Spotify builds only; owner-only read.
  const [music, setMusic] = useState<LockInMusic | null>(null);
  useEffect(() => {
    if (!isSpotifySupported()) return;
    let cancelled = false;
    fetchLockInMusic(checkInId).then((m) => {
      if (!cancelled) setMusic(m);
    });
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
  const [toLog, setToLog] = useState(true);
  const [postedToLog, setPostedToLog] = useState(false);
  const agoraFired = useRef(false);

  const goalLabel = `${sessionLabel(goalType, category)}${goalDetail ? ` · ${goalDetail}` : ''}`;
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
  async function postOnce() {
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
      setPostedToLog(true);
    }
  }

  /** The one finish button: posts first while "Post to your Log" is on, then leaves. */
  async function finish() {
    if (posting) return;
    setPosting(true);
    setError(null);
    try {
      if (toLog && !agoraFired.current) {
        await postOnce();
        fireConfirm();
      } else {
        await saveNote();
      }
      // B2.2: leave through onDone (the lock-in screen's exitToHome, which DISMISSES the
      // fullScreenModal back to the tabs beneath). A router.navigate('/') from inside the modal
      // mounted a second Home inside the presentation: a white sheet over a frozen stack, every tap
      // dead until a relaunch. That was the QA "freeze after turning Afterglow off".
      onDone();
    } catch (e) {
      setError(getErrorMessage(e, toLog ? 'Could not add it — try again.' : 'Could not save your caption — try again.'));
    } finally {
      setPosting(false);
    }
  }

  /** Story: into the Log first (unless they switched it off), then the share sheet. A failed post
   *  says so but doesn't block the story. */
  async function shareToStory() {
    if (posting || sharing || !onShare) return;
    if (toLog && !agoraFired.current) {
      setPosting(true);
      setError(null);
      try {
        await postOnce();
        fireConfirm();
      } catch (e) {
        setError(getErrorMessage(e, 'Could not add it to your Log. Your story still works.'));
      } finally {
        setPosting(false);
      }
    }
    onShare();
  }

  const headline = myWeek ? weekHeadline(myWeek) : null;
  const finishLabel = toLog && !postedToLog ? 'Add to your Log' : 'Done';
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
        {placeName ? (
          <View style={styles.where} accessibilityLabel={`At ${placeName}`}>
            <Icon name="pin" size={12} color={V2.ember2} />
            <Text style={styles.whereText} numberOfLines={1}>
              at {placeName}
            </Text>
          </View>
        ) : null}

        {music ? <LockInMusicChip title={music.title} url={music.url} /> : null}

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
                {sessionLabel(goalType, category)} · {formatSessionDuration(durationSeconds)}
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
          <View style={styles.toLogRow} collapsable={false}>
            <Text style={styles.toLogText}>{postedToLog ? 'Posted to your Log' : 'Post to your Log'}</Text>
            <Switch
              value={toLog || postedToLog}
              onValueChange={setToLog}
              disabled={posting || postedToLog}
              trackColor={{ false: V2.line, true: V2.ember }}
              thumbColor={V2.ink}
              accessibilityLabel="Post to your Log"
            />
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

      <View style={styles.bottom} collapsable={false}>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {/* collapsable={false} on all three: a style-less Pressable is FLATTENED away by Fabric
            until `disabled` flips its accessibilityState, at which point it becomes a real view and
            its children are re-parented into it in the same commit as the busy swap below. On
            Android that re-parent threw "addViewAt: View already has a parent" (logcat, 2026-12-16
            sim run), React Native dropped the whole surface, and Done left a blank plum screen
            until a relaunch (3/3 on Android, never on iOS). Real views from the first frame
            mean nothing ever moves. */}
        {/* The busy dim lives on the (already real) Pressable, never on the gradient: opacity makes a
            flattened view un-flattenable, so `posting && styles.dim` on the gradient re-parented
            its children mid-commit and hit the same Android crash (re-test, same night). */}
        <Pressable
          onPress={() => void finish()}
          disabled={posting}
          collapsable={false}
          style={posting ? styles.dim : undefined}
          accessibilityRole="button"
          accessibilityLabel={finishLabel}>
          <LinearGradient collapsable={false} colors={V2_EMBER_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.cta}>
            {posting ? <ActivityIndicator color={V2.onEmber} /> : <Text style={styles.ctaText}>{finishLabel}</Text>}
          </LinearGradient>
        </Pressable>
        {onShare ? (
          <Pressable onPress={() => void shareToStory()} disabled={sharing || posting} collapsable={false} style={styles.storyLink} accessibilityRole="button">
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
            {[...new Set(uniq.slice(0, 3).map((c) => cheerPresetMeta(c.preset).short))].join(', ')}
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
  where: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 6 },
  whereText: { color: V2.ember2, fontFamily: Fonts.bodyBold, fontSize: 13 },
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
  peopleCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  faces: { flexDirection: 'row' },
  face: { marginRight: -8 },
  peopleText: { flex: 1, color: V2.ink, fontFamily: Fonts.bodySemiBold, fontSize: 13, marginLeft: 8 },
  postCard: { gap: 10 },
  toLogRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  toLogText: { color: V2.ink, fontFamily: Fonts.bodySemiBold, fontSize: 13 },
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
  storyLink: { alignItems: 'center', paddingVertical: 4 },
  storyText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5 },
});
