import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CindyHeaderFlame } from '@/components/cindy/cindy-header-flame';
import { DrawerButton } from '@/components/nav/app-drawer';
import { Colors, Fonts, Spacing } from '@/constants/theme';

// The header band's exact geometry, exported so anything that needs to sit inside that band
// (Home's pager dots, which overlay it rather than stacking above it) shares one source of
// truth — if these change, the title stays pixel-aligned across all four tabs for free.
export const TAB_HEADER_HEIGHT = 44;
export const TAB_HEADER_PADDING_TOP = Spacing.three;

type TabHeaderProps = {
  title: string;
  /** A small amber flame-tile chip to the left of the title, matching Home's existing look —
   * omit for tabs that don't want it (Leaderboard/Challenges/Profile don't use one today). */
  icon?: keyof typeof Ionicons.glyphMap;
  /** Optional right-aligned content (e.g. Profile's settings/people icons). */
  right?: ReactNode;
  /**
   * Cindy's header flame, on by default (CINDY_SPEC mock 117 — she is reachable from anywhere).
   * There is no opt-out needed for Home: it does not use this component, because its hero flame
   * already is the entry point. The flag exists for a future full-bleed surface where a header
   * flame would collide with the content.
   */
  cindy?: boolean;
  /**
   * The one nav's hamburger, on by default, drawn at the RIGHT edge (the drawer opens from the
   * right). These three screens ARE top-level destinations — with
   * the bottom bar retired (mock 157) there is no other way off them, so the drawer control has to
   * live in their own chrome. Off for a header pushed onto a stack, where the back button already
   * owns that corner.
   */
  menu?: boolean;
  /**
   * A leading back chevron, off by default. These screens are top-level destinations reached from
   * the drawer, so most never want one — but a tab can be PUSHED onto a stack (e.g. a notification
   * tap routing to /(tabs)/challenges), and there the user expects a way back. Shown only when
   * there is actually somewhere to go back to (router.canGoBack()), so it never renders a dead
   * control on the drawer-root case, where the hamburger is the right affordance instead.
   */
  back?: boolean;
};

// One shared header for all four main tabs (Campfires/"Your fire", Leaderboard, Challenges,
// Profile) — same top inset, height, and title type size everywhere, so switching tabs doesn't
// jump the title. Each screen renders only this for its title row; any tab-specific content
// (pill rows, buttons, stats) goes in its own container below, with no additional top padding
// of its own (this component already accounts for it).
export function TabHeader({ title, icon, right, cindy = true, menu = true, back = false }: TabHeaderProps) {
  const router = useRouter();
  const canGoBack = back && router.canGoBack();
  return (
    <View style={styles.header}>
      <View style={styles.left}>
        {canGoBack && (
          <Pressable
            onPress={() => router.back()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Back"
            style={styles.back}>
            <Ionicons name="chevron-back" size={22} color={Colors.ink} />
          </Pressable>
        )}
        {icon && (
          <View style={styles.iconChip}>
            <Ionicons name={icon} size={13} color={Colors.amber} />
          </View>
        )}
        <Text style={styles.title}>{title}</Text>
      </View>
      <View style={styles.right}>
        {right}
        {cindy && <CindyHeaderFlame />}
        {/* FIX-G follow-up (launch integration): the drawer opens from the RIGHT, so its control
            sits on the right edge too — the outermost item, nearest where the panel slides in, and
            in the same corner AppTopBar's Menu already uses. Still hidden when Back is showing: a
            pushed screen offering both read as two ways out, and the hamburger is only right on a
            drawer-root destination. */}
        {menu && !canGoBack && <DrawerButton size={21} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: TAB_HEADER_HEIGHT,
    paddingHorizontal: Spacing.four,
    paddingTop: TAB_HEADER_PADDING_TOP,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexShrink: 1,
  },
  back: {
    marginRight: -Spacing.one,
  },
  iconChip: {
    width: 24,
    height: 24,
    borderRadius: 7,
    backgroundColor: Colors.achieverBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 18,
    color: Colors.ink,
  },
});
