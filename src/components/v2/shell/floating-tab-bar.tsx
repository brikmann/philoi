import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { NavGlyph, type NavGlyphName } from '@/components/ui/nav-glyph';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';

// THE v4 FLOATING BOTTOM BAR (spec 21 §E, MAP_NAV_V4_MOCKS mock 1):
//
//   Home · Map · [ Lock in ] · Messages · Profile
//
// A rounded pill that floats over the content: 12px side insets, 31px radius, translucent with a
// hairline border, 14px above the home indicator. Content runs full-bleed underneath it; screens
// pad their scroll content with useFloatingFooterHeight() (lib/floating-footer).
//
// Blur: no expo-blur in this app (and no new native deps), so on iOS 26+ the background is the
// system Liquid Glass (expo-glass-effect, in every native build since the first commit); everywhere
// else it is a translucent fill dark enough to read over a feed.
//
// Presentational only. components/nav/global-footer.tsx decides when it shows, which slot is lit,
// where a tap goes and where it sits.

export type ShellTabKey = 'home' | 'map' | 'lockin' | 'messages' | 'profile';

export const SHELL_TABS: { key: ShellTabKey; href: string; label: string; glyph: NavGlyphName; center?: boolean }[] = [
  { key: 'home', href: '/', label: 'Home', glyph: 'home' },
  { key: 'map', href: '/map', label: 'Map', glyph: 'map' },
  { key: 'lockin', href: '/lock-in', label: 'Lock in', glyph: 'flame', center: true },
  { key: 'messages', href: '/chat', label: 'Messages', glyph: 'chat' },
  { key: 'profile', href: '/profile', label: 'Profile', glyph: 'person' },
];

/** The pill's own height. */
export const SHELL_BAR_HEIGHT = 62;
const SIDE_INSET = 12;
const RADIUS = 31;
const GAP_ABOVE_INDICATOR = 14;
/** The home indicator's pill lives in the bottom ~20px of the safe-area inset. */
const INDICATOR_ZONE = 20;
const LOCK = 52;
const LOCK_RAISE = 22;
const CLUB_CENTER = ['#8f5bff', '#b98bff'] as const;

/** Distance from the screen's bottom edge to the bar's bottom edge. */
export function shellBarBottom(bottomInset: number): number {
  return Math.max(bottomInset - INDICATOR_ZONE, 0) + GAP_ABOVE_INDICATOR;
}

/** Distance from the screen's bottom edge to the bar's TOP edge — what content must clear. */
export function shellBarClearance(bottomInset: number): number {
  return shellBarBottom(bottomInset) + SHELL_BAR_HEIGHT;
}

// Read once: the OS doesn't change under a running app.
const GLASS = Platform.OS === 'ios' && safeGlassAvailable();

function safeGlassAvailable(): boolean {
  try {
    return isLiquidGlassAvailable();
  } catch {
    return false;
  }
}

export function FloatingTabBar({
  active,
  bottomInset,
  onSelect,
  sessionLive,
  messagesUnread = 0,
  club = false,
}: {
  active: ShellTabKey | null;
  bottomInset: number;
  onSelect: (key: ShellTabKey) => void;
  /** A lock-in is running — a green dot on the centre button. */
  sessionLive: boolean;
  /** Unread 1:1 DMs — a count badge on Messages. */
  messagesUnread?: number;
  /** Club mode (S2): the centre reads Broadcast, in club purple. */
  club?: boolean;
}) {
  return (
    <View style={[styles.bar, { bottom: shellBarBottom(bottomInset) }]} accessibilityRole="tablist">
      {GLASS ? (
        <GlassView style={styles.fill} glassEffectStyle="regular" tintColor="rgba(18,15,28,0.55)" />
      ) : (
        <View style={[styles.fill, styles.fillPlain]} />
      )}
      {SHELL_TABS.map((tab) => {
        const lit = active === tab.key;
        if (tab.center) {
          return (
            <Pressable
              key={tab.key}
              onPress={() => onSelect(tab.key)}
              style={styles.slot}
              hitSlop={6}
              accessibilityRole="tab"
              accessibilityState={{ selected: lit }}
              accessibilityLabel={club ? 'Broadcast an event' : sessionLive ? `${tab.label}, lock-in running` : tab.label}>
              <View style={[styles.lock, lit && styles.lockLit]}>
                <Svg width={LOCK} height={LOCK} style={StyleSheet.absoluteFill}>
                  <Defs>
                    <LinearGradient id="shellLock" x1="0.2" y1="0" x2="0.9" y2="1">
                      <Stop offset="0" stopColor={club ? CLUB_CENTER[0] : '#ffb36b'} />
                      <Stop offset="0.6" stopColor={club ? CLUB_CENTER[1] : '#ff5a1f'} />
                      <Stop offset="1" stopColor={club ? CLUB_CENTER[1] : '#b8320a'} />
                    </LinearGradient>
                  </Defs>
                  <Rect width={LOCK} height={LOCK} rx={LOCK / 2} fill="url(#shellLock)" />
                </Svg>
                <NavGlyph name={club ? 'plus' : tab.glyph} size={24} color="#fff" />
                {sessionLive && !club ? <View style={styles.liveDot} /> : null}
              </View>
            </Pressable>
          );
        }
        const tint = lit ? V2.ink : V2.dim;
        const badge = tab.key === 'messages' ? messagesUnread : 0;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onSelect(tab.key)}
            style={styles.slot}
            accessibilityRole="tab"
            accessibilityState={{ selected: lit }}
            accessibilityLabel={badge > 0 ? `${tab.label}, ${badge} unread` : tab.label}>
            <View>
              <NavGlyph name={tab.glyph} size={22} color={lit ? V2.ember2 : tint} />
              {badge > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.label, { color: tint }]} numberOfLines={1}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: SIDE_INSET,
    right: SIDE_INSET,
    height: SHELL_BAR_HEIGHT,
    borderRadius: RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 15,
    elevation: 14,
  },
  // The background sits on its own clipped layer so the raised centre button can overflow the pill.
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: RADIUS, overflow: 'hidden' },
  fillPlain: { backgroundColor: 'rgba(18,15,28,0.9)' },
  slot: {
    flex: 1,
    height: SHELL_BAR_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  label: { fontFamily: Fonts.bodyBold, fontSize: 9.5 },
  lock: {
    width: LOCK,
    height: LOCK,
    borderRadius: LOCK / 2,
    marginTop: -LOCK_RAISE,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#ff5a1f',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.55,
    shadowRadius: 9,
    elevation: 10,
  },
  lockLit: { borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)' },
  liveDot: {
    position: 'absolute',
    top: 1,
    right: 1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#39D98A',
    borderWidth: 2,
    borderColor: V2.bg,
  },
  badge: {
    position: 'absolute',
    top: -5,
    right: -9,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: Fonts.black, fontSize: 9, color: '#1A1030' },
});
