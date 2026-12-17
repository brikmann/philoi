import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Card } from '@/components/ui/card';
import { SecondaryButton } from '@/components/ui/secondary-button';
import { Toggle } from '@/components/ui/toggle';
import { MAP_FIXTURES_AVAILABLE, setMapFixturesEnabled, useMapFixtures } from '@/components/v2/map/map-fixtures';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import {
  fetchOneDemoMember,
  resetMyCheckIns,
  seedMyDemoCircle,
  sendTestNotification,
  simulateFriendCheckIn,
} from '@/lib/api/dev-tools';
import { getErrorMessage } from '@/lib/errors';
import type { MyGroup } from '@/lib/api/groups';

type DevToolsProps = {
  devOverride: boolean;
  setDevOverride: (value: boolean) => void;
  groups: MyGroup[];
  /** profiles.is_dev — shows the panel on a release build (internal testing) for dev accounts. */
  isDev?: boolean;
};

// Everything here is callable by any authenticated user at the DB layer (see the
// "dev tools" section in schema.sql) — this component just keeps them out of the UI real
// users see, which is the actual safety boundary the spec asks for.
export function DevTools({ devOverride, setDevOverride, groups, isDev = false }: DevToolsProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const mapFixtures = useMapFixtures();

  // Dev builds, OR a dev account on a release build. Internal testing runs release binaries, where
  // __DEV__ is false. profiles.is_dev can't be self-granted (0196), and every action here only
  // touches the caller's own data or refuses server-side.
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

    </Card>
  );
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
