import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Alert, AppState, Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { V2 } from '@/components/identity-v2/tokens';
import { openOnSpotify, SPOTIFY_GREEN, SpotifyLogo } from '@/components/integrations/spotify-attribution';
import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { spotifyTrackUrl } from '@/lib/api/integrations';
import {
  forgetPremiumRequired,
  spotifyPlayer,
  wasPremiumRequired,
  type SpotifyControls,
  type SpotifyPlayerAction,
  type SpotifyPlayerResult,
} from '@/lib/api/spotify-player';
import { getErrorMessage } from '@/lib/errors';
import { connectSpotify, isSpotifySupported } from '@/lib/spotify';

// "From your Spotify" on the running lock-in (spec 24 §6a, mock D). Replaces the session-audio
// button: the session plays whatever the member already has on, and this shows it with ⏮ ⏸ ⏭.
//
//   Not connected  -> a "Connect Spotify" row (the same connectSpotify() handshake as Settings).
//   Nothing playing -> hidden (`fallback` renders instead). A track paused FROM HERE stays, so
//                      the play button is still there to resume it.
//   Free account   -> now-playing only: Spotify refuses transport without Premium.
//   Old grant      -> controls drawn disabled with "Reconnect Spotify for controls".
//
// Polls every 30 s, only while the screen is focused AND the app is in the foreground: the
// server allows 120 reads an hour per member (MAX_FETCHES_PER_HOUR), which is exactly this.
// Early access like every Spotify surface: renders nothing in builds without SPOTIFY_CLIENT_ID.

const POLL_MS = 30_000;
const NOTE_MS = 4000;

type Track = { title: string; artist: string | null; artUrl: string | null; trackId: string | null };

type PlayerState = {
  loaded: boolean;
  /** null until the first answer. */
  connected: boolean | null;
  track: Track | null;
  isPlaying: boolean;
  controls: SpotifyControls;
  /** Paused with this player's own button: keep the row so it can be resumed. */
  pausedHere: boolean;
};

const INITIAL: PlayerState = {
  loaded: false,
  connected: null,
  track: null,
  isPlaying: false,
  controls: 'unavailable',
  pausedHere: false,
};

/** Folds one spotify-player answer into the row. Transient failures keep the last good state. */
function merge(prev: PlayerState, r: SpotifyPlayerResult, action: SpotifyPlayerAction): PlayerState {
  const np = r.nowPlaying;
  if (!np) return { ...prev, loaded: true };
  if (!np.connected) {
    // Only these two mean "no grant"; rate_limited / forbidden / error are passing weather.
    if (np.reason === 'not_connected' || np.reason === 'revoked') {
      return { ...INITIAL, loaded: true, connected: false };
    }
    return { ...prev, loaded: true };
  }
  const controls = r.controls;
  if (!np.track) {
    // A failed command's state read can come back empty; that is not "nothing playing".
    if (action !== 'now' && !r.ok) return { ...prev, loaded: true, connected: true, controls };
    return { ...prev, loaded: true, connected: true, track: null, isPlaying: false, pausedHere: false, controls };
  }
  const track: Track = { title: np.track, artist: np.artist, artUrl: np.albumArt, trackId: np.trackId };
  const sameTrack = prev.track?.trackId === track.trackId && prev.track?.title === track.title;
  const pausedHere = np.isPlaying ? false : (action === 'pause' && r.ok) || (prev.pausedHere && sameTrack);
  return { loaded: true, connected: true, track, isPlaying: np.isPlaying, controls, pausedHere };
}

export function SpotifyMiniPlayer({ fallback = null, style }: { fallback?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const supported = isSpotifySupported();
  const [state, setState] = useState<PlayerState>(INITIAL);
  const [premiumRequired, setPremiumRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await spotifyPlayer('now');
    setState((prev) => merge(prev, r, 'now'));
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!supported) return;
      let live = true;
      let timer: ReturnType<typeof setInterval> | null = null;
      const tick = async () => {
        const r = await spotifyPlayer('now');
        if (live) setState((prev) => merge(prev, r, 'now'));
      };
      const start = () => {
        if (timer) return;
        void tick();
        timer = setInterval(() => void tick(), POLL_MS);
      };
      const stop = () => {
        if (timer) clearInterval(timer);
        timer = null;
      };
      void wasPremiumRequired().then((v) => live && setPremiumRequired(v));
      if (AppState.currentState === 'active') start();
      const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
      return () => {
        live = false;
        stop();
        sub.remove();
      };
    }, [supported])
  );

  const flash = useCallback((text: string) => {
    setNote(text);
    setTimeout(() => setNote((n) => (n === text ? null : n)), NOTE_MS);
  }, []);

  const connect = useCallback(async () => {
    try {
      await connectSpotify();
      await forgetPremiumRequired();
      setPremiumRequired(false);
    } catch (e) {
      Alert.alert('Couldn’t connect Spotify', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      // Re-read either way: on Android the redirect route can finish a "cancelled" connect.
      void refresh();
    }
  }, [refresh]);

  const run = useCallback(
    async (action: Exclude<SpotifyPlayerAction, 'now'>) => {
      if (busy) return;
      setBusy(true);
      const before = state;
      if (action === 'play' || action === 'pause') {
        setState((prev) => ({ ...prev, isPlaying: action === 'play', pausedHere: action === 'pause' }));
      }
      const r = await spotifyPlayer(action);
      setState((prev) => {
        const next = merge(prev, r, action);
        // A refused play/pause leaves playback where it was.
        return !r.ok && (action === 'play' || action === 'pause') && !r.nowPlaying?.track
          ? { ...next, isPlaying: before.isPlaying, pausedHere: before.pausedHere }
          : next;
      });
      if (r.controls === 'premium_required') setPremiumRequired(true);
      else if (!r.ok && r.reason === 'no_active_device') flash('Open Spotify on a device to use the controls');
      else if (!r.ok && r.reason !== 'reconnect' && r.reason !== 'restricted') flash('Spotify didn’t respond. Try again.');
      setBusy(false);
    },
    [busy, state, flash]
  );

  if (!supported || !state.loaded) return <>{fallback}</>;

  if (state.connected === false) {
    return (
      <Pressable
        onPress={() => void connect()}
        style={({ pressed }) => [styles.card, pressed && styles.pressed, style]}
        accessibilityRole="button"
        accessibilityLabel="Connect Spotify">
        <View style={[styles.art, styles.artEmpty]}>
          <SpotifyLogo size={22} />
        </View>
        <View style={styles.text}>
          <Text style={styles.eyebrow}>FROM YOUR SPOTIFY</Text>
          <Text style={styles.title}>Connect Spotify</Text>
        </View>
        <Icon name="forward" size={16} color={V2.dim} />
      </Pressable>
    );
  }

  const { track } = state;
  if (!track || !(state.isPlaying || state.pausedHere)) return <>{fallback}</>;

  const showControls = state.controls !== 'unavailable' && state.controls !== 'premium_required' && !premiumRequired;
  const needsReconnect = state.controls === 'reconnect';
  const disabled = busy || needsReconnect;
  const url = track.trackId ? spotifyTrackUrl(track.trackId) : null;

  return (
    <View style={[styles.card, style]}>
      <Pressable
        onPress={url ? () => openOnSpotify(url) : undefined}
        disabled={!url}
        style={[styles.art, !track.artUrl && styles.artEmpty]}
        accessibilityRole="link"
        accessibilityLabel={`${track.title} on Spotify`}>
        {track.artUrl ? <Image source={{ uri: track.artUrl }} style={styles.artImg} /> : <SpotifyLogo size={22} />}
      </Pressable>
      <View style={styles.text}>
        <View style={styles.eyebrowRow}>
          <SpotifyLogo size={11} />
          <Text style={styles.eyebrow}>FROM YOUR SPOTIFY</Text>
        </View>
        <Text style={styles.title} numberOfLines={1}>
          {track.title}
        </Text>
        {needsReconnect ? (
          <Pressable onPress={() => void connect()} hitSlop={6} accessibilityRole="button">
            <Text style={styles.reconnect} numberOfLines={1}>
              Reconnect Spotify for controls
            </Text>
          </Pressable>
        ) : note ? (
          <Text style={styles.sub} numberOfLines={1}>
            {note}
          </Text>
        ) : track.artist ? (
          <Text style={styles.sub} numberOfLines={1}>
            {track.artist}
          </Text>
        ) : null}
      </View>
      {showControls ? (
        <View style={[styles.controls, needsReconnect && styles.controlsOff]}>
          <ControlButton icon="play-skip-back" label="Previous track" disabled={disabled} onPress={() => void run('previous')} />
          <ControlButton
            icon={state.isPlaying ? 'pause' : 'play'}
            label={state.isPlaying ? 'Pause' : 'Play'}
            disabled={disabled}
            onPress={() => void run(state.isPlaying ? 'pause' : 'play')}
          />
          <ControlButton icon="play-skip-forward" label="Next track" disabled={disabled} onPress={() => void run('next')} />
        </View>
      ) : null}
    </View>
  );
}

function ControlButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: 'play-skip-back' | 'play-skip-forward' | 'play' | 'pause';
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => [styles.control, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}>
      <Ionicons name={icon} size={18} color={V2.ink} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    backgroundColor: '#121212',
  },
  pressed: { opacity: 0.7 },
  art: { width: 40, height: 40, borderRadius: 6, overflow: 'hidden' },
  artEmpty: { backgroundColor: 'rgba(29,185,84,0.14)', alignItems: 'center', justifyContent: 'center' },
  artImg: { width: 40, height: 40 },
  text: { flex: 1, minWidth: 0 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  eyebrow: { fontFamily: Fonts.bodyBold, fontSize: 10, letterSpacing: 0.4, color: SPOTIFY_GREEN },
  title: { fontFamily: Fonts.bodyBold, fontSize: 13.5, color: V2.ink },
  sub: { fontFamily: Fonts.body, fontSize: 11.5, color: V2.dim },
  reconnect: { fontFamily: Fonts.bodyBold, fontSize: 11.5, color: SPOTIFY_GREEN },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  controlsOff: { opacity: 0.35 },
  control: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
