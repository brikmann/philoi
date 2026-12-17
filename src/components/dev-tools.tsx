import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { showRankUp } from '@/components/rank-up-watcher';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { SecondaryButton } from '@/components/ui/secondary-button';
import { Toggle } from '@/components/ui/toggle';
import { MAP_FIXTURES_AVAILABLE, setMapFixturesEnabled, useMapFixtures } from '@/components/v2/map/map-fixtures';
import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import {
  devRevokeForgePass,
  fetchOneDemoMember,
  resetMyCheckIns,
  seedMyDemoCircle,
  sendTestNotification,
  simulateFriendCheckIn,
} from '@/lib/api/dev-tools';
import { getErrorMessage } from '@/lib/errors';
import type { MyGroup } from '@/lib/api/groups';
import { requestInventoryRefresh } from '@/lib/economy/wallet-refresh';
import { DIVISION_NUMERAL, formatRankTier, RANK_TIER_COLOR, RANK_TIER_ORDER } from '@/lib/rank-tiers';
import type { RankTierName } from '@/types/database';

type DevToolsProps = {
  devOverride: boolean;
  setDevOverride: (value: boolean) => void;
  groups: MyGroup[];
  /** profiles.is_dev — shows the panel on a release build (internal testing) for dev accounts. */
  isDev?: boolean;
};

// Everything here is callable by any authenticated user at the DB layer (see the
// "dev tools" section in schema.sql) — this component just keeps them out of the UI real
// users see, which is the actual safety boundary the spec asks for. The exception is "Revoke Flame
// Pass", which refuses server-side unless profiles.is_dev (0195).
export function DevTools({ devOverride, setDevOverride, groups, isDev = false }: DevToolsProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // Whether the tier buttons fire a within-tier bump instead of a crossing (RANKUP_SPEC §7b) —
  // the difference is the whole point of the escalation model, so it's a toggle rather than a
  // separate row of buttons.
  const [bumpOn, setBumpOn] = useState(false);
  // Which division the tier buttons land on, as the STORED number (3 = the tier's I, 1 = its III).
  // The tester used to hardcode this — a crossing always landed on stored 3 and a bump always on
  // stored 2 — which meant two of the three badges in every tier could not be reached on device at
  // all. Since mock 213 the division is most of what the badge DRAWS (chevron count, shoulder
  // studs, wing-ticks, crown spike), so "step through ranks and divisions" needs all three.
  const [division, setDivision] = useState(3);
  const mapFixtures = useMapFixtures();

  // Dev builds, OR a dev account on a release build. Internal testing runs release binaries, where
  // __DEV__ is false — gating on it alone hid "Revoke Flame Pass" from exactly the build the pass is
  // re-tested on, and every re-test needed hand-run SQL. profiles.is_dev can't be self-granted
  // (0196), and every action here only touches the caller's own data or refuses server-side.
  if (!__DEV__ && !isDev) return null;

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setStatus(null);
    try {
      await fn();
      setStatus(`${label}: done`);
    } catch (e) {
      setStatus(`${label}: ${getErrorMessage(e, 'failed')}`);
    } finally {
      setBusy(null);
    }
  }

  async function handleSimulateFriendCheckIn() {
    const demoGroup = groups.find((g) => g.name === 'Dev Test Circle');
    if (!demoGroup) {
      Alert.alert('No demo circle yet', 'Tap "Seed a demo circle" first.');
      return;
    }
    await run('Simulate friend check-in', async () => {
      const fakeUserId = await fetchOneDemoMember(demoGroup.id);
      if (!fakeUserId) throw new Error('No is_demo member in Dev Test Circle — run npm run seed:demo first.');
      await simulateFriendCheckIn(demoGroup.id, fakeUserId);
    });
  }

  return (
    <Card style={styles.section}>
      <Text style={styles.sectionTitle}>Dev tools</Text>
      <View style={styles.row}>
        <Text style={styles.label}>Simulate active membership</Text>
        <Toggle value={devOverride} onValueChange={setDevOverride} />
      </View>
      {/* Spec 24 §3a: the Map tab paints in-memory fixtures (~1,000 people, 12 friends). Only in a
          dev build started with EXPO_PUBLIC_MAP_FIXTURES=1; nothing is written anywhere. */}
      {MAP_FIXTURES_AVAILABLE ? (
        <View style={styles.row}>
          <Text style={styles.label}>Map fixtures</Text>
          <Toggle value={mapFixtures} onValueChange={setMapFixturesEnabled} />
        </View>
      ) : null}
      {/* Reset only (CODE_PROMPT_android_iap_test §4b): the Pass is only ever granted by a real
          purchase through the webhook. This returns the account to pre-purchase so that purchase
          can be run again — without clearing the Level 0 claim the stipend would never re-drop. */}
      <SecondaryButton
        label={busy === 'Revoke Flame Pass' ? 'Revoking…' : 'Revoke Flame Pass'}
        onPress={() =>
          run('Revoke Flame Pass', async () => {
            await devRevokeForgePass();
            requestInventoryRefresh();
          })
        }
        disabled={busy !== null}
      />

      <SecondaryButton
        label={busy === 'Test notification' ? 'Sending…' : 'Send me a test notification'}
        onPress={() => run('Test notification', sendTestNotification)}
        disabled={busy !== null}
      />
      <SecondaryButton
        label={busy === 'Seed demo circle' ? 'Seeding…' : 'Seed a demo circle'}
        onPress={() => run('Seed demo circle', async () => void (await seedMyDemoCircle()))}
        disabled={busy !== null}
      />
      <SecondaryButton
        label={busy === 'Simulate friend check-in' ? 'Simulating…' : 'Simulate a friend check-in'}
        onPress={handleSimulateFriendCheckIn}
        disabled={busy !== null}
      />
      <SecondaryButton
        label={busy === 'Reset my data' ? 'Resetting…' : 'Reset my data'}
        onPress={() => run('Reset my data', () => resetMyCheckIns())}
        disabled={busy !== null}
      />

      {/* The dev-only Cosmetic Preview Gallery (Agent 1 review harness). Every cosmetic rendered
          with its real native renderer, on its real surface — the sign-off screen for the overhaul. */}
      <SecondaryButton
        label="Cosmetic Preview Gallery"
        onPress={() => router.push('/cosmetic-gallery')}
        disabled={busy !== null}
      />

      {status && <Text style={styles.status}>{status}</Text>}

      {/* Ranks are retired under economy v2 — and this card DOES render on release builds for an
          is_dev account (see the gate above) — so the rank-up tester is v1-only. */}
      {ECONOMY_V2_ENABLED ? null : (
      <>
      {/* Rank-up tester (RANKUP_SPEC §7b). These go through showRankUp() — the SAME entry point
          the global rank-watcher uses — so what you audition here is the real escalation, audio
          and haptics, not a dev-only replica that can drift. The celebration itself is presented
          by RankUpWatcher at the root, which is why nothing is mounted locally any more. */}
      <Text style={styles.subheading}>Rank-up tester</Text>

      <Pressable style={styles.toggleRow} onPress={() => setBumpOn((v) => !v)}>
        <View style={[styles.toggleBox, bumpOn && styles.toggleBoxOn]}>
          {bumpOn && <Icon name="check" size={13} color={Colors.ink} />}
        </View>
        <Text style={styles.toggleLabel}>Division bump (no copy, lighter flash)</Text>
      </Pressable>

      {/* Which rung inside the tier — labelled by what the badge actually shows, so the row reads
          I · II · III left to right the same way the ladder climbs. */}
      <View style={styles.divisionRow}>
        {[3, 2, 1].map((d) => (
          <Pressable
            key={d}
            style={[styles.divisionPill, division === d && styles.divisionPillOn]}
            onPress={() => setDivision(d)}>
            <Text style={[styles.divisionPillText, division === d && styles.divisionPillTextOn]}>
              {DIVISION_NUMERAL[d]}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.rankGrid}>
        {RANK_TIER_ORDER.map((tier) => (
          <Pressable
            key={tier}
            style={[styles.rankPill, { borderColor: RANK_TIER_COLOR[tier] }]}
            onPress={() =>
              showRankUp({
                tier,
                division,
                // A bump comes from the same tier one division lower — one stored number HIGHER,
                // since stored divisions count down as you climb. At the top of a tier (stored 1)
                // there is no lower rung to bump from, so it falls back to stored 2. A crossing
                // comes from the tier below, so the component's own fromTier !== tier check reads
                // it as a crossing.
                fromTier: bumpOn ? tier : previousTier(tier),
                fromDivision: bumpOn ? Math.min(3, division + 1) : 1,
                isDivisionBump: bumpOn,
                isBandCrossing: false,
              })
            }>
            <Text style={styles.rankPillText}>{formatRankTier(tier, division)}</Text>
          </Pressable>
        ))}
      </View>

      {/* The two ascension events, forced — you shouldn't have to climb to Diamond III to check
          that the Realm-of-Legend takeover reads right. */}
      <View style={styles.rankGrid}>
        <Pressable
          style={[styles.rankPill, styles.ascensionPill, { borderColor: RANK_TIER_COLOR.hero }]}
          onPress={() =>
            showRankUp({ tier: 'hero', division: 3, fromTier: 'diamond', fromDivision: 1, isDivisionBump: false, isBandCrossing: true })
          }>
          <Text style={styles.rankPillText}>✦ Diamond → Hero</Text>
        </Pressable>
        <Pressable
          style={[styles.rankPill, styles.ascensionPill, { borderColor: RANK_TIER_COLOR.primordial }]}
          onPress={() =>
            showRankUp({
              tier: 'primordial',
              division: 1,
              fromTier: 'immortal',
              fromDivision: 1,
              isDivisionBump: false,
              isBandCrossing: true,
            })
          }>
          <Text style={styles.rankPillText}>✦ Immortal → Primordial</Text>
        </Pressable>
      </View>
      </>
      )}
    </Card>
  );
}

/** The tier one step below — the "from" for a simulated crossing. Bronze is the floor, so it
 * crosses from itself, which the celebration reads as an entry rather than a cross. */
function previousTier(tier: RankTierName): RankTierName {
  const i = RANK_TIER_ORDER.indexOf(tier);
  return RANK_TIER_ORDER[Math.max(0, i - 1)];
}

const styles = StyleSheet.create({
  section: {
    gap: Spacing.two,
  },
  sectionTitle: {
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    color: Colors.ink,
    marginBottom: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    fontFamily: Fonts.body,
    color: Colors.ink,
    flex: 1,
  },
  status: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: Colors.muted,
  },
  subheading: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.muted,
    marginTop: Spacing.two,
  },
  rankGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  divisionRow: {
    flexDirection: 'row',
    gap: Spacing.one,
  },
  divisionPill: {
    minWidth: 44,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: Radius.pill,
    paddingVertical: 6,
    alignItems: 'center',
  },
  divisionPillOn: {
    backgroundColor: Colors.coral,
    borderColor: Colors.coral,
  },
  divisionPillText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.muted,
  },
  divisionPillTextOn: {
    color: Colors.ink,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  toggleBox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleBoxOn: {
    backgroundColor: Colors.coral,
    borderColor: Colors.coral,
  },
  toggleLabel: {
    fontFamily: Fonts.body,
    fontSize: 12,
    color: Colors.muted,
  },
  ascensionPill: {
    borderWidth: 1.5,
  },
  rankPill: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingVertical: 6,
    paddingHorizontal: Spacing.twelve,
  },
  rankPillText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.ink,
  },
  overlay: {
    flex: 1,
    backgroundColor: Colors.forgeBg,
  },
  devBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 52,
    paddingHorizontal: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  devBarBtn: {
    backgroundColor: Colors.card,
    borderWidth: 1,
    borderColor: Colors.lineStrong,
    borderRadius: Radius.pill,
    paddingVertical: 6,
    paddingHorizontal: Spacing.twelve,
  },
  devBarText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.ink,
  },
  devBarLabel: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 12,
    color: Colors.ember,
  },
});
