import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useSpotifyConnection } from '@/hooks/use-spotify-connection';
import { getErrorMessage } from '@/lib/errors';

// Settings → Integrations → Spotify (CORE-1 §0). Free, like every integration. Only reachable in builds
// that carry SPOTIFY_CLIENT_ID (isSpotifySupported); the hub hides the row everywhere else. The OAuth
// return lands on /connected-apps (spotify-auth.tsx), which shows the new state.
export default function SpotifySettingsScreen() {
  const { connected, accountName, loading, supported, connect, disconnect, refresh } = useSpotifyConnection();
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  async function run(fn: () => Promise<unknown>, failTitle: string) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert(failTitle, getErrorMessage(e, 'Something went wrong. Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  function onPress() {
    if (connected) {
      Alert.alert('Disconnect Spotify?', 'Your anthem and lock-in music chip stop updating.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disconnect', style: 'destructive', onPress: () => void run(disconnect, 'Couldn’t disconnect') },
      ]);
      return;
    }
    void run(connect, 'Couldn’t connect Spotify');
  }

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Spotify" />
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <View style={styles.tile}>
            <Icon name="music" size={20} color="#1DB954" />
          </View>
          <View style={styles.info}>
            <Text style={styles.name}>Spotify</Text>
            <Text style={styles.detail} numberOfLines={1}>
              {!supported
                ? 'Not available on this build'
                : connected
                  ? accountName
                    ? `Connected · ${accountName}`
                    : 'Connected'
                  : 'Your anthem · listening now'}
            </Text>
          </View>
        </View>

        <Text style={styles.body}>
          Show what you’re listening to as your anthem and on your lock-in. Philoi reads only what’s playing right now.
        </Text>

        {supported ? (
          <Pressable
            onPress={onPress}
            disabled={busy || loading}
            style={({ pressed }) => [styles.button, connected && styles.buttonQuiet, pressed && styles.pressed]}
            accessibilityRole="button">
            {busy || loading ? (
              <ActivityIndicator color={Colors.ink} />
            ) : (
              <Text style={[styles.buttonText, connected && styles.buttonTextQuiet]}>{connected ? 'Disconnect' : 'Connect Spotify'}</Text>
            )}
          </Pressable>
        ) : null}

        <View style={styles.privacy}>
          <Icon name="lock" size={13} color={Colors.green} />
          <Text style={styles.privacyText}>Only what’s playing right now. Never stored, never your history, never sold.</Text>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: SPACE_GUTTER, paddingBottom: Spacing.five },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.twelve,
    padding: Spacing.twelve,
    borderRadius: 13,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  tile: { width: 40, height: 40, borderRadius: 10, backgroundColor: '#0f2a1a', alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1 },
  name: { fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink },
  detail: { fontFamily: Fonts.body, fontSize: 12.5, color: Colors.spaceDim, marginTop: 2 },
  body: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 20, color: Colors.spaceDim, marginTop: Spacing.three },
  button: {
    marginTop: Spacing.three,
    height: 50,
    borderRadius: 14,
    backgroundColor: '#1DB954',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: Colors.spaceLine },
  pressed: { opacity: 0.8 },
  buttonText: { fontFamily: Fonts.bodyBold, fontSize: 15, color: '#0b1a10' },
  buttonTextQuiet: { color: Colors.danger },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: Spacing.three, paddingHorizontal: 2 },
  privacyText: { flex: 1, fontFamily: Fonts.body, fontSize: 11.5, color: Colors.spaceDim, lineHeight: 16 },
});
