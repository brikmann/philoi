import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FitnessBoardPanel } from '@/components/fitness/fitness-board-panel';
import { LeaderboardList } from '@/components/leaderboard-list';
import { AppTopBar } from '@/components/nav/app-top-bar';
import { PrivateClimb } from '@/components/private-climb';
import { FlameLogo } from '@/components/ui/flame-logo';
import { V2, V2_EMBER_GRADIENT } from '@/components/v2/tokens';
import { useMetricCatalog, useMetricLeaderboard } from '@/hooks/use-metric-leaderboard';
import { usePresence } from '@/hooks/use-presence';
import { fetchMyProgram } from '@/lib/api/house';
import { rankVisibilityOf } from '@/lib/api/privacy';
import { useAuth } from '@/lib/auth/auth-context';
import { useCompetition } from '@/lib/competition';
import { formatMetricValue } from '@/lib/stats/format';
import type { MetricCatalogRow, MetricLeaderboardRow, MetricScope, MyProgramRow } from '@/types/house';

import { LiveStrip } from './live-strip';
import { XpRow } from './xp-row';

// BOARD v2 (philoi-v2-redesign/agents/08_board.md, direction §6 "Board"). Behind UI_V2 — the v1
// Standings body in (tabs)/leaderboards.tsx is untouched and still what every store build draws.
//
//   • XP-FIRST rows: the big number is lifetime XP (economy §10: XP is a lifetime stat, never a
//     currency). Falls back to season_xp only on a catalog that has no lifetime_xp row.
//   • Scopes Campus / Program / Friends → get_metric_leaderboard's my_uni / my_program / friends.
//     The wider two stay opt-in exactly as v1 (rank is personal by default; useCompetition is the
//     one switch), and the privacy dial is honoured the same way.
//   • The real quantitative boards are one toggle away: Hours (lock-in time from the same catalog)
//     and Fitness (the existing FitnessBoardPanel, unchanged).
//   • "Locked in right now" strip = get_people_active_now (0290), the signal the Log rail reads.
//   • Your rank pinned above a Start-a-lock-in CTA → the existing lock-in picker (/lockin), which
//     also turns into "Return to your lock-in" when a session is running.

type Board = 'xp' | 'hours' | 'fitness';
type V2Scope = 'my_uni' | 'my_program' | 'friends';

const SCOPES: { key: V2Scope; label: string }[] = [
  { key: 'my_uni', label: 'Campus' },
  { key: 'my_program', label: 'Program' },
  { key: 'friends', label: 'Friends' },
];

function pickXp(catalog: MetricCatalogRow[]): MetricCatalogRow | null {
  return (
    catalog.find((r) => r.key === 'lifetime_xp') ??
    catalog.find((r) => r.key === 'season_xp') ??
    catalog.find((r) => r.unit === 'xp') ??
    null
  );
}

function pickHours(catalog: MetricCatalogRow[]): MetricCatalogRow | null {
  const timed = catalog.filter((r) => r.unit === 'seconds' && !r.fitness);
  return (
    timed.find((r) => r.duel_metric === 'lockin_time') ??
    timed.find((r) => /lock|focus|study|time|hour/.test(r.key) && r.key !== 'longest_session') ??
    timed[0] ??
    null
  );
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
  const [board, setBoard] = useState<Board>('xp');
  const [scope, setScope] = useState<V2Scope>('friends');

  const { catalog } = useMetricCatalog();
  const xpStat = pickXp(catalog);
  const hoursStat = pickHours(catalog);
  const stat = board === 'hours' ? hoursStat : xpStat;

  const [program, setProgram] = useState<MyProgramRow | null>(null);
  const [programLoaded, setProgramLoaded] = useState(false);
  useEffect(() => {
    fetchMyProgram()
      .then(setProgram)
      .catch(() => setProgram(null))
      .finally(() => setProgramLoaded(true));
  }, []);

  // Wider scopes are opt-in (connection-first): friends-only dial, or competition off, holds them.
  const wideLocked = scope !== 'friends' && (dial === 'friends' || !competition.on);
  const gate: 'none' | 'no_school' | 'unverified' | 'no_program' =
    scope === 'my_uni' && !profile?.university
      ? 'no_school'
      : scope === 'my_uni' && !profile?.university_email_verified
        ? 'unverified'
        : scope === 'my_program' && programLoaded && !program
          ? 'no_program'
          : 'none';
  const scopeHeld = wideLocked || gate !== 'none' || (scope === 'my_program' && !programLoaded);
  const held = dial === 'private' || scopeHeld || !stat || board === 'fitness';

  const { rows, loading, error, refetch } = useMetricLeaderboard({
    metric: held || !stat ? null : stat.metric,
    scope: scope as MetricScope,
    window: stat?.metric_window ?? 'all',
    includeUnranked: true,
  });
  const presence = usePresence(rows.map((r) => r.user_id));
  const me = useMemo(() => rows.find((r) => r.is_me) ?? null, [rows]);
  const total = rows.filter((r) => r.rank != null).length;

  const bigValue = (r: MetricLeaderboardRow) => {
    if (r.rank == null) return '—';
    if (!stat || stat.unit === 'xp') return groupDigits(r.value);
    return formatMetricValue(stat.unit, r.value);
  };
  const unitLabel = !stat || stat.unit === 'xp' ? 'XP' : null;

  function openProfile(row: MetricLeaderboardRow) {
    if (row.is_me) router.push('/profile');
    else router.push({ pathname: '/friend-profile', params: { userId: row.user_id } });
  }
  function openRow(row: MetricLeaderboardRow) {
    if (row.is_me) router.push('/profile');
    else router.push({ pathname: '/versus', params: { with: row.user_id } });
  }

  const boards: { key: Board; label: string; show: boolean }[] = [
    { key: 'xp', label: 'XP', show: true },
    { key: 'hours', label: 'Hours', show: Boolean(hoursStat) },
    { key: 'fitness', label: 'Fitness', show: true },
  ];

  let body: React.ReactNode;
  if (dial === 'private') {
    body = <PrivateClimb />;
  } else if (wideLocked) {
    body =
      dial === 'friends' ? (
        <Notice
          icon="lock-closed"
          title="Your board is friends-only"
          body="Your rank visibility is set to friends. Change it in Settings → Privacy to climb Campus and Program."
        />
      ) : (
        <Notice
          icon="trophy"
          title="Climb with your campus"
          body="Standings beyond your friends are opt-in. Turn them on to see Campus and Program ladders."
          action={competition.saving ? 'Turning on…' : 'Show me campus standings'}
          onAction={() => void competition.setOn(true).catch(() => {})}
        />
      );
  } else if (gate !== 'none') {
    body = (
      <Notice
        icon="school"
        title={gate === 'no_program' ? 'Pick your program' : gate === 'no_school' ? 'Add your school' : 'Verify your campus email'}
        body={
          gate === 'no_program'
            ? 'Program ladders are the close ones. Choose your program to join one.'
            : gate === 'no_school'
              ? 'The Campus board ranks people at your school.'
              : 'Only verified students appear on the Campus board.'
        }
        action={gate === 'no_program' ? 'Choose program' : 'Open Campus settings'}
        onAction={() => router.push(gate === 'no_program' ? '/house/change-program' : '/campus')}
      />
    );
  } else if (board === 'fitness') {
    body = <FitnessBoardPanel scope={scope as MetricScope} held={scopeHeld} notice={null} program={program} />;
  } else {
    body = (
      <LeaderboardList
        rows={rows}
        loading={loading}
        error={error}
        onRefresh={refetch}
        boardKey={`${board}|${scope}`}
        emptyTitle="Nobody on this board yet"
        emptyBody="Lock in and you're on it."
        header={<LiveStrip onPressPerson={(id) => router.push({ pathname: '/friend-profile', params: { userId: id } })} />}
        footer={<View style={{ height: 150 }} />}
        renderRow={(item) => (
          <XpRow
            row={item}
            value={bigValue(item)}
            unitLabel={unitLabel}
            presence={presence[item.user_id]}
            onPressRow={openRow}
            onPressAvatar={openProfile}
          />
        )}
      />
    );
  }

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

      {dial === 'private' ? null : (
        <View style={styles.scopes}>
          {SCOPES.map((s) => {
            const on = s.key === scope;
            return (
              <Pressable
                key={s.key}
                onPress={() => setScope(s.key)}
                style={[styles.scopeBtn, on && styles.scopeBtnOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}>
                <Text style={[styles.scopeText, on && styles.scopeTextOn]}>{s.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <View style={styles.body}>{body}</View>

      {/* Pinned: your rank, then the one action that moves it. */}
      <View style={styles.dock} pointerEvents="box-none">
        {me && board !== 'fitness' && !wideLocked && gate === 'none' && dial !== 'private' ? (
          <View style={styles.mePill}>
            <Text style={styles.meRank}>{me.rank != null ? `#${me.rank}` : '—'}</Text>
            <Text style={styles.meOf} numberOfLines={1}>
              {me.rank != null ? `of ${total} · ${SCOPES.find((s) => s.key === scope)?.label}` : 'Not ranked yet'}
            </Text>
            <Text style={styles.meValue}>
              {bigValue(me)}
              {unitLabel ? <Text style={styles.meUnit}> {unitLabel}</Text> : null}
            </Text>
          </View>
        ) : null}
        <Pressable onPress={() => router.push('/lockin')} accessibilityRole="button" accessibilityLabel="Start a lock-in">
          <LinearGradient colors={[...V2_EMBER_GRADIENT]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.cta}>
            <FlameLogo size={20} color={V2.ctaInk} />
            <Text style={styles.ctaText}>Start a lock-in</Text>
          </LinearGradient>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function Notice({
  icon,
  title,
  body,
  action,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.notice}>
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
    backgroundColor: V2.card,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 3,
    gap: 2,
  },
  boardBtn: { paddingHorizontal: 18, paddingVertical: 7, borderRadius: 999 },
  boardBtnOn: { backgroundColor: V2.ember },
  boardText: { color: V2.dim, fontSize: 13, fontWeight: '800' },
  boardTextOn: { color: V2.ctaInk },
  scopes: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginTop: 12, marginBottom: 4 },
  scopeBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
  },
  scopeBtnOn: { borderColor: V2.ember2, backgroundColor: 'rgba(255,176,90,0.12)' },
  scopeText: { color: V2.dim, fontSize: 13, fontWeight: '700' },
  scopeTextOn: { color: V2.ink },
  dock: { position: 'absolute', left: 16, right: 16, bottom: 12, gap: 8 },
  mePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.ember,
  },
  meRank: { color: V2.ember2, fontSize: 18, fontWeight: '900', fontVariant: ['tabular-nums'] },
  meOf: { flex: 1, color: V2.dim, fontSize: 12.5, fontWeight: '600' },
  meValue: { color: V2.gold, fontSize: 18, fontWeight: '900', fontVariant: ['tabular-nums'] },
  meUnit: { color: V2.dim, fontSize: 10, fontWeight: '800' },
  cta: {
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
  ctaText: { color: V2.ctaInk, fontSize: 16, fontWeight: '900' },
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
  noticeTitle: { color: V2.ink, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  noticeBody: { color: V2.dim, fontSize: 13, textAlign: 'center', lineHeight: 18 },
  noticeBtn: { marginTop: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: V2.ember2 },
  noticeBtnText: { color: V2.ember2, fontSize: 13, fontWeight: '800' },
});
