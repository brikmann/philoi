import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { FITNESS_SYNC_SOURCES, type SyncSource } from '@/components/fitness-sync-prompt';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { useStravaConnection } from '@/hooks/use-strava-connection';
import { getErrorMessage } from '@/lib/errors';
import { getPlatformFitnessSource, isDeviceFitnessSupported } from '@/lib/fitness-sync';
import { isStravaSupported } from '@/lib/strava';

// CONNECT YOUR WORLD (LAUNCH_REDESIGN §2) — the optional syncs on the first-run interests step. Each
// row is Connect or Linked, nothing else: ONLY sources that can actually connect on this build are
// drawn (App Review 2.1), so there is never a dead "soon". Spotify is not in this build — it comes
// back here the moment its connect flow ships. Settings → Integrations stays the full home for these.

type Bundle = { connected: boolean; loading: boolean; connect: () => Promise<boolean> };

function WorldRow({ source, bundle }: { source: SyncSource; bundle: Bundle }) {
  const [busy, setBusy] = useState(false);
  const linked = bundle.connected;

  async function press() {
    if (linked) return;
    setBusy(true);
    try {
      const ok = await bundle.connect();
      // Health's false is a declined/backed-out permission sheet: neutral, no alert. Strava's can be
      // an exchange that didn't land, so it still says so.
      if (!ok && source.key === 'strava') Alert.alert('Not connected', `${source.name} didn’t connect — you can connect it later in Settings.`);
    } catch (e) {
      Alert.alert(`Couldn’t connect ${source.name}`, getErrorMessage(e, 'You can connect it later in Settings.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Pressable
      onPress={() => void press()}
      disabled={linked || busy || bundle.loading}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${source.name}, ${linked ? 'linked' : 'connect'}`}>
      <View style={[styles.icon, { backgroundColor: source.iconBg }]}>
        <Ionicons name={source.icon} size={18} color={source.iconColor} />
      </View>
      <Text style={styles.name}>{source.name}</Text>
      {busy || bundle.loading ? (
        <ActivityIndicator size="small" color={Colors.navEmber} />
      ) : linked ? (
        <View style={styles.linked}>
          <Ionicons name="checkmark" size={13} color={Colors.green} />
          <Text style={styles.linkedText}>Linked</Text>
        </View>
      ) : (
        <Text style={styles.connect}>Connect</Text>
      )}
    </Pressable>
  );
}

function DeviceRow({ source }: { source: SyncSource }) {
  return <WorldRow source={source} bundle={useFitnessConnection()} />;
}

function StravaWorldRow({ source }: { source: SyncSource }) {
  return <WorldRow source={source} bundle={useStravaConnection()} />;
}

export function ConnectYourWorld() {
  const platform = getPlatformFitnessSource();
  const device = isDeviceFitnessSupported() ? FITNESS_SYNC_SOURCES.find((s) => s.key === platform) : undefined;
  const strava = isStravaSupported() ? FITNESS_SYNC_SOURCES.find((s) => s.key === 'strava') : undefined;
  if (!device && !strava) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.h}>Connect your world</Text>
      <Text style={styles.sub}>Optional — lets Philoi count your runs and steps for you.</Text>
      <View style={styles.group}>
        {strava ? <StravaWorldRow source={strava} /> : null}
        {device ? <DeviceRow source={device} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: Spacing.four },
  h: { fontFamily: Fonts.black, fontSize: 16, color: Colors.ink },
  sub: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim, marginTop: 3, marginBottom: Spacing.twelve },
  group: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    paddingVertical: 11,
    paddingHorizontal: Spacing.twelve,
    borderRadius: 14,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  pressed: { opacity: 0.85 },
  icon: { width: 34, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  connect: { fontFamily: Fonts.bodyBold, fontSize: 13, color: Colors.navEmber2 },
  linked: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  linkedText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: Colors.green },
});
