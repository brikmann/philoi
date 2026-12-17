import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { V2 } from '@/components/identity-v2/tokens';
import { DetailHeaderCard, DetailSection, DetailSwitchRow, PrivacyLine, detailStyles } from '@/components/integrations/detail-kit';
import { NowPlayingCard, SPOTIFY_GREEN, SpotifyLogo } from '@/components/integrations/spotify-attribution';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader } from '@/components/ui/space-kit';
import { Fonts } from '@/constants/theme';
import { useMyNowPlaying } from '@/hooks/use-my-now-playing';
import { useSpotifyConnection } from '@/hooks/use-spotify-connection';
import { getShowNowPlaying, setShowNowPlaying } from '@/lib/api/integrations';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { getLockInMusicOn, setLockInMusicOn } from '@/lib/integration-prefs';

// Settings → Integrations → Spotify (CORE-1 §0 + §E.20, mock 27). Free, like every integration.
// EARLY ACCESS: reachable only in builds that carry SPOTIFY_CLIENT_ID (isSpotifySupported — the hub
// hides the row everywhere else, and production builds don't carry it), and only the accounts on
// Spotify's dev-mode allowlist can connect.
//
// Proof it works: a live "Listening now" card from spotify-now-playing, polled every 30 s ONLY while
// this screen is focused (useMyNowPlaying). Then where it shows:
//   "Share what I'm listening to" (spec 24 #6b) — profiles.show_now_playing, OFF by default (0323;
//     column default false). On: friends see the Spotify ring on your map avatar and "Listening now"
//     on your profile, only while something is playing. Friends-only, block-aware, server-side.
//   "In my lock-ins" — device-local, ON: record the song a lock-in started to (lock_in_music, 0324).
// Spotify attribution (logo + "Play on Spotify") on the card, per Spotify Developer Policy II.4.
export default function SpotifySettingsScreen() {
  const { profile } = useAuth();
  const { connected, accountName, loading, supported, connect, disconnect, refresh } = useSpotifyConnection();
  const [busy, setBusy] = useState(false);
  const [onProfile, setOnProfile] = useState(false);
  const [inLockIns, setInLockIns] = useState(true);
  const userId = profile?.id;

  useFocusEffect(
    useCallback(() => {
      void refresh();
      let live = true;
      getLockInMusicOn().then((v) => live && setInLockIns(v));
      if (userId) getShowNowPlaying(userId).then((v) => live && setOnProfile(v));
      return () => {
        live = false;
      };
    }, [refresh, userId])
  );

  const nowPlaying = useMyNowPlaying(supported && connected);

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

  function onConnectPress() {
    if (connected) {
      Alert.alert('Disconnect Spotify?', 'Your anthem and lock-in music chip stop updating, and saved lock-in songs are deleted.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disconnect', style: 'destructive', onPress: () => void run(disconnect, 'Couldn’t disconnect') },
      ]);
      return;
    }
    void run(connect, 'Couldn’t connect Spotify');
  }

  async function toggleProfile(v: boolean) {
    if (!userId) return;
    setOnProfile(v);
    try {
      await setShowNowPlaying(userId, v);
    } catch (e) {
      setOnProfile(!v);
      Alert.alert('Couldn’t change that', getErrorMessage(e, 'Try again in a moment.'));
    }
  }

  function toggleLockIns(v: boolean) {
    setInLockIns(v);
    void setLockInMusicOn(v);
  }

  const status = !supported
    ? 'Not available on this build'
    : loading
      ? 'Checking…'
      : connected
        ? accountName
          ? `Connected · ${accountName}`
          : 'Connected'
        : 'Not connected';
  const lastCheck = connected && nowPlaying.loaded ? 'Checked just now · every 30 s while this is open' : null;

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Spotify" subtitle="Integrations · early access" />
      <ScrollView contentContainerStyle={detailStyles.body}>
        <DetailHeaderCard
          icon={<SpotifyLogo size={22} />}
          iconBg="#0f2a1a"
          name="Spotify"
          status={status}
          sub={lastCheck}
          on={supported && connected}
          busy={busy || loading}
        />

        {supported && connected ? (
          <>
            <DetailSection>Listening now</DetailSection>
            {nowPlaying.track ? (
              <NowPlayingCard track={nowPlaying.track} label="" />
            ) : (
              <View style={detailStyles.card}>
                <Text style={detailStyles.rowSub}>
                  {nowPlaying.loaded ? 'Nothing playing right now. Start a song and it shows up here.' : 'Checking Spotify…'}
                </Text>
              </View>
            )}

            <DetailSection>Where it shows</DetailSection>
            <View style={detailStyles.card}>
              <DetailSwitchRow
                title="Share what I'm listening to"
                sub="Friends see the song on your map avatar and your profile, with a link to play it on Spotify. Only while it’s playing. Off by default."
                value={onProfile}
                onChange={(v) => void toggleProfile(v)}
              />
              <View style={detailStyles.divider} />
              <DetailSwitchRow
                title="In my lock-ins"
                sub="The song playing when you started, on your session and Done card. Only you see it."
                value={inLockIns}
                onChange={toggleLockIns}
              />
            </View>
          </>
        ) : (
          <Text style={styles.body}>
            Show what you’re listening to on your profile and on your lock-ins. Philoi reads only what’s playing right now.
          </Text>
        )}

        {supported ? (
          <Pressable
            onPress={onConnectPress}
            disabled={busy || loading}
            style={({ pressed }) => [styles.button, connected && styles.buttonQuiet, pressed && styles.pressed]}
            accessibilityRole="button">
            {busy || loading ? (
              <ActivityIndicator color={V2.ink} />
            ) : (
              <Text style={[styles.buttonText, connected && styles.buttonTextQuiet]}>{connected ? 'Disconnect' : 'Connect Spotify'}</Text>
            )}
          </Pressable>
        ) : null}

        <PrivacyLine>
          Philoi checks what’s playing only while the app is open or you’re locked in. It never stores your listening history and never
          sells it.
        </PrivacyLine>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 20, color: V2.dim },
  button: { height: 50, borderRadius: 14, backgroundColor: SPOTIFY_GREEN, alignItems: 'center', justifyContent: 'center' },
  buttonQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: V2.line },
  pressed: { opacity: 0.8 },
  buttonText: { fontFamily: Fonts.bodyBold, fontSize: 15, color: '#0b1a10' },
  buttonTextQuiet: { color: V2.afterglow },
});
