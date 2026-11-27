import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

import { NavGlyph } from '@/components/ui/nav-glyph';
import { Colors, Fonts } from '@/constants/theme';
import { fetchPeopleActiveNow, type PeopleActiveNow } from '@/lib/api/home';

// THE LIVE-CAMPUS RAIL (PHILOI_v2_DIRECTION §6 "Log"): story-style circles across the top of the Log —
// a taste of the Map. Each circle is a live spot; tap → the Map.
//
// Until presence (04) gives us real places, a "spot" is what your people are doing right now
// (get_people_active_now, 0290 — friends only, already honouring each person's hide-what-I'm-doing
// setting), grouped by category and tinted with the v2 category colours. When places land, the same
// `RailSpot` shape carries a place name instead of an activity and nothing else here changes.
//
// Never a dead rail: with nobody out it shows the Map circle and a "quiet" line, not a row of zeros.

type Category = 'study' | 'gym' | 'social' | 'food' | 'night';

const CATEGORY_COLOURS: Record<Category, [string, string]> = {
  study: ['#4f9bff', '#7ab8ff'],
  gym: ['#ff7a2f', '#ffb05a'],
  social: ['#b98bff', '#d6b8ff'],
  food: ['#ffd166', '#ffe39a'],
  night: ['#ff5fa2', '#ff9ac6'],
};

export type RailSpot = { key: string; label: string; category: Category; live: number };

function categoryOf(what: string | null): Category {
  const w = (what ?? '').toLowerCase();
  if (/gym|lift|run|cardio|fitness|swim|ride|sport|train/.test(w)) return 'gym';
  if (/eat|food|lunch|coffee|cafe/.test(w)) return 'food';
  if (/stud|read|deep work|writ|class|exam|homework|code|project/.test(w)) return 'study';
  return 'social';
}

export function spotsFromActiveNow(a: PeopleActiveNow | null): RailSpot[] {
  if (!a) return [];
  const byLabel = new Map<string, RailSpot>();
  for (const s of a.sample) {
    if (!s.what) continue; // hidden activity: counted in the total, never placed
    const spot = byLabel.get(s.what) ?? { key: s.what, label: s.what, category: categoryOf(s.what), live: 0 };
    spot.live += 1;
    byLabel.set(s.what, spot);
  }
  return [...byLabel.values()].sort((x, y) => y.live - x.live);
}

const SIZE = 62;

export function LiveRail() {
  const router = useRouter();
  const [active, setActive] = useState<PeopleActiveNow | null>(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      fetchPeopleActiveNow()
        .then((a) => alive && setActive(a))
        .catch(() => alive && setActive(null));
      return () => {
        alive = false;
      };
    }, [])
  );

  const spots = spotsFromActiveNow(active);
  const total = active?.count ?? 0;
  const openMap = (spot?: RailSpot) =>
    router.navigate(spot ? ({ pathname: '/map', params: { category: spot.category } } as never) : ('/map' as never));

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <View style={styles.liveDot} />
        <Text style={styles.kicker}>Live on campus</Text>
        <Text style={styles.headSub}>{total > 0 ? `${total} of your people out now` : 'Quiet right now'}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
        <Pressable style={styles.spot} onPress={() => openMap()} accessibilityRole="button" accessibilityLabel="Open the campus map">
          <View style={[styles.circle, styles.mapCircle]}>
            <NavGlyph name="map" size={24} color={Colors.navEmber2} />
          </View>
          <Text style={styles.label} numberOfLines={1}>
            Map
          </Text>
        </Pressable>
        {spots.map((spot) => {
          const [a, b] = CATEGORY_COLOURS[spot.category];
          return (
            <Pressable
              key={spot.key}
              style={styles.spot}
              onPress={() => openMap(spot)}
              accessibilityRole="button"
              accessibilityLabel={`${spot.label}, ${spot.live} live`}>
              <View style={styles.circleWrap}>
                <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
                  <Defs>
                    <LinearGradient id={`rail-${spot.key}`} x1="0" y1="0" x2="1" y2="1">
                      <Stop offset="0" stopColor={a} />
                      <Stop offset="1" stopColor={b} />
                    </LinearGradient>
                  </Defs>
                  <Circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 1.5} stroke={`url(#rail-${spot.key})`} strokeWidth={2.5} fill="none" />
                </Svg>
                <View style={[styles.circle, { backgroundColor: `${a}22` }]}>
                  <Text style={[styles.count, { color: a }]}>{spot.live}</Text>
                </View>
              </View>
              <Text style={styles.label} numberOfLines={1}>
                {spot.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 4, paddingBottom: 10, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#39D98A' },
  kicker: { fontFamily: Fonts.bodyExtraBold, fontSize: 10.5, letterSpacing: 0.8, textTransform: 'uppercase', color: Colors.spaceDim },
  headSub: { fontFamily: Fonts.body, fontSize: 11.5, color: Colors.spaceFaint, marginLeft: 'auto' },
  rail: { paddingHorizontal: 14, gap: 12 },
  spot: { width: SIZE + 4, alignItems: 'center', gap: 5 },
  circleWrap: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  circle: { width: SIZE - 10, height: SIZE - 10, borderRadius: (SIZE - 10) / 2, alignItems: 'center', justifyContent: 'center' },
  mapCircle: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 1.5,
    borderColor: Colors.spaceLine,
    borderStyle: 'dashed',
    backgroundColor: 'rgba(26,18,48,.5)',
  },
  count: { fontFamily: Fonts.black, fontSize: 18, fontVariant: ['tabular-nums'] },
  label: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: Colors.ink, maxWidth: SIZE + 4 },
});
