import { memo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/ui/icon';
import { V2, type PlaceCategory } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import type { PlaceTile } from '@/lib/api/place-feed';

// THE PLACE TILES (21_FIX_map_nav_v4 §E2): the Home stories row in Places mode.
//
// Rounded squares in the category colour, labelled with the short name ("Library", "AC"). Order is
// the server's (posts in the last 24 h, then busiest). Tap = filter the feed to that place (the
// selected tile gets a ring); tap it again = clear. A green dot = live right now.
//
// The four UI groups (same as the Map's filters): Campus = study + social, Food, Gym, Nightlife.
// Colours match the V4 map pins (MAP_NAV_V4_MOCKS: .uni/.food/.gym/.night).

export type PlaceGroup = 'campus' | 'food' | 'gym' | 'nightlife';

export const PLACE_GROUP_OF: Record<PlaceCategory, PlaceGroup> = {
  study: 'campus',
  social: 'campus',
  food: 'food',
  gym: 'gym',
  night: 'nightlife',
};

export const PLACE_GROUP_COLOR: Record<PlaceGroup, string> = {
  campus: '#6a4cff',
  food: '#ff8a3d',
  gym: '#1aa3a3',
  nightlife: '#e0368f',
};

const GROUP_ICON: Record<PlaceGroup, IconName> = {
  campus: 'campus',
  food: 'flame',
  gym: 'gym',
  nightlife: 'moon',
};

const SIZE = 60;

export function placeColor(category: PlaceCategory): string {
  return PLACE_GROUP_COLOR[PLACE_GROUP_OF[category] ?? 'campus'];
}

export const PlaceTiles = memo(function PlaceTiles({
  tiles,
  selectedId,
  onSelect,
}: {
  tiles: PlaceTile[] | null;
  selectedId: string | null;
  onSelect: (tile: PlaceTile) => void;
}) {
  if (tiles === null) {
    return (
      <View style={[styles.rail, styles.loading]}>
        <ActivityIndicator color={V2.dim} />
      </View>
    );
  }
  if (tiles.length === 0) {
    return (
      <View style={[styles.rail, styles.loading]}>
        <Text style={styles.none}>No campus spots here yet.</Text>
      </View>
    );
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
      {tiles.map((t) => {
        const group = PLACE_GROUP_OF[t.category] ?? 'campus';
        const color = PLACE_GROUP_COLOR[group];
        const on = t.place_id === selectedId;
        const live = t.level !== 'quiet';
        return (
          <Pressable
            key={t.place_id}
            style={styles.item}
            onPress={() => onSelect(t)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${t.name}${live ? ', live now' : ''}`}
            accessibilityHint={on ? 'Shows the whole feed again' : `Shows only posts from ${t.short_label}`}>
            <View style={[styles.ring, on && { borderColor: V2.ink }]}>
              <View style={[styles.square, { backgroundColor: color }]}>
                <Icon name={GROUP_ICON[group]} size={24} color="#ffffff" />
              </View>
              {live ? <View style={styles.liveDot} /> : null}
            </View>
            <Text style={[styles.label, on && styles.labelOn]} numberOfLines={1}>
              {t.short_label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  // Same footprint as the story rail (tile + label), so the swap doesn't move the feed.
  rail: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 12, gap: 12 },
  loading: { height: 4 + SIZE + 5 + 15 + 12, alignItems: 'center', justifyContent: 'center' },
  none: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim },
  item: { width: SIZE + 4, alignItems: 'center', gap: 5 },
  ring: {
    width: SIZE,
    height: SIZE,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  square: { width: SIZE - 8, height: SIZE - 8, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  liveDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: '#39D98A',
    borderWidth: 2,
    borderColor: V2.bg,
  },
  label: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: V2.ink, maxWidth: SIZE + 4 },
  labelOn: { fontFamily: Fonts.bodyBold },
});
