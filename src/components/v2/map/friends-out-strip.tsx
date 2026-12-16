import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';

import { MAP_CHROME } from './map-style';
import { stripLabel, type MapFriend } from './map-friends';

// "Friends out now · 3" (spec 23 §3): a row of faces above the nav bar, one word under each ("Library",
// "AC", "Live"). Live first, then the most recent check-in (sortFriendsOut, done by the caller). Tap a
// face → the map pans to them and their card opens; long-press → mute their arrival alerts. While the
// map is being dragged it shrinks to one pill and comes back when the map settles.

const LIVE = '#35d07f';

export function FriendsOutStrip({
  friends,
  collapsed,
  onPress,
  onLongPress,
}: {
  friends: MapFriend[];
  collapsed: boolean;
  onPress: (f: MapFriend) => void;
  onLongPress: (f: MapFriend) => void;
}) {
  if (friends.length === 0) return null;
  const title = `Friends out now · ${friends.length}`;

  if (collapsed) {
    return (
      <View style={styles.pill} accessibilityRole="text">
        <View style={styles.pillDot} />
        <Text style={styles.pillText}>{title}</Text>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>{title}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} keyboardShouldPersistTaps="handled">
        {friends.map((f) => {
          const label = stripLabel(f);
          return (
            <Pressable
              key={f.userId}
              onPress={() => onPress(f)}
              onLongPress={() => onLongPress(f)}
              style={styles.face}
              accessibilityRole="button"
              accessibilityLabel={`${f.name}, ${label === 'Live' ? 'live' : `at ${f.place?.name ?? label}`}`}
              accessibilityHint="Shows them on the map. Long-press to mute arrival alerts.">
              <View style={[styles.ring, f.live ? styles.ringLive : null]}>
                <MatchAvatar name={f.name} avatarUrl={f.avatarUrl} size={40} />
              </View>
              <Text style={[styles.label, f.live ? styles.labelLive : null]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 16,
    backgroundColor: MAP_CHROME.bg,
    borderWidth: 1,
    borderColor: MAP_CHROME.border,
    paddingTop: 8,
    paddingBottom: 6,
  },
  title: { color: MAP_CHROME.ink, fontSize: 12, fontWeight: '800', paddingHorizontal: 12, marginBottom: 6 },
  row: { paddingHorizontal: 8, gap: 4 },
  face: { width: 58, alignItems: 'center', gap: 3 },
  ring: { borderRadius: 24, borderWidth: 2, borderColor: 'transparent', padding: 1 },
  ringLive: { borderColor: LIVE },
  label: { color: MAP_CHROME.dim, fontSize: 10.5, fontWeight: '700', maxWidth: 56 },
  labelLive: { color: LIVE },
  pill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: MAP_CHROME.bg,
    borderWidth: 1,
    borderColor: MAP_CHROME.border,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  pillDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: LIVE },
  pillText: { color: MAP_CHROME.ink, fontSize: 12, fontWeight: '800' },
});
