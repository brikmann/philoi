import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { V2 } from '@/components/v2/tokens';
import { challengeTitle } from '@/lib/challenge-metric';
import {
  fetchCircleActiveChallenges,
  fetchPooledProgress,
  joinCampfireChallenge,
  type PooledProgress,
} from '@/lib/api/social-challenges';
import { getErrorMessage } from '@/lib/errors';
import type { CircleActiveChallenge } from '@/types/database';

// CAMPFIRE v2 · THE LIVE GROUP-CHALLENGE BANNER (agent 10, direction §6 "Campfire group chat").
//
// Replaces ActiveChallengeStrip under UI_V2, and keeps everything it did: same read
// (get_circle_active_challenges, which asks the circle so a not-yet-joined member still sees the
// race), same opt-in Join on the pinned row. What it adds is PROGRESS, and only where a real number
// exists:
//   · a pooled collective (0240) → the shared total against its target, from get_pooled_progress
//   · anything else with a start and an end → how far through the window the race is
//   · neither → no bar (a bar with nothing behind it would be a fake)

function windowProgress(c: CircleActiveChallenge): { pct: number; label: string } | null {
  if (!c.starts_at || !c.ends_at) return null;
  const s = new Date(c.starts_at).getTime();
  const e = new Date(c.ends_at).getTime();
  if (!(e > s)) return null;
  const now = Date.now();
  const pct = Math.min(1, Math.max(0, (now - s) / (e - s)));
  const daysLeft = Math.max(0, Math.ceil((e - now) / 86_400_000));
  return { pct, label: now < s ? 'Starts soon' : daysLeft === 0 ? 'Last day' : `${daysLeft}d left` };
}

function pooledLabel(p: PooledProgress): string {
  const fmt = (v: number) => {
    if (p.race_metric === 'distance') return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)} km`;
    if (p.race_metric === 'lockin_time') return `${Math.round(v / 3600)} h`;
    return `${Math.round(v).toLocaleString()} lb`;
  };
  return `${fmt(p.total)} of ${fmt(p.target_value)} together`;
}

export function ChallengeProgressBanner({ groupId, onJoined }: { groupId: string; onJoined?: () => void }) {
  const router = useRouter();
  const [challenges, setChallenges] = useState<CircleActiveChallenge[]>([]);
  const [pooled, setPooled] = useState<PooledProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchCircleActiveChallenges(groupId)
      .then(async (list) => {
        setChallenges(list);
        setPooled(list[0] ? await fetchPooledProgress(list[0].id) : null);
      })
      .catch(() => {
        // A pinned extra, not the screen: a failed read leaves the chat as it was.
        setChallenges([]);
        setPooled(null);
      });
  }, [groupId]);

  useEffect(() => {
    load();
  }, [load]);

  if (challenges.length === 0) return null;
  const [top, ...rest] = challenges;
  const title = challengeTitle(top);
  const win = windowProgress(top);
  const pct = pooled ? Math.min(1, pooled.target_value > 0 ? pooled.total / pooled.target_value : 0) : (win?.pct ?? null);
  const sub = pooled ? pooledLabel(pooled) : win?.label ?? null;

  async function join() {
    setBusy(true);
    setError(null);
    try {
      await joinCampfireChallenge(top.id);
      setChallenges((prev) => prev.map((c) => (c.id === top.id ? { ...c, i_am_in: true } : c)));
      load();
      onJoined?.();
    } catch (e) {
      setError(getErrorMessage(e, "That didn't go through."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        style={styles.card}
        onPress={() => router.push(`/challenge-info/${top.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Open the campfire challenge ${title}`}>
        <View style={styles.head}>
          <Text style={styles.kicker}>
            {challenges.length === 1 ? 'Group challenge' : `${challenges.length} group challenges`} · {top.participant_count} in
          </Text>
          {top.i_am_in ? (
            <Text style={styles.in}>You&apos;re in</Text>
          ) : (
            <Pressable
              onPress={() => void join()}
              disabled={busy}
              style={styles.join}
              accessibilityRole="button"
              accessibilityLabel={`Join ${title}`}>
              {busy ? <ActivityIndicator size="small" color={V2.ctaInk} /> : <Text style={styles.joinText}>Join</Text>}
            </Pressable>
          )}
        </View>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {pct !== null ? (
          <>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${Math.round(pct * 100)}%` }]} />
            </View>
            {sub ? <Text style={styles.sub}>{sub}</Text> : null}
          </>
        ) : null}
      </Pressable>
      {rest.length > 0 ? <Text style={styles.more}>+{rest.length} more running</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 4 },
  card: {
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,0.4)',
    backgroundColor: 'rgba(26,18,48,0.82)',
    gap: 4,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kicker: { color: V2.legend, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  in: { color: '#7be3a8', fontSize: 12, fontWeight: '700' },
  join: { paddingHorizontal: 14, height: 28, borderRadius: 999, backgroundColor: V2.ember, alignItems: 'center', justifyContent: 'center' },
  joinText: { color: V2.ctaInk, fontSize: 12.5, fontWeight: '800' },
  title: { color: V2.ink, fontSize: 15, fontWeight: '800' },
  track: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginTop: 4 },
  fill: { height: '100%', borderRadius: 3, backgroundColor: V2.ember },
  sub: { color: V2.dim, fontSize: 11.5, fontWeight: '600' },
  more: { color: V2.dim, fontSize: 11.5, marginTop: 4, marginLeft: 4 },
  error: { color: '#ff8a8a', fontSize: 12, marginTop: 4 },
});
