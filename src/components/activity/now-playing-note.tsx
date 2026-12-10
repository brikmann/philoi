import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { ActivityDot } from '@/components/activity/activity-dot';
import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useFriendActivityOf } from '@/hooks/use-friend-activity';
import type { FriendActivity, FriendNowPlaying } from '@/lib/api/friend-activity';

// The "listening" note (CORE-1 §F, mocks 34–36). A music note after a friend's name while they are
// playing something on Spotify AND have "Show what I'm listening to" on (0323 gates both server-side
// — `now_playing` is simply null otherwise). Tapping it opens the song sheet (mock 35): art, title,
// artist, "Play on Spotify", and two ways to connect — Message, Lock in together.
//
// The sheet reads the same shared store as the list under it, so it updates when the song changes
// and, when the friend stops, says "{name} stopped listening" and closes itself.
//
// NEVER on the Board or anything ranked (§F 27).

export const SPOTIFY_GREEN = '#1DB954';
const CLOSE_AFTER_STOP_MS = 1800;

/** "Listening to Nights · Frank Ocean" — the sub-line under a friend's name. */
export function listeningLine(np: FriendNowPlaying | null | undefined): string | null {
  if (!np) return null;
  return `Listening to ${np.title}${np.artist ? ` · ${np.artist}` : ''}`;
}

export function NowPlayingNote({
  friendId,
  name,
  avatarUrl,
  activity,
  size = 14,
}: {
  friendId: string;
  name: string;
  avatarUrl?: string | null;
  activity: FriendActivity | undefined;
  size?: number;
}) {
  const [open, setOpen] = useState(false);
  if (!activity?.now_playing && !open) return null;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={10}
        style={styles.note}
        accessibilityRole="button"
        accessibilityLabel={`${name} is listening to ${activity?.now_playing?.title ?? 'music'}. Show the song`}>
        <Icon name="music" size={size} color={SPOTIFY_GREEN} />
      </Pressable>
      {open ? <NowPlayingSheet friendId={friendId} name={name} avatarUrl={avatarUrl ?? null} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function NowPlayingSheet({
  friendId,
  name,
  avatarUrl,
  onClose,
}: {
  friendId: string;
  name: string;
  avatarUrl: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const activity = useFriendActivityOf(friendId);
  const live = activity?.now_playing ?? null;
  // The last song shown, so "stopped listening" still has the card to sit on while it closes.
  const [shown, setShown] = useState<FriendNowPlaying | null>(live);
  // A new song replaces the card (derived during render, React's "adjust state on prop change").
  if (live && (live.title !== shown?.title || live.spotify_url !== shown?.spotify_url || live.art_url !== shown?.art_url)) {
    setShown(live);
  }
  const stopped = !live && shown !== null;
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });


  useEffect(() => {
    if (live) return;
    const t = setTimeout(() => closeRef.current(), shown ? CLOSE_AFTER_STOP_MS : 0);
    return () => clearTimeout(t);
  }, [live, shown]);

  const first = name.split(' ')[0] || name;
  const go = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={styles.sheet}>
          <View style={styles.grabber} />
          <View style={styles.head}>
            <View>
              <MatchAvatar name={name} avatarUrl={avatarUrl} size={34} />
              <ActivityDot online={activity?.online} avatarSize={34} ringColor={V2.cardSolid} />
            </View>
            <Text style={styles.headText} accessibilityLiveRegion="polite">
              {stopped ? `${first} stopped listening` : `${first} is listening to`}
            </Text>
          </View>

          {shown ? (
            <View style={[styles.card, stopped && styles.cardStopped]}>
              {shown.art_url ? <Image source={{ uri: shown.art_url }} style={styles.art} contentFit="cover" /> : <View style={styles.art} />}
              <View style={styles.cardText}>
                <Text style={styles.title} numberOfLines={1}>
                  {shown.title}
                </Text>
                {shown.artist ? (
                  <Text style={styles.artist} numberOfLines={1}>
                    {shown.artist}
                  </Text>
                ) : null}
                {shown.spotify_url && !stopped ? (
                  <Pressable
                    onPress={() => void Linking.openURL(shown.spotify_url!)}
                    hitSlop={8}
                    style={styles.play}
                    accessibilityRole="link"
                    accessibilityLabel="Play on Spotify">
                    <Icon name="play" size={11} color={SPOTIFY_GREEN} />
                    <Text style={styles.playText}>Play on Spotify</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              style={[styles.btn, styles.ghost]}
              onPress={() => go(() => router.push({ pathname: '/dm/[friendId]', params: { friendId } }))}
              accessibilityRole="button">
              <Text style={styles.ghostText} numberOfLines={1}>
                Message {first}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.ember]}
              onPress={() =>
                go(() =>
                  router.push({ pathname: '/dm/[friendId]', params: { friendId, draft: 'Want to lock in together? I can start a room.' } })
                )
              }
              accessibilityRole="button">
              <Text style={styles.emberText}>Lock in together</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  note: { marginLeft: 5, justifyContent: 'center' },
  scrim: { flex: 1, backgroundColor: 'rgba(8,5,18,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: V2.cardSolid,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 34,
    borderTopWidth: 1,
    borderColor: V2.line,
  },
  grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.2)', alignSelf: 'center', marginBottom: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
    padding: 10,
    borderRadius: 14,
    backgroundColor: 'rgba(29,185,84,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(29,185,84,0.25)',
  },
  cardStopped: { opacity: 0.5 },
  art: { width: 52, height: 52, borderRadius: 8, backgroundColor: V2.line },
  cardText: { flex: 1 },
  title: { fontFamily: Fonts.bodyBold, fontSize: 13.5, color: V2.ink },
  artist: { fontFamily: Fonts.body, fontSize: 11.5, color: '#C9BFE6', marginTop: 1 },
  play: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, alignSelf: 'flex-start' },
  playText: { fontFamily: Fonts.bodyBold, fontSize: 11, color: SPOTIFY_GREEN },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  btn: { flex: 1, paddingVertical: 11, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  ghost: { borderWidth: 1, borderColor: V2.line, backgroundColor: 'rgba(255,255,255,0.04)' },
  ghostText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  ember: { backgroundColor: V2.ember },
  emberText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ctaInk },
});
