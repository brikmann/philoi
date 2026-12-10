import { Image, Linking, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { V2 } from '@/components/identity-v2/tokens';
import { Fonts } from '@/constants/theme';

// SPOTIFY ATTRIBUTION (CORE-1 §E.20 — "official logo + 'Play on Spotify' deep link on every surface").
//
// Spotify Developer Policy II.4.1 / II.4.2: content Spotify supplies must be attributed with the
// Spotify Marks and carry a link back to it on Spotify. This is a brand mark, not a UI icon, so it
// sits outside icon.tsx the same way the "Powered by Strava" PNG does.
//
// SpotifyLogo draws the Spotify ICON (the green circle with three arcs) from its published vector
// geometry, in Spotify Green #1DB954, never recoloured or stretched. Noah: if Spotify's brand review
// wants the bundled file instead, drop the PNG from developer.spotify.com/documentation/design into
// assets/spotify/ and swap the <Svg> for an <Image>; every surface goes through this one component.

export const SPOTIFY_GREEN = '#1DB954';

const SPOTIFY_ICON_PATH =
  'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z';

export function SpotifyLogo({ size = 16 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityLabel="Spotify">
      <Path d={SPOTIFY_ICON_PATH} fill={SPOTIFY_GREEN} />
    </Svg>
  );
}

/** Opens the track on Spotify (the app when installed — open.spotify.com is a universal link). */
export function openOnSpotify(url: string): void {
  Linking.openURL(url).catch(() => {});
}

/** The required link back: logo + "Play on Spotify". */
export function PlayOnSpotify({ url, style }: { url: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      onPress={() => openOnSpotify(url)}
      hitSlop={8}
      style={({ pressed }) => [styles.play, pressed && styles.pressed, style]}
      accessibilityRole="link"
      accessibilityLabel="Play on Spotify">
      <SpotifyLogo size={13} />
      <Text style={styles.playText}>Play on Spotify</Text>
    </Pressable>
  );
}

export type NowPlayingTrack = { title: string; artist: string | null; url: string; artUrl?: string | null };

/**
 * The "Listening to" card (mocks 27, 28, 33). Pure presentation: the caller decides WHETHER it may
 * show (own: the switch + spotify-now-playing; a friend: §F's RPC, which already applied the friend's
 * switch). Render nothing for null, so the card simply disappears when playback stops.
 */
export function NowPlayingCard({
  track,
  label = 'Listening to',
  style,
}: {
  track: NowPlayingTrack | null;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  if (!track) return null;
  return (
    <View style={[styles.card, style]}>
      <Pressable onPress={() => openOnSpotify(track.url)} style={styles.art} accessibilityRole="link" accessibilityLabel={`${track.title} on Spotify`}>
        {track.artUrl ? <Image source={{ uri: track.artUrl }} style={styles.artImg} /> : <SpotifyLogo size={22} />}
      </Pressable>
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          {label ? `${label} ` : ''}
          {track.title}
        </Text>
        {track.artist ? (
          <Text style={styles.artist} numberOfLines={1}>
            {track.artist}
          </Text>
        ) : null}
        <PlayOnSpotify url={track.url} style={styles.link} />
      </View>
      <Equalizer />
    </View>
  );
}

/** Three still bars: "playing", without an animation loop on a profile screen. */
function Equalizer() {
  return (
    <View style={styles.eq} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.bar, { height: 10 }]} />
      <View style={[styles.bar, { height: 16 }]} />
      <View style={[styles.bar, { height: 7 }]} />
    </View>
  );
}

/** The lock-in music chip (mock 28): "Started to <title>", linking out to Spotify. */
export function LockInMusicChip({ title, url, style }: { title: string; url: string; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      onPress={() => openOnSpotify(url)}
      style={({ pressed }) => [styles.chip, pressed && styles.pressed, style]}
      accessibilityRole="link"
      accessibilityLabel={`Started to ${title}. Play on Spotify`}>
      <SpotifyLogo size={13} />
      <Text style={styles.chipText} numberOfLines={1}>
        Started to <Text style={styles.chipStrong}>{title}</Text>
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.75 },
  play: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start' },
  playText: { fontFamily: Fonts.bodyBold, fontSize: 11.5, color: SPOTIFY_GREEN },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(29,185,84,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(29,185,84,0.25)',
  },
  art: {
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: 'rgba(29,185,84,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artImg: { width: 46, height: 46, borderRadius: 10 },
  text: { flex: 1, minWidth: 0, gap: 1 },
  title: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  artist: { fontFamily: Fonts.body, fontSize: 12.5, color: V2.dim },
  link: { marginTop: 4 },
  eq: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 18 },
  bar: { width: 3, borderRadius: 2, backgroundColor: SPOTIFY_GREEN },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'center',
    maxWidth: '100%',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(29,185,84,0.1)',
  },
  chipText: { flexShrink: 1, fontFamily: Fonts.body, fontSize: 11.5, color: '#C9BFE6' },
  chipStrong: { fontFamily: Fonts.bodyBold, color: V2.ink },
});
