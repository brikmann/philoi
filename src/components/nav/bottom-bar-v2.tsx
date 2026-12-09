import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { NavGlyph, type NavGlyphName } from '@/components/ui/nav-glyph';
import { Colors, Fonts } from '@/constants/theme';
import { useAfterglowMode } from '@/lib/afterglow-mode';

// THE v2 BOTTOM BAR (FEED_AND_NAV §4): Log · Map · [Lock in] · Board · Chat.
//
// Behind UI_V2 — components/nav/global-footer.tsx picks this or the v1 BottomBar. Presentational only,
// same contract as v1: the footer decides when it shows, which slot is lit and where a tap goes.
//
// The center is LOCK-IN, not Post. Lock-in used to sit under the Board icon and people couldn't find
// it; it's the primary action, so it gets the raised ember button and goes to the one 4-tile picker
// (/lock-in, components/v2/lockin/lockin-picker-v2.tsx). Post is not in the bar at all: it's your own avatar with a + at the head of the Log's
// story rail (components/log/story-rail.tsx), exactly like IG. The Board keeps a slot, demoted from
// the center.
//
// Profile is not a slot — it's the avatar in the header (AppTopBar under UI_V2).
// Routes: Log = the (tabs) index, Map = (tabs)/map, Lock in = (tabs)/lock-in, Board =
// (tabs)/board, Chat = (tabs)/chat. (tabs)/lockin and (tabs)/leaderboards are redirects for old links.

export type V2TabKey = 'log' | 'map' | 'lockin' | 'board' | 'chat';
export type V2SlotKey = V2TabKey;

/** The v2 composer (07). Opened from the story rail's "Post" avatar and empty states — not the bar. */
export const V2_COMPOSE_HREF = '/compose';

/** THE one lock-in start route: the 4-tile picker. Center button + every "Start a lock-in" go here. */
export const V2_LOCKIN_HREF = '/lock-in';

export const V2_SLOTS: { key: V2SlotKey; href: string; label: string; glyph: NavGlyphName; center?: boolean }[] = [
  { key: 'log', href: '/', label: 'Log', glyph: 'home' },
  { key: 'map', href: '/map', label: 'Map', glyph: 'map' },
  { key: 'lockin', href: V2_LOCKIN_HREF, label: 'Lock in', glyph: 'flame', center: true },
  { key: 'board', href: '/board', label: 'Board', glyph: 'board' },
  { key: 'chat', href: '/chat', label: 'Chat', glyph: 'chat' },
];

// Design-system spec: a 50px ember-gradient rounded square (radius 17), raised -16px, with a 5px
// #120B22 ring so it reads as sitting in a notch of the bar.
const PLUS = 50;
const PLUS_RADIUS = 17;
const RING = 5;
const BAR_TOP = '#171029';
/** Club-mode center gradient — legend purple (S2 club accent #B98BFF). */
const CLUB_CENTER = ['#8f5bff', '#b98bff'] as const;
const BAR_BOTTOM = '#0e0920';

export function BottomBarV2({
  active,
  sessionLive,
  bottomInset,
  onSelect,
  club = false,
  floating = false,
}: {
  active: V2TabKey | null;
  /** Club mode (S2): the center reads Broadcast, in club purple, instead of Lock in. */
  club?: boolean;
  /** A lock-in is running — a green dot on the center Lock-in button. */
  sessionLive: boolean;
  bottomInset: number;
  onSelect: (key: V2SlotKey) => void;
  /** Floating over a full-bleed screen (the v2 Map): translucent, so the map reads through it. */
  floating?: boolean;
}) {
  // Afterglow (B1_DECISIONS §7): the bar goes translucent over the root night sky, so the screen and
  // the tab bar are one continuous sky. The gradient stays mounted and just hides, so turning the
  // mode off restores the bar in place.
  const night = useAfterglowMode().on;
  return (
    <View
      style={[
        styles.wrap,
        night && styles.wrapNight,
        floating && styles.wrapFloating,
        { paddingBottom: Math.max(bottomInset, 10) },
      ]}>
      <Svg
        style={[StyleSheet.absoluteFill, (night || floating) && styles.hidden]}
        width="100%"
        height="100%"
        preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="v2Bar" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={BAR_TOP} />
            <Stop offset="1" stopColor={BAR_BOTTOM} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#v2Bar)" />
      </Svg>
      <View style={styles.bar}>
        {V2_SLOTS.map((slot) => {
          if (slot.center) {
            const lit = active === slot.key;
            return (
              <Pressable
                key={slot.key}
                onPress={() => onSelect(slot.key)}
                style={styles.slot}
                hitSlop={6}
                accessibilityRole="tab"
                accessibilityState={{ selected: lit }}
                accessibilityLabel={club ? 'Broadcast an event' : sessionLive ? `${slot.label}, lock-in running` : slot.label}>
                <View style={[styles.ring, night && styles.ringNight, lit && styles.ringLit]}>
                  <View style={styles.plus}>
                    <Svg width={PLUS} height={PLUS} style={StyleSheet.absoluteFill}>
                      <Defs>
                        <LinearGradient id="v2Plus" x1="0" y1="0" x2="1" y2="1">
                          <Stop offset="0" stopColor={club ? CLUB_CENTER[0] : Colors.navEmber} />
                          <Stop offset="1" stopColor={club ? CLUB_CENTER[1] : Colors.navEmber2} />
                        </LinearGradient>
                      </Defs>
                      <Rect width={PLUS} height={PLUS} rx={PLUS_RADIUS} fill="url(#v2Plus)" />
                    </Svg>
                    <NavGlyph name={club ? 'plus' : slot.glyph} size={26} color={club ? '#1a0b33' : '#2a1206'} />
                  </View>
                  {sessionLive && !club ? <View style={[styles.liveDot, styles.liveDotCenter]} /> : null}
                </View>
                <Text style={[styles.label, styles.centerLabel, { color: club ? CLUB_CENTER[1] : lit ? Colors.navEmber2 : Colors.spaceDim }]}>
                  {club ? 'Broadcast' : slot.label}
                </Text>
              </Pressable>
            );
          }

          const focused = active === slot.key;
          const tint = focused ? Colors.navEmber2 : Colors.spaceDim;
          return (
            <Pressable
              key={slot.key}
              onPress={() => onSelect(slot.key)}
              style={styles.slot}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={slot.label}>
              <View>
                <NavGlyph name={slot.glyph} size={23} color={tint} />
              </View>
              <Text style={[styles.label, { color: tint }]}>{slot.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderTopWidth: 1,
    borderTopColor: Colors.spaceLine,
    backgroundColor: BAR_BOTTOM,
  },
  wrapNight: {
    backgroundColor: 'rgba(5,3,12,0.55)',
    borderTopColor: 'rgba(185,170,255,0.12)',
  },
  wrapFloating: {
    backgroundColor: 'rgba(14,9,32,0.78)',
    borderTopColor: 'rgba(185,170,255,0.14)',
  },
  hidden: { opacity: 0 },
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-around',
    paddingTop: 10,
    paddingHorizontal: 14,
  },
  slot: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  label: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10,
  },
  ring: {
    width: PLUS + RING * 2,
    height: PLUS + RING * 2,
    borderRadius: PLUS_RADIUS + RING,
    marginTop: -16 - RING,
    backgroundColor: '#120B22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringLit: { backgroundColor: '#2a1640' },
  ringNight: { backgroundColor: '#0b0718' },
  centerLabel: { marginTop: 2 },
  liveDotCenter: { top: 2, right: 2, borderColor: '#120B22' },
  plus: {
    width: PLUS,
    height: PLUS,
    borderRadius: PLUS_RADIUS,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#ff8c3c',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.8,
    shadowRadius: 10,
    elevation: 12,
  },
  liveDot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#39D98A',
    borderWidth: 2,
    borderColor: BAR_TOP,
  },
});
