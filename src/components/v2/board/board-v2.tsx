import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MetricPickerSheet } from '@/components/fitness/metric-picker-sheet';
import { AppTopBar } from '@/components/nav/app-top-bar';
import { FlameLogo } from '@/components/ui/flame-logo';
import { V2, V2_EMBER_GRADIENT } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useMetricCatalog, useMetricLeaderboard } from '@/hooks/use-metric-leaderboard';
import { usePublicLoadouts } from '@/hooks/use-public-loadouts';
import { usePresence } from '@/hooks/use-presence';
import { fetchMyProgram } from '@/lib/api/house';
import { rankVisibilityOf } from '@/lib/api/privacy';
import { useAuth } from '@/lib/auth/auth-context';
import { useCompetition } from '@/lib/competition';
import { formatMetricValue } from '@/lib/stats/format';
import type { MetricCatalogRow, MetricLeaderboardRow, MyProgramRow } from '@/types/house';

import { LiveStrip, type LivePerson } from './live-strip';
import { XpRow } from './xp-row';

// THE BOARD (LAUNCH_REDESIGN.html §3, FIX-C). This is the only board UI. The v1 Standings screen
// is gone, so (tabs)/leaderboards.tsx draws this whatever UI_V2 says.
//
// PURE XP. Progression is lifetime XP and nothing else: no tier, no division, no ladder, no season.
// The number on the left of a row is just the place on this list; the dock's "#8 of 35 · Campus"
// is that place and the size of the list.
//
//   • XP | Hours | Fitness pick the METRIC. They all draw the same XpRow list. Fitness is one more
//     metric, with a chip to pick which fitness stat (run km, gym time, a lift).
//   • Campus | Program | Friends → get_metric_leaderboard's my_uni / my_program / friends. The wider
//     two stay opt-in exactly as before (rank is personal by default; useCompetition is the one
//     switch), and the privacy dial is honoured. Everyone in scope is listed (0276 includeUnranked),
//     so the list size is the real member count. The server only boards campus-VERIFIED members.
//   • "Locked in right now": friends → get_people_active_now; campus/program → the in-scope rows
//     whose presence says locked_in, so the count matches the board you're on.
//   • A row opens that person's profile (your own row opens yours).
//   • Start a lock-in → /lockin, the one lock-in start route (agreed with FIX-B).

type Board = 'xp' | 'hours' | 'fitness';
type V2Scope = 'my_uni' | 'my_program' | 'friends';

const SCOPES: { key: V2Scope; label: string }[] = [
  { key: 'my_uni', label: 'Campus' },
  { key: 'my_program', label: 'Program' },
  { key: 'friends', label: 'Friends' },
];

// Server-written pushes and old links still name the v1 board's scopes (0253 sends {"scope":"uni"}).
// Global has no v2 equivalent; it lands on Campus, the widest board left.
const LINKED_SCOPE: Record<string, V2Scope> = {
  uni: 'my_uni',
  my_uni: 'my_uni',
  campus: 'my_uni',
  global: 'my_uni',
  house: 'my_program',
  my_program: 'my_program',
  program: 'my_program',
  friends: 'friends',
};

/** The fitness board's opening stat. Falls back to the first fitness stat if the key is renamed. */
const DEFAULT_FITNESS_KEY = 'run_distance_30d';

/** Places above/below your row where the list stops centring and just clamps to an end. */
const WINDOW_EDGE = 4;

function pickXp(catalog: MetricCatalogRow[]): MetricCatalogRow | null {
  return (
    catalog.find((r) => r.key === 'lifetime_xp') ??
    catalog.find((r) => r.unit === 'xp' && r.metric_window === 'all' && r.key !== 'season_xp') ??
    null
  );
}

function pickHours(catalog: MetricCatalogRow[]): MetricCatalogRow | null {
  const timed = catalog.filter((r) => r.unit === 'seconds' && !r.fitness);
  return (
    timed.find((r) => r.duel_metric === 'lockin_time' && r.key.startsWith('lockin')) ??
    timed.find((r) => r.duel_metric === 'lockin_time') ??
    timed.find((r) => /lock|focus|study|time|hour/.test(r.key) && r.key !== 'longest_session') ??
    timed[0] ??
    null
  );
}

function windowCaption(row: MetricCatalogRow): string | null {
  if (row.unit === 'xp') return 'XP';
  if (row.metric.startsWith('ex:')) return 'est 1RM';
  if (row.metric_window === '30d') return 'last 30 days';
  if (row.metric_window === 'week') return 'this week';
  return null;
}

function groupDigits(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function BoardV2() {
  const router = useRouter();
  const { profile } = useAuth();
  const dial = rankVisibilityOf(profile);
  const competition = useCompetition();
  const { scope: linkedScope, board: linkedBoard } = useLocalSearchParams<{ scope?: string; board?: string }>();

  const [board, setBoard] = useState<Board>('xp');
  const [pickedScope, setPickedScope] = useState<V2Scope | null>(null);
  // Follow a push/deep link's params, which change while the tab stays mounted.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the route param
    if (linkedScope && LINKED_SCOPE[linkedScope]) setPickedScope(LINKED_SCOPE[linkedScope]);
  }, [linkedScope]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the route param
    if (linkedBoard === 'fitness' || linkedBoard === 'hours' || linkedBoard === 'xp') setBoard(linkedBoard);
  }, [linkedBoard]);
  // Someone who opted into standings lands on Campus (the design's default); everyone else on Friends.
  const scope: V2Scope = pickedScope ?? (competition.on && dial === 'public' ? 'my_uni' : 'friends');

  const { catalog } = useMetricCatalog();
  const [fitnessKey, setFitnessKey] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const fitnessStats = catalog.filter((r) => r.fitness);
  const fitnessStat =
    fitnessStats.find((r) => r.key === fitnessKey) ??
    fitnessStats.find((r) => r.key === DEFAULT_FITNESS_KEY) ??
    fitnessStats[0] ??
    null;
  const xpStat = pickXp(catalog);
  const hoursStat = pickHours(catalog);
  const stat = board === 'hours' ? hoursStat : board === 'fitness' ? fitnessStat : xpStat;

  const [program, setProgram] = useState<MyProgramRow | null>(null);
  const [programLoaded, setProgramLoaded] = useState(false);
  useEffect(() => {
    fetchMyProgram()
      .then(setProgram)
      .catch(() => setProgram(null))
      .finally(() => setProgramLoaded(true));
  }, []);

  // A private dial reads every board as just yourself (0217), so it gets no scope chips and no gates.
  const isPrivate = dial === 'private';
  // Wider scopes are opt-in (connection-first): friends-only dial, or competition off, holds them.
  const wideLocked = !isPrivate && scope !== 'friends' && (dial === 'friends' || !competition.on);
  const gate: 'none' | 'no_school' | 'unverified' | 'no_program' = isPrivate
    ? 'none'
    : scope === 'my_uni' && !profile?.university
      ? 'no_school'
      : scope === 'my_uni' && !profile?.university_email_verified
        ? 'unverified'
        : scope === 'my_program' && programLoaded && !program
          ? 'no_program'
          : 'none';
  const effectiveScope: V2Scope = isPrivate ? 'friends' : scope;
  const held = wideLocked || gate !== 'none' || (effectiveScope === 'my_program' && !programLoaded) || !stat;

  const { rows, loading, error, refetch } = useMetricLeaderboard({
    metric: held || !stat ? null : stat.metric,
    scope: effectiveScope,
    window: stat?.metric_window ?? 'all',
    includeUnranked: true,
  });
  const presence = usePresence(rows.map((r) => r.user_id));
  // Everyone's worn cosmetics, one batched read (FIX-J; your own row reads the live store).
  const loadouts = usePublicLoadouts(rows.map((r) => r.user_id));
  const me = useMemo(() => rows.find((r) => r.is_me) ?? null, [rows]);
  const meIndex = rows.findIndex((r) => r.is_me);
  const scopeLabel = isPrivate ? 'Just you' : (SCOPES.find((s) => s.key === scope)?.label ?? '');

  // Campus/Program: the live strip is the in-scope rows that are locked in right now.
  const scopedLive: LivePerson[] | undefined =
    effectiveScope === 'friends'
      ? undefined
      : rows
          .filter((r) => !r.is_me && presence[r.user_id]?.locked_in)
          .map((r) => ({ userId: r.user_id, name: r.display_name, avatarUrl: r.avatar_url }));

  const bigValue = (r: MetricLeaderboardRow) => {
    if (!stat || stat.unit === 'xp') return groupDigits(r.value);
    if (r.rank == null) return '–';
    return formatMetricValue(stat.unit, r.value);
  };
  const caption = stat ? windowCaption(stat) : 'XP';

  function openProfile(userId: string, isMe: boolean) {
    if (isMe) router.push('/profile');
    else router.push({ pathname: '/friend-profile', params: { userId } });
  }

  // Open on YOUR place: once per board, when the new rows land, centre your row.
  const listRef = useRef<FlatList<MetricLeaderboardRow>>(null);
  const boardKey = `${stat?.key ?? ''}|${effectiveScope}`;
  const centredKey = useRef<string | null>(null);
  useEffect(() => {
    if (loading || meIndex < 0 || centredKey.current === boardKey) return;
    centredKey.current = boardKey;
    if (meIndex <= WINDOW_EDGE) return;
    const id = requestAnimationFrame(() =>
      listRef.current?.scrollToIndex({ index: meIndex, viewPosition: 0.5, animated: false })
    );
    return () => cancelAnimationFrame(id);
  }, [boardKey, loading, meIndex]);

  const boards: { key: Board; label: string; show: boolean }[] = [
    { key: 'xp', label: 'XP', show: true },
    { key: 'hours', label: 'Hours', show: Boolean(hoursStat) },
    { key: 'fitness', label: 'Fitness', show: fitnessStats.length > 0 },
  ];

  let notice: React.ReactNode = null;
  if (wideLocked) {
    notice =
      dial === 'friends' ? (
        <Notice
          icon="lock-closed"
          title="Your board is friends-only"
          body="Your board visibility is set to friends. Change it in Settings → Privacy to see Campus and Program."
        />
      ) : (
        <Notice
          icon="people"
          title="See your campus board"
          body="Boards beyond your friends are opt-in. Turn them on to see Campus and Program."
          action={competition.saving ? 'Turning on…' : 'Show me the campus board'}
          onAction={() => void competition.setOn(true).catch(() => {})}
        />
      );
  } else if (gate !== 'none') {
    notice = (
      <Notice
        icon="school"
        title={gate === 'no_program' ? 'Pick your program' : gate === 'no_school' ? 'Add your school' : 'Verify your campus email'}
        body={
          gate === 'no_program'
            ? 'The Program board is the people in your program. Choose yours to join it.'
            : gate === 'no_school'
              ? 'The Campus board is everyone at your school.'
              : 'Only verified students appear on the Campus board.'
        }
        action={gate === 'no_program' ? 'Choose program' : 'Open Campus settings'}
        onAction={() => router.push(gate === 'no_program' ? '/house/change-program' : '/campus')}
      />
    );
  }

  const listHeader = (
    <>
      {board === 'fitness' ? (
        <Pressable
          style={styles.metricChip}
          onPress={() => setPickerOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Change fitness stat">
          <Text style={styles.metricLabel} numberOfLines={1}>
            {fitnessStat ? `${fitnessStat.emoji} ${fitnessStat.label}` : 'Loading stats…'}
          </Text>
          <Ionicons name="chevron-down" size={14} color={V2.dim} />
        </Pressable>
      ) : null}
      {isPrivate ? (
        <Notice
          icon="eye-off"
          title="Your board is private"
          body="Only you are on it. Change it in Settings → Privacy to see your friends and campus."
          compact
        />
      ) : (
        <LiveStrip people={scopedLive} onPressPerson={(id) => openProfile(id, false)} />
      )}
      {effectiveScope === 'my_program' && program ? <Text style={styles.program}>{program.name}</Text> : null}
    </>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <AppTopBar title="Board" />

      <View style={styles.boardToggle}>
        {boards
          .filter((b) => b.show)
          .map((b) => {
            const on = b.key === board;
            return (
              <Pressable
                key={b.key}
                onPress={() => setBoard(b.key)}
                style={[styles.boardBtn, on && styles.boardBtnOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}>
                <Text style={[styles.boardText, on && styles.boardTextOn]}>{b.label}</Text>
              </Pressable>
            );
          })}
      </View>

      {isPrivate ? null : (
        <View style={styles.scopes}>
          {SCOPES.map((s) => {
            const on = s.key === scope;
            return (
              <Pressable
                key={s.key}
                onPress={() => setPickedScope(s.key)}
                style={[styles.scopeBtn, on && styles.scopeBtnOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}>
                <Text style={[styles.scopeText, on && styles.scopeTextOn]}>{s.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <View style={styles.body}>
        {notice ?? (
          <FlatList
            ref={listRef}
            data={held ? [] : rows}
            keyExtractor={(r) => r.user_id}
            ListHeaderComponent={listHeader}
            ListFooterComponent={<View style={{ height: 160 }} />}
            refreshControl={<RefreshControl refreshing={loading && rows.length > 0} onRefresh={refetch} tintColor={V2.ember} />}
            renderItem={({ item }) => (
              <XpRow
                row={item}
                value={bigValue(item)}
                unitLabel={caption}
                presence={presence[item.user_id]}
                loadout={loadouts[item.user_id]}
                onPress={(r) => openProfile(r.user_id, r.is_me)}
              />
            )}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
            }}
            ListEmptyComponent={
              loading || held ? (
                <ActivityIndicator color={V2.ember} style={styles.loader} />
              ) : (
                <Notice
                  icon={error ? 'cloud-offline' : 'flame'}
                  title={error ? "Couldn't load this board" : 'Nobody on this board yet'}
                  body={error ?? "Lock in and you're on it."}
                  action={error ? 'Try again' : undefined}
                  onAction={error ? () => void refetch() : undefined}
                  compact
                />
              )
            }
          />
        )}
      </View>

      {/* Pinned: your place on this list, and the one action that moves it. */}
      <View style={styles.dock} pointerEvents="box-none">
        {me && !notice ? (
          <View style={styles.mePill} accessibilityLabel={me.rank != null ? `You're number ${me.rank} of ${rows.length}, ${scopeLabel}` : 'Not on this board yet'}>
            <Text style={styles.meRank}>{me.rank != null ? `#${me.rank}` : '–'}</Text>
            <Text style={styles.meOf} numberOfLines={1}>
              {me.rank != null ? `of ${rows.length} · ${scopeLabel}` : scopeLabel}
            </Text>
          </View>
        ) : null}
        <Pressable
          style={styles.ctaWrap}
          onPress={() => router.push('/lock-in')}
          accessibilityRole="button"
          accessibilityLabel="Start a lock-in">
          <LinearGradient colors={[...V2_EMBER_GRADIENT]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.cta}>
            <FlameLogo size={20} color={V2.ctaInk} />
            <Text style={styles.ctaText}>Start a lock-in</Text>
          </LinearGradient>
        </Pressable>
      </View>

      <MetricPickerSheet
        visible={pickerOpen}
        catalog={catalog}
        selectedKey={fitnessStat?.key ?? null}
        onPick={(r) => setFitnessKey(r.key)}
        onPickExercise={(ex) => {
          setPickerOpen(false);
          router.push({
            pathname: '/fitness/exercise',
            params: { slug: ex.slug, name: ex.name, unit: ex.unit, muscle: ex.muscleGroup ?? '' },
          });
        }}
        onClose={() => setPickerOpen(false)}
      />
    </SafeAreaView>
  );
}

function Notice({
  icon,
  title,
  body,
  action,
  onAction,
  compact,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
  compact?: boolean;
}) {
  return (
    <View style={[styles.notice, compact && styles.noticeCompact]}>
      <Ionicons name={icon} size={22} color={V2.ember2} />
      <Text style={styles.noticeTitle}>{title}</Text>
      <Text style={styles.noticeBody}>{body}</Text>
      {action && onAction ? (
        <Pressable onPress={onAction} style={styles.noticeBtn} accessibilityRole="button">
          <Text style={styles.noticeBtnText}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: V2.bg },
  body: { flex: 1 },
  boardToggle: {
    flexDirection: 'row',
    alignSelf: 'center',
    marginTop: 8,
    backgroundColor: V2.cardSolid,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 3,
    gap: 2,
  },
  boardBtn: { paddingHorizontal: 18, paddingVertical: 7, borderRadius: 999 },
  boardBtnOn: { backgroundColor: V2.ember },
  boardText: { color: V2.dim, fontSize: 13, fontFamily: Fonts.bodyBold },
  boardTextOn: { color: V2.ctaInk },
  scopes: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginTop: 12, marginBottom: 12 },
  scopeBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
  },
  scopeBtnOn: { borderColor: V2.ember2, backgroundColor: 'rgba(255,176,90,0.12)' },
  scopeText: { color: V2.dim, fontSize: 13, fontFamily: Fonts.bodyBold },
  scopeTextOn: { color: V2.ink },
  metricChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
  },
  metricLabel: { flexShrink: 1, color: V2.ink, fontSize: 13, fontFamily: Fonts.bodyBold },
  program: { color: V2.gold, fontSize: 12, fontFamily: Fonts.bodyBold, letterSpacing: 0.4, marginHorizontal: 16, marginBottom: 8 },
  loader: { marginTop: 40 },
  dock: { position: 'absolute', left: 16, right: 16, bottom: 12, flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  mePill: {
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.ember,
    maxWidth: '42%',
  },
  meRank: { color: V2.ember2, fontSize: 18, fontFamily: Fonts.black, fontVariant: ['tabular-nums'] },
  meOf: { color: V2.dim, fontSize: 11.5, fontFamily: Fonts.bodyBold },
  ctaWrap: { flex: 1 },
  cta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 16,
    shadowColor: V2.ember,
    shadowOpacity: 0.45,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  ctaText: { color: V2.ctaInk, fontSize: 16, fontFamily: Fonts.black },
  notice: {
    margin: 16,
    padding: 18,
    borderRadius: 18,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    alignItems: 'center',
    gap: 8,
  },
  noticeCompact: { marginTop: 0 },
  noticeTitle: { color: V2.ink, fontSize: 16, fontFamily: Fonts.black, textAlign: 'center' },
  noticeBody: { color: V2.dim, fontSize: 13, fontFamily: Fonts.body, textAlign: 'center', lineHeight: 18 },
  noticeBtn: { marginTop: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: V2.ember2 },
  noticeBtnText: { color: V2.ember2, fontSize: 13, fontFamily: Fonts.bodyBold },
});
