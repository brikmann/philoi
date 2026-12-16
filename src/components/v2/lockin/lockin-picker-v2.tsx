import { LinearGradient } from '@/components/ui/linear-gradient';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FlameLogo } from '@/components/ui/flame-logo';
import { Icon, type IconName } from '@/components/ui/icon';
import { ShellIconButton, ShellTopBar } from '@/components/v2/shell/shell-top-bar';
import { V2, V2_EMBER_GRADIENT } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useActiveSession } from '@/lib/active-session-context';
import { fetchMyWeek, type MyWeek } from '@/lib/api/home';
import { useFloatingFooterClearance } from '@/lib/floating-footer';
import { formatSessionDuration } from '@/lib/format';
import { startLockIn, type LockInChoice } from '@/lib/lockin-start';

// THE LOCK-IN PICKER (UI_V2 — FEED_AND_NAV §4, FIX-B "Final nav", LAUNCH_REDESIGN_v2 cell 5).
//
// The one place a lock-in starts: the bar's center button, the Board's "Start a lock-in", the Map's
// "Lock in here" and every other entry route to /lock-in, which draws this. Four big tiles, and a tap
// on a tile IS the start — straight into /lock-in/session, no second "Start" button.
//
//   Study        → category study            → goal_type 'study'
//   Assignments  → category deep_work        → goal_type 'custom' (goalTypeForChoice; never a new type)
//   Gym          → category fitness/strength → goal_type 'gym' (+ energy, so start_workout runs)
//   Cardio       → category fitness/cardio   → goal_type 'run'
//
// Above the tiles: THIS WEEK (time locked in) beside STREAK — no tier, ranks are retired. Below them:
// Your patterns (the Philoi+ utility screen, which keeps its own gate) and your lock-in history.

type Tile = {
  key: 'study' | 'assignments' | 'gym' | 'cardio';
  label: string;
  icon: IconName;
  colors: readonly [string, string];
  choice: LockInChoice;
};

// Gradients are the mock's `.t1`–`.t4` (160deg, bright top-left to deep bottom-right).
const TILES: Tile[] = [
  { key: 'study', label: 'Study', icon: 'study', colors: ['#3D7BFF', '#22336b'], choice: { category: 'study' } },
  { key: 'assignments', label: 'Assignments', icon: 'edit', colors: ['#7F77DD', '#3a2d6b'], choice: { category: 'deep_work' } },
  { key: 'gym', label: 'Gym', icon: 'gym', colors: ['#FF7A2F', '#7a2e12'], choice: { category: 'fitness', activity: 'strength' } },
  { key: 'cardio', label: 'Cardio', icon: 'run', colors: ['#39D98A', '#14553a'], choice: { category: 'fitness', activity: 'cardio' } },
];

/** FIX-E: the Map's "Lock in here" lands with the venue; its category rings the obvious tile. */
function tileForPlace(category: string | undefined): Tile['key'] | null {
  if (category === 'gym') return 'gym';
  if (category === 'study') return 'study';
  return null;
}

export function LockInPickerV2() {
  const router = useRouter();
  // Full-bleed under the floating bottom bar (v4 shell): the scroll pads itself clear of it.
  const footerClearance = useFloatingFooterClearance();
  const { session: activeSession } = useActiveSession();

  // /lock-in?place=<placeId>&placeName=&placeCategory= (FIX-E, the Map's place sheet / Places deck).
  // The chip names the venue and a tile tap checks you in there (set_presence) before the session opens.
  const params = useLocalSearchParams<{ place?: string; placeName?: string; placeCategory?: string; from?: string }>();
  // Older deep links (the Focus Nudge shield's philoi://lock-in?from=shield, "Back to my session")
  // meant the running session, which moved to /lock-in/session.
  useEffect(() => {
    if (params.from && activeSession) router.replace('/lock-in/session');
  }, [params.from, activeSession, router]);

  const [place, setPlace] = useState<{ id: string; name: string; tile: Tile['key'] | null } | null>(null);
  // Adjusted during render when a NEW place arrives; the same param on a later focus is not
  // re-applied, so clearing the chip sticks.
  const [seenPlace, setSeenPlace] = useState<string | undefined>(undefined);
  if (params.place !== seenPlace) {
    setSeenPlace(params.place);
    if (params.place) {
      setPlace({ id: params.place, name: params.placeName || 'this spot', tile: tileForPlace(params.placeCategory) });
    }
  }

  // Re-read on every focus: tabs stay mounted, and coming back from a finished session should show
  // the new week. Best-effort — the tiles never wait on it.
  const [week, setWeek] = useState<MyWeek | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      fetchMyWeek()
        .then((w) => live && setWeek(w))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, [])
  );

  function start(tile: Tile) {
    startLockIn(router, tile.choice, place?.id ?? null);
    setPlace(null);
  }

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      {/* The Board left the bottom bar (v4 shell, spec 21 §E): it opens from here and from Profile. */}
      <ShellTopBar
        title="Lock in"
        right={<ShellIconButton glyph="board" label="Board" onPress={() => router.push({ pathname: '/board', params: { from: 'lock-in' } })} />}
      />
      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: 32 + footerClearance }]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{week ? formatSessionDuration(week.thisWeekSeconds) : '–'}</Text>
            <Text style={styles.statLabel}>THIS WEEK</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statValue}>
              {week ? `${week.currentStreak} ${week.currentStreak === 1 ? 'day' : 'days'}` : '–'}
            </Text>
            <Text style={styles.statLabel}>STREAK</Text>
          </View>
        </View>

        {activeSession ? (
          // One session at a time: with one running, the picker is a way back to it.
          <Pressable
            onPress={() => router.push('/lock-in/session')}
            style={styles.returnWrap}
            accessibilityRole="button"
            accessibilityLabel="Return to your lock-in">
            <LinearGradient colors={[...V2_EMBER_GRADIENT]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.returnBtn}>
              <FlameLogo size={20} color={V2.ctaInk} />
              <Text style={styles.returnText}>Return to your lock-in</Text>
            </LinearGradient>
          </Pressable>
        ) : (
          <>
            {place ? (
              <View style={styles.placeChip}>
                <Icon name="pin" size={14} color={V2.ember} />
                <Text style={styles.placeChipText} numberOfLines={1}>
                  At {place.name}
                </Text>
                <Pressable onPress={() => setPlace(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear spot">
                  <Icon name="close" size={12} color={V2.dim} />
                </Pressable>
              </View>
            ) : null}

            <View style={styles.tiles}>
              {TILES.map((t) => {
                const suggested = place?.tile === t.key;
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => start(t)}
                    style={({ pressed }) => [styles.tileWrap, suggested && styles.tileSuggested, pressed && styles.tilePressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`Start a lock-in: ${t.label}`}>
                    <LinearGradient
                      colors={[...t.colors]}
                      start={{ x: 0.33, y: 0 }}
                      end={{ x: 0.67, y: 1 }}
                      style={styles.tile}>
                      <Icon name={t.icon} size={26} color="#ffffff" />
                      <Text style={styles.tileLabel} numberOfLines={1}>
                        {t.label}
                      </Text>
                    </LinearGradient>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}

        {/* Your own analytics (PHILOI_PLUS_SPEC §3). /patterns keeps its own Philoi+ gate. */}
        <Pressable
          onPress={() => router.push('/patterns' as never)}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          accessibilityRole="button"
          accessibilityLabel="Your patterns">
          <Icon name="chart" size={18} color={V2.ember2} />
          <View style={styles.rowText}>
            <Text style={styles.rowTitle}>Your patterns</Text>
            <Text style={styles.rowSub}>Your term at a glance, your balance, your best hours</Text>
          </View>
          <Icon name="forward" size={16} color={V2.dim} />
        </Pressable>

        <Pressable onPress={() => router.push('/lock-in-history')} style={styles.historyLink} accessibilityRole="button">
          <Text style={styles.historyLinkText}>Your lock-in history ›</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // Transparent: the root ScreenBackground (and the Afterglow night sky) shows through, like the Log.
  safe: { flex: 1 },
  body: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32 },
  stats: { flexDirection: 'row', gap: 10 },
  stat: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 14,
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  statValue: { color: V2.ink, fontSize: 18, fontFamily: Fonts.black },
  statLabel: { marginTop: 2, color: '#8A80A8', fontSize: 10, letterSpacing: 1.4, fontFamily: Fonts.black },
  placeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    marginTop: 14,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: 'rgba(255,122,47,0.08)',
  },
  placeChipText: { maxWidth: 220, color: V2.ink, fontSize: 12, fontFamily: Fonts.bodyBold },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10, marginTop: 16 },
  tileWrap: { width: '48.5%', borderRadius: 20, borderWidth: 2, borderColor: 'transparent' },
  tileSuggested: { borderColor: V2.gold },
  tilePressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  tile: { height: 150, borderRadius: 18, padding: 16, justifyContent: 'space-between' },
  tileLabel: { color: '#ffffff', fontSize: 16, fontFamily: Fonts.black },
  returnWrap: { marginTop: 16 },
  returnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
    borderRadius: 16,
  },
  returnText: { color: V2.ctaInk, fontSize: 16, fontFamily: Fonts.black },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 20,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
  },
  rowPressed: { opacity: 0.8 },
  rowText: { flex: 1 },
  rowTitle: { color: V2.ink, fontSize: 14, fontFamily: Fonts.bodyBold },
  rowSub: { marginTop: 2, color: V2.dim, fontSize: 12, fontFamily: Fonts.body },
  historyLink: { alignSelf: 'center', paddingVertical: 16, marginTop: 4 },
  historyLinkText: { color: V2.dim, fontSize: 12.5, fontFamily: Fonts.bodySemiBold },
});
