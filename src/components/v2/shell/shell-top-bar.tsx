import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { V2_COMPOSE_HREF } from '@/components/nav/bottom-bar-v2';
import { NavGlyph, type NavGlyphName } from '@/components/ui/nav-glyph';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useNotifications } from '@/hooks/use-notifications';

// THE v4 SHELL TOP BAR (spec 21 §E, MAP_NAV_V4_MOCKS mock 1) — Instagram-style:
//
//   [ ＋ ]        philoi / Title        [ …right ] [ bell• ]
//
//   ＋     opens the composer (/compose) on top of wherever you are.
//   centre the wordmark (Home) or the screen's title, centred on the SCREEN, not between the buttons,
//          so it doesn't drift when a screen adds a right-hand action.
//   bell   Notifications, with an unread dot (no count — the list itself shows what's new).
//
// There is no ☰ here: the drawer's destinations moved to Profile (its ☰ "Settings and more") and the
// bottom bar. Messages left the top bar too — it's a bottom-bar slot now, with its own unread badge.
//
// Transparent: the screen (or a map) shows through. Reusable — any screen can mount it, and the Map
// mounts it over its own floating header. `right` actions sit left of the bell, at most two.

export const SHELL_TOP_BAR_HEIGHT = 52;
const BTN = 34;

export function ShellTopBar({
  title,
  right,
  showPost = true,
  showNotifications = true,
  onBack,
  style,
}: {
  /** Screen title in the centre. Omit for the philoi wordmark (Home). */
  title?: string;
  /** Extra actions, drawn left of the bell. Use <ShellIconButton> for a matching look. */
  right?: ReactNode;
  /** The ＋ (Post) button, top-left. On by default. */
  showPost?: boolean;
  /** The bell, top-right. On by default. */
  showNotifications?: boolean;
  /** A pushed-to screen (the Board, off the bar) gets a back chevron in place of ＋. */
  onBack?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const router = useRouter();
  return (
    <View style={[styles.bar, style]}>
      {/* The centre sits on its own full-width layer so it is centred on the screen whatever the
          two sides hold. pointerEvents none: taps fall through to the buttons. */}
      <View style={styles.centre} pointerEvents="none">
        {title ? (
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        ) : (
          <Text style={styles.wordmark} accessibilityRole="header">
            philoi
          </Text>
        )}
      </View>

      <View style={styles.side}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            hitSlop={6}
            style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            accessibilityRole="button"
            accessibilityLabel="Back">
            <UiGlyph name="back" size={18} color={V2.ink} />
          </Pressable>
        ) : showPost ? (
          <ShellIconButton glyph="plus" label="New post" onPress={() => router.push(V2_COMPOSE_HREF as never)} />
        ) : null}
      </View>

      <View style={[styles.side, styles.sideRight]}>
        {right}
        {showNotifications ? <NotificationsButton /> : null}
      </View>
    </View>
  );
}

/** A round top-bar action in the shell's look. Exported for screens that add their own. */
export function ShellIconButton({
  glyph,
  label,
  onPress,
  dot = false,
  badge,
}: {
  glyph: NavGlyphName;
  label: string;
  onPress: () => void;
  /** A small ember dot, top-right (unread). */
  dot?: boolean;
  /** Overrides the accessibility label suffix, e.g. "3 unread". */
  badge?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge}` : label}>
      <NavGlyph name={glyph} size={20} color={V2.ink} />
      {dot ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

function NotificationsButton() {
  const router = useRouter();
  const { unread, refreshCount } = useNotifications();

  // Refresh on focus: tabs stay mounted (frozen) for the life of the app, so a mount-only read would
  // show this morning's dot all day.
  useFocusEffect(
    useCallback(() => {
      refreshCount();
    }, [refreshCount])
  );

  return (
    <ShellIconButton
      glyph="bell"
      label="Notifications"
      dot={unread > 0}
      badge={unread > 0 ? `${unread} unread` : undefined}
      onPress={() => router.push('/notifications')}
    />
  );
}

const styles = StyleSheet.create({
  bar: {
    height: SHELL_TOP_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  centre: {
    position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    // Room for up to three buttons a side, so a long title truncates before it reaches them.
    paddingHorizontal: 16 + BTN * 3 + 16,
  },
  wordmark: {
    fontFamily: Fonts.black,
    fontSize: 22,
    letterSpacing: 0.5,
    color: V2.ember2,
  },
  title: {
    fontFamily: Fonts.bodyBold,
    fontSize: 18,
    color: V2.ink,
  },
  side: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sideRight: { justifyContent: 'flex-end' },
  btn: {
    width: BTN,
    height: BTN,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPressed: { backgroundColor: 'rgba(255,255,255,0.16)' },
  dot: {
    position: 'absolute',
    top: 5,
    right: 6,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: V2.ember,
    borderWidth: 2,
    borderColor: V2.bg,
  },
});
