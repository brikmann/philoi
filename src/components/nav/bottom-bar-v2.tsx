import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { NavGlyph, type NavGlyphName } from '@/components/ui/nav-glyph';
import { Colors, Fonts } from '@/constants/theme';

// THE v2 BOTTOM BAR (PHILOI_v2_DIRECTION §5 + design-system "Card & nav"): Log · Map · (+) · Board · Chat.
//
// Behind UI_V2 — components/nav/global-footer.tsx picks this or the v1 BottomBar. Presentational only,
// same contract as v1: the footer decides when it shows, which slot is lit and where a tap goes.
//
// Profile is not a slot any more — it's the avatar in the header (AppTopBar under UI_V2).
// Routes: Log = the (tabs) index (the old Home feed + Agora), Board = (tabs)/leaderboards, Chat =
// (tabs)/chat, Map = (tabs)/map. The center + is never lit; it opens the composer.

export type V2TabKey = 'log' | 'map' | 'board' | 'chat';
export type V2SlotKey = V2TabKey | 'compose';

/** The composer the center + opens. `/agora/compose` until 07's `/compose` lands. */
export const V2_COMPOSE_HREF = '/agora/compose';

export const V2_SLOTS: { key: V2SlotKey; href: string; label: string; glyph: NavGlyphName; center?: boolean }[] = [
  { key: 'log', href: '/', label: 'Log', glyph: 'flame' },
  { key: 'map', href: '/map', label: 'Map', glyph: 'map' },
  { key: 'compose', href: V2_COMPOSE_HREF, label: 'New post', glyph: 'add', center: true },
  { key: 'board', href: '/leaderboards', label: 'Board', glyph: 'board' },
  { key: 'chat', href: '/chat', label: 'Chat', glyph: 'chat' },
];

// Design-system spec: a 50px ember-gradient rounded square (radius 17), raised -16px, with a 5px
// #120B22 ring so it reads as sitting in a notch of the bar.
const PLUS = 50;
const PLUS_RADIUS = 17;
const RING = 5;
const BAR_TOP = '#171029';
const BAR_BOTTOM = '#0e0920';

export function BottomBarV2({
  active,
  sessionLive,
  bottomInset,
  onSelect,
}: {
  active: V2TabKey | null;
  /** A lock-in is running — a green dot on Board (where the lock-in CTA lives in v2). */
  sessionLive: boolean;
  bottomInset: number;
  onSelect: (key: V2SlotKey) => void;
}) {
  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(bottomInset, 10) }]}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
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
            return (
              <Pressable
                key={slot.key}
                onPress={() => onSelect(slot.key)}
                style={styles.slot}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={slot.label}>
                <View style={styles.ring}>
                  <View style={styles.plus}>
                    <Svg width={PLUS} height={PLUS} style={StyleSheet.absoluteFill}>
                      <Defs>
                        <LinearGradient id="v2Plus" x1="0" y1="0" x2="1" y2="1">
                          <Stop offset="0" stopColor={Colors.navEmber} />
                          <Stop offset="1" stopColor={Colors.navEmber2} />
                        </LinearGradient>
                      </Defs>
                      <Rect width={PLUS} height={PLUS} rx={PLUS_RADIUS} fill="url(#v2Plus)" />
                    </Svg>
                    <NavGlyph name="add" size={26} color="#2a1206" />
                  </View>
                </View>
              </Pressable>
            );
          }

          const focused = active === slot.key;
          const live = slot.key === 'board' && sessionLive;
          const tint = focused ? Colors.navEmber2 : Colors.spaceDim;
          return (
            <Pressable
              key={slot.key}
              onPress={() => onSelect(slot.key)}
              style={styles.slot}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={live ? `${slot.label}, lock-in running` : slot.label}>
              <View>
                <NavGlyph name={slot.glyph} size={23} color={tint} />
                {live ? <View style={styles.liveDot} /> : null}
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
