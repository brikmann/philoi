import { useRouter } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { FLAME_PATH, FLAME_VIEWBOX } from '@/components/ui/flame-logo';
import { PhiloiIcon } from '@/components/ui/philoi-icon';
import { SPACE_GUTTER, SpaceCard, SpaceHeader, SpaceRow, SpaceSection, SpaceTile } from '@/components/ui/space-kit';
import { Colors, EMBER_GRADIENT, Fonts, Spacing } from '@/constants/theme';
import { useInventory } from '@/hooks/use-inventory';
import { levelFromXp } from '@/lib/economy/forge-pass';

// ── UNLOCKS (economy v2, PHILOI_v2_DIRECTION §10) ──
//
// What /shop becomes once the gacha is retired. Nothing on this screen costs anything and nothing
// on it is random: cosmetics are identity, earned on the Season track or through achievements, or
// part of Philoi+. It is a map of where flair comes from, not a storefront.
//
// What it deliberately does NOT show: an ember balance, prices, boxes for sale, the Forge, the
// Featured direct-buy row, Meme Monday. Earned crates someone already holds are still theirs, so
// they get a single row pointing at the inventory, where those stacks open.

export function UnlocksScreen() {
  const router = useRouter();
  const { owned, boxStacks, pass, loading } = useInventory();
  const level = pass ? levelFromXp(pass.pass_xp).level : 0;
  const waiting = boxStacks.reduce((n, s) => n + s.count, 0);

  return (
    <SafeAreaView edges={['top']} style={styles.safe}>
      <SpaceHeader title="Unlocks" subtitle="Earned, never bought" />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <Svg width={44} height={52} viewBox={`0 0 ${FLAME_VIEWBOX} ${FLAME_VIEWBOX}`}>
            <Defs>
              <LinearGradient id="unlockFlame" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={EMBER_GRADIENT[2]} />
                <Stop offset="1" stopColor={EMBER_GRADIENT[0]} />
              </LinearGradient>
            </Defs>
            <Path d={FLAME_PATH} fill="url(#unlockFlame)" />
          </Svg>
          <Text style={styles.heroTitle}>Your flair is earned</Text>
          <Text style={styles.heroBody}>
            No loot boxes, no currency, no luck. Flames, flares and card themes come from showing up, and from Philoi+ if
            you want to support the fire.
          </Text>
        </View>

        <SpaceSection>Earn it</SpaceSection>
        <SpaceCard style={styles.group}>
          <SpaceRow
            leading={
              <SpaceTile tone="ember">
                <PhiloiIcon name="pass" size={18} color={Colors.navEmber2} />
              </SpaceTile>
            }
            title="Season track"
            sub={loading ? 'Loading your level…' : `Level ${level} · every level is a reward you earned with XP`}
            onPress={() => router.push('/forge-pass')}
          />
          <SpaceRow
            leading={
              <SpaceTile tone="gold">
                <PhiloiIcon name="challenges" size={18} color={Colors.gold} />
              </SpaceTile>
            }
            title="Achievements"
            sub="Titles and medals for what you actually did"
            onPress={() => router.push('/trophy-hall')}
          />
        </SpaceCard>

        <SpaceSection>Yours</SpaceSection>
        <SpaceCard style={styles.group}>
          <SpaceRow
            leading={
              <SpaceTile tone="legend">
                <PhiloiIcon name="inventory" size={18} color={Colors.legend} />
              </SpaceTile>
            }
            title="Your collection"
            sub={loading ? null : `${owned.length} item${owned.length === 1 ? '' : 's'} · everything you own stays yours`}
            onPress={() => router.push('/inventory')}
          />
          {waiting > 0 ? (
            <SpaceRow
              leading={
                <SpaceTile tone="ember">
                  <PhiloiIcon name="shop" size={18} color={Colors.navEmber2} />
                </SpaceTile>
              }
              title={`${waiting} earned crate${waiting === 1 ? '' : 's'} waiting`}
              sub="Rewards you already earned. Open them from your collection."
              onPress={() => router.push('/inventory')}
            />
          ) : null}
        </SpaceCard>

        <SpaceSection>Support the fire</SpaceSection>
        <SpaceCard tone="gold" onPress={() => router.push('/paywall')} accessibilityLabel="Philoi+">
          <Text style={styles.plusTitle}>Philoi+</Text>
          <Text style={styles.plusBody}>Support the fire. Make it yours. Every flame colour, card themes, custom icons and your own analytics.</Text>
          <Text style={styles.fair}>Never pay-to-win: Philoi+ can&apos;t buy rank, hours or reach.</Text>
        </SpaceCard>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { paddingHorizontal: SPACE_GUTTER, paddingBottom: Spacing.six },
  hero: { alignItems: 'center', paddingVertical: Spacing.four, gap: Spacing.two },
  heroTitle: { color: Colors.ink, fontFamily: Fonts.bodyBold, fontSize: 22, marginTop: Spacing.two },
  heroBody: { color: Colors.spaceDim, fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  group: { paddingVertical: Spacing.one, paddingHorizontal: 0 },
  plusTitle: { color: Colors.gold, fontFamily: Fonts.black, fontSize: 20 },
  plusBody: { color: Colors.ink, fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, marginTop: Spacing.one },
  fair: { color: '#7CE0A3', fontFamily: Fonts.bodySemiBold, fontSize: 12, marginTop: Spacing.two },
});
