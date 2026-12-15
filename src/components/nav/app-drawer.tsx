import { usePathname, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FeedbackSheet } from '@/components/feedback-sheet';
import { ShareCampfireSheet } from '@/components/nav/share-campfire-sheet';
import { Icon, type IconName } from '@/components/ui/icon';
import { PhiloiIcon, type PhiloiIconName } from '@/components/ui/philoi-icon';
import { CLUBS_ENABLED, UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { campfireUrl } from '@/lib/api/rooms';
import { useAuth } from '@/lib/auth/auth-context';
import { useClubMode } from '@/lib/club/club-mode';

// THE SINGLE NAV (mock 157 option B, drawn per mocks 158/159/161).
//
// Philoi had TWO navigations and they disagreed about what the app contains: a bottom tab bar with
// Home/Leaderboards/Challenges/Profile, and a top-right menu with Campfires/Friends/Inventory/
// Shop/Flame Pass/Settings. Neither one told you the other existed, and a destination's rank in
// the app was decided by which of the two it happened to land in. Mock 157 puts the whole app in
// one grouped drawer: PLAY is the core loop, SOCIAL is the gathering places, REWARDS is the
// economy, and Settings sits apart because it is app config, not a place you go to play.
//
// The cost is real and worth naming: Home/Leaderboards/Challenges/Profile are two taps now
// (open drawer, pick) instead of one, which is exactly the trade-off mock 157's own caption
// flags. What it buys is the whole bottom edge back — the flame and the campfire valley get the
// screen — and one place where every destination is visible at once.

type NavRow = {
  key: string;
  label: string;
  icon: PhiloiIconName;
  /** A bespoke glyph from ui/icon instead of a nav icon (the campfire + help rows). */
  glyph?: IconName;
  route: string;
  /** Paths that light this row up. Defaults to `route`. */
  match?: string[];
  badge?: string;
};


// THE MENU BEHIND ☰ (B1_DECISIONS §3, LAUNCH_REDESIGN_v2 cell 3). Opens from the RIGHT. Header (avatar,
// name, @handle), then YOU, then CAMPFIRE (share / copy your philoi.app link), then Settings and Help
// apart. Friends, invites, rooms and the board live on the tab bar and Chat now.
//
// Achievements is OUT (QA round 1): the Trophy Hall leads with season placements ("#3 of 40") and
// tiered relic ladders, which is rank language the launch retired. Relics stay counted on Profile.
//
// UI_V2 (v4 shell, spec 21 §E): there is no global ☰ any more. This drawer is Profile's "Settings and
// more" menu (the ☰ in Profile's top bar, Instagram's pattern), so it drops the Profile row (you're on
// it) and gains the Board, which left the bottom bar.
const YOU_ROWS: NavRow[] = [
  ...(UI_V2
    ? [{ key: 'board', label: 'Board', icon: 'leaderboards', route: '/board', match: ['/board', '/challenges'] } satisfies NavRow]
    : [{ key: 'profile', label: 'Profile', icon: 'profile', route: '/profile', match: ['/profile', '/edit-profile'] } satisfies NavRow]),
  // Your own analytics (PHILOI_PLUS_SPEC §3). Self only by construction: /patterns has no ?userId=.
  { key: 'patterns', label: 'Your patterns', icon: 'profile', glyph: 'chart', route: '/patterns', match: ['/patterns', '/patterns-story'] },
  // CORE-1 §A: this week's club events + what fits your calendar. Free; no Plus gate. Club events
  // only exist with clubs on, so the row rides CLUBS_ENABLED like the CLUBS group below.
  ...(CLUBS_ENABLED
    ? [{ key: 'events', label: 'Events', icon: 'profile', glyph: 'calendar', route: '/events', match: ['/events', '/event'] } satisfies NavRow]
    : []),
  { key: 'customize', label: 'Customize', icon: 'customize', route: '/loadout', match: ['/loadout', '/inventory', '/cosmetic-gallery'] },
  { key: 'collection', label: 'Collection', icon: 'inventory', route: '/collection' },
  // Mock 3: the PLUS chip marks the row for everyone (it names the tier, it isn't a "you have it" badge).
  { key: 'plus', label: 'Philoi+', icon: 'philoi-plus', route: '/paywall', match: ['/paywall', '/purchase-success', '/plus-success'], badge: 'PLUS' },
];

const SETTINGS_ROW: NavRow = { key: 'settings', label: 'Settings', icon: 'settings', route: '/settings' };
const HELP_ROW: NavRow = { key: 'help', label: 'Help & feedback', icon: 'settings', glyph: 'info', route: '#help' };

const PANEL_WIDTH = 292;
/** LAUNCH_REDESIGN `.mr` — the one resting label colour for every drawer row. */
const ROW_INK = '#C9BFE0';
const OPEN_MS = 220;
const CLOSE_MS = 170;

type NavDrawerValue = { open: () => void; close: () => void };
const NavDrawerContext = createContext<NavDrawerValue>({ open: () => {}, close: () => {} });

/** Opens the one nav from anywhere — a header button, an empty state, a deep link. */
export function useNavDrawer(): NavDrawerValue {
  return useContext(NavDrawerContext);
}

/**
 * Mounted once, above the navigator, in app/_layout.tsx. The drawer renders inside a <Modal>, so
 * it sits over whatever screen is on top regardless of where this provider lives in the tree —
 * which is what lets ONE instance serve every route instead of each screen carrying its own copy
 * of the menu, the way home-chrome's did.
 */
export function NavDrawerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [helping, setHelping] = useState(false);
  const value = useMemo(() => ({ open: () => setOpen(true), close: () => setOpen(false) }), []);

  // Share campfire / Help: close the drawer first, THEN raise the sheet once the drawer's Modal is
  // gone. iOS refuses to present a second Modal over one that is still dismissing.
  const openShare = useCallback(() => {
    setOpen(false);
    setTimeout(() => setSharing(true), CLOSE_MS + 60);
  }, []);
  const openHelp = useCallback(() => {
    setOpen(false);
    setTimeout(() => setHelping(true), CLOSE_MS + 60);
  }, []);

  return (
    <NavDrawerContext.Provider value={value}>
      {children}
      <AppDrawer open={open} onClose={value.close} onShare={openShare} onHelp={openHelp} />
      <ShareCampfireSheet visible={sharing} onClose={() => setSharing(false)} />
      <FeedbackSheet visible={helping} onClose={() => setHelping(false)} />
    </NavDrawerContext.Provider>
  );
}

/**
 * The hamburger. One control, one glyph, every surface that has a header.
 *
 * Rendered at the caller's tint rather than the nav grey: this sits in a header next to a title,
 * not in a list of destinations, so it takes the header's colour.
 */
export function DrawerButton({ color = Colors.ink, size = 22 }: { color?: string; size?: number }) {
  const { open } = useNavDrawer();
  return (
    <Pressable onPress={open} hitSlop={10} accessibilityRole="button" accessibilityLabel="Menu">
      <PhiloiIcon name="menu" size={size} color={color} />
    </Pressable>
  );
}

// The drawer's header: avatar, name, @handle. Tapping it opens your profile.
function DrawerHeader({ onOpen }: { onOpen: () => void }) {
  const { profile } = useAuth();
  if (!profile) return null;
  const name = profile.display_name || 'You';
  return (
    <Pressable style={styles.who} onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${name}, your profile`}>
      {profile.avatar_url ? (
        <Image source={{ uri: profile.avatar_url }} style={styles.whoAvatar} />
      ) : (
        <View style={[styles.whoAvatar, styles.whoAvatarEmpty]}>
          <Text style={styles.whoAvatarText}>{name.slice(0, 1).toUpperCase()}</Text>
        </View>
      )}
      <View style={styles.whoText}>
        <Text style={styles.whoName} numberOfLines={1}>
          {name}
        </Text>
        {profile.handle ? (
          <Text style={styles.whoHandle} numberOfLines={1}>
            @{profile.handle}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function AppDrawer({
  open,
  onClose,
  onShare,
  onHelp,
}: {
  open: boolean;
  onClose: () => void;
  onShare: () => void;
  onHelp: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { profile } = useAuth();
  const url = campfireUrl(profile?.handle);
  const [copied, setCopied] = useState(false);
  // Insets are read HERE, out in the root SafeAreaProvider's tree, and applied as plain padding
  // inside the Modal. A <SafeAreaView> inside the Modal measured against the Modal's own native
  // root on iOS, which resolved top to 0 on alternate presents — "Menu" jumped up under the clock
  // every other open. This value comes from the app root and does not resync per present.
  const insets = useSafeAreaInsets();
  const clubMode = useClubMode();
  // Held mounted through the closing animation — a <Modal> unmounts its children the instant
  // `visible` flips, so animating the panel out means keeping it here a beat longer than `open`.
  const [mounted, setMounted] = useState(open);
  // Mount the instant `open` flips true. This is state adjusted DURING render (React's
  // "storing information from previous renders" pattern), not a setState inside the effect below,
  // which would cost a second commit before the panel could start moving.
  if (open && !mounted) setMounted(true);
  const t = useSharedValue(0);

  useEffect(() => {
    if (open) {
      t.value = withTiming(1, { duration: OPEN_MS, easing: Easing.out(Easing.cubic) });
      return;
    }

    // 🔴 THE UNMOUNT IS A JS TIMER, NOT THE ANIMATION'S COMPLETION CALLBACK.
    //
    // What used to be here:
    //
    //     t.value = withTiming(0, { ... }, (finished) => {
    //       if (finished) runOnJS(setMounted)(false);
    //     });
    //
    // That third argument is a WORKLET — Babel compiles it onto the UI runtime with
    // `{ runOnJS, setMounted }` captured into its `__closure`, which means React's state setter has
    // to be serialised across the runtime boundary and called back 170ms later. It crashed the app
    // outright, every time, on every drawer row:
    //
    //     libworklets.so  jsi.h:2014  Value::getObject(IRuntime&) &&: assertion "isObject()" failed
    //     signal 6 (SIGABRT), thread mqt_v_js, via CallInvoker::invokeAsync
    //
    // A hard SIGABRT, not a JS error — so nothing reached Metro, LogBox, or a red screen; the app
    // simply vanished to the home screen. It took a tombstone off the device to see it at all.
    //
    // `go()` calls onClose() and then router.navigate() in the same tick, so the route tree is
    // already being torn down while that 170ms animation runs. By the time the completion worklet
    // fires and asks the JS runtime for its captured setter, what comes back is not an object, and
    // worklets asserts rather than degrading.
    //
    // The fix is to not cross the boundary at all. Nothing here needs to run on the UI thread: the
    // animation is pure shared-value interpolation that Reanimated drives by itself, and the only
    // JS work is a setState that a plain timer does perfectly well. Fewer moving parts than the
    // version that crashed.
    //
    // The cleanup is load-bearing too, and it is what the old `finished` check was doing: reopen
    // the drawer mid-close and the timer is cancelled, so it cannot unmount a panel that is on its
    // way back in.
    t.value = withTiming(0, { duration: CLOSE_MS, easing: Easing.in(Easing.cubic) });
    const timer = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open, t]);

  // FIX-G: the drawer lives on the RIGHT (LAUNCH_REDESIGN §5), so it slides in from off the right
  // edge, a positive offset that reaches 0 when open.
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: PANEL_WIDTH * (1 - t.value) }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: t.value }));

  const go = useCallback(
    (route: string) => {
      // Close BEFORE navigating: leaving the modal mounted across a route change strands it over
      // the destination on Android — the same bug the old home menu had to guard.
      onClose();
      // navigate(), not push(). A menu is not a "go deeper" gesture: pushing would stack a second
      // Home on top of the Shop you opened from the last drawer visit, and three trips through the
      // menu would leave three back-presses of history that no user built on purpose. navigate()
      // returns to a screen already in the stack and only pushes when there isn't one.
      //
      // Cast for the reason every other route table in this app casts: expo-router's typed routes
      // cannot type destinations held as data.
      router.navigate(route as never);
    },
    [onClose, router]
  );

  if (!mounted) return null;

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        {/* The backdrop is the dismiss target — a drawer with no visible close button needs
            tapping-away to work, and it is the gesture people try first. */}
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, backdropStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        </Animated.View>

        <Animated.View style={[styles.panel, panelStyle]}>
          <View style={[styles.panelInner, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            <View style={styles.head}>
              <Text style={styles.headTitle}>Menu</Text>
              <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close menu">
                <Icon name="close" size={16} color={Colors.textTertiary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
              <DrawerHeader onOpen={() => go('/profile')} />
              <View style={styles.group}>
                <Text style={styles.groupTitle}>YOU</Text>
                {YOU_ROWS.map((row) => (
                  <Row
                    key={row.key}
                    row={row}
                    pathname={pathname}
                    onPress={() => go(row.route)}
                  />
                ))}
              </View>

              {url ? (
                <View style={styles.group}>
                  <Text style={styles.groupTitle}>CAMPFIRE</Text>
                  <Row row={{ key: 'share', label: 'Share campfire', icon: 'share', glyph: 'share', route: '#share' }} pathname={pathname} onPress={onShare} />
                  <Row
                    row={{ key: 'copy', label: copied ? 'Link copied' : 'Copy link', icon: 'share', glyph: 'link', route: '#copy' }}
                    pathname={pathname}
                    onPress={async () => {
                      await Clipboard.setStringAsync(`https://${url}`);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  />
                </View>
              ) : null}

              {CLUBS_ENABLED ? (
                <View style={styles.group}>
                  <Text style={styles.groupTitle}>CLUBS</Text>
                  {/* S2 club mode (EVENTS_AND_CLUBS §2): act as a club you run, or come back to you. */}
                  {clubMode.activeClub ? (
                    <Row
                      row={{ key: 'club-exit', label: 'Switch to you', icon: 'profile', route: '#club-exit' }}
                      pathname={pathname}
                      onPress={() => {
                        void clubMode.exitClubMode();
                        go('/');
                      }}
                    />
                  ) : null}
                  {clubMode.clubs
                    .filter((c) => c.id !== clubMode.activeClub?.id && c.status !== 'revoked')
                    .map((c) => (
                      <Row
                        key={c.id}
                        row={{ key: `club-${c.id}`, label: `Act as ${c.name}`, icon: 'members', route: '#club-act' }}
                        pathname={pathname}
                        onPress={() => {
                          void clubMode.enterClubMode(c.id);
                          go('/');
                        }}
                      />
                    ))}
                  {clubMode.activeClub ? null : (
                    <Row row={{ key: 'club-run', label: 'Run a club', icon: 'members', route: '/club/onboarding' }} pathname={pathname} onPress={() => go('/club/onboarding')} />
                  )}
                </View>
              ) : null}

              <View style={[styles.group, styles.groupSep]}>
                <Row row={SETTINGS_ROW} pathname={pathname} onPress={() => go(SETTINGS_ROW.route)} muted />
                <Row row={HELP_ROW} pathname={pathname} onPress={onHelp} muted />
              </View>
            </ScrollView>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function isActive(row: NavRow, pathname: string): boolean {
  const targets = row.match ?? [row.route];
  return targets.some((target) =>
    target === '/' ? pathname === '/' : pathname === target || pathname.startsWith(target + '/')
  );
}

function Row({
  row,
  pathname,
  onPress,
  muted = false,
}: {
  row: NavRow;
  pathname: string;
  onPress: () => void;
  muted?: boolean;
}) {
  const active = isActive(row, pathname);
  // Mock 159: the screen you are on is filled + Philoi orange, everything else is a grey outline.
  // Style AND colour, so the active row still reads at 21px in a list of eleven. Every resting row
  // (Friends and Invite friends included) takes ONE tint, never a per-row colour.
  const restTint = muted ? Colors.textTertiary : Colors.muted;

  return (
    <Pressable
      style={[styles.row, active && styles.rowActive]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}>
      {/* One fixed icon slot, so every label starts at the same x whichever icon set drew the glyph. */}
      <View style={styles.rowIcon}>
        {row.glyph ? (
          <Icon name={row.glyph} size={19} color={restTint} />
        ) : (
          <PhiloiIcon name={row.icon} size={21} active={active} color={active ? undefined : restTint} />
        )}
      </View>
      <Text style={[styles.rowLabel, muted && styles.rowLabelMuted, active && styles.rowLabelActive]}>
        {row.label}
      </Text>
      {row.badge ? (
        <View style={styles.badge}>
          <Text style={styles.badgeLabel}>{row.badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  who: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingTop: 4, paddingBottom: 14 },
  whoAvatar: { width: 42, height: 42, borderRadius: 21 },
  whoAvatarEmpty: { backgroundColor: Colors.spacePanel2, alignItems: 'center', justifyContent: 'center' },
  whoAvatarText: { fontFamily: Fonts.bodyBold, fontSize: 16, color: Colors.ink },
  whoText: { flex: 1 },
  whoName: { fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink },
  whoHandle: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: '#8A80A8', marginTop: 1 },
  root: {
    flex: 1,
  },
  backdrop: {
    backgroundColor: 'rgba(6,4,10,0.62)',
  },
  // Right-anchored (LAUNCH_REDESIGN `.dr`): left border, rounded inner corners.
  panel: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: PANEL_WIDTH,
    backgroundColor: Colors.spacePanel,
    borderLeftWidth: 1,
    borderLeftColor: Colors.spaceLine,
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 16,
    overflow: 'hidden',
  },
  panelInner: {
    flex: 1,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 8,
  },
  headTitle: {
    fontFamily: Fonts.bodyBold,
    fontSize: 17,
    color: Colors.ink,
  },

  scroll: {
    paddingBottom: Spacing.four,
  },
  group: {
    paddingVertical: 5,
    marginTop: 4,
  },
  // The one rule in the drawer: between the places you go and app config (mock `.sep`).
  groupSep: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    marginTop: 10,
  },
  groupTitle: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10.5,
    letterSpacing: 1.6,
    color: '#6E6490',
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 11,
    paddingHorizontal: 18,
  },
  rowActive: {
    backgroundColor: 'rgba(242,163,60,0.10)',
    borderLeftWidth: 3,
    borderLeftColor: Colors.amber,
    paddingLeft: 15,
  },
  rowIcon: { width: 24, alignItems: 'center', justifyContent: 'center' },
  rowLabel: {
    flex: 1,
    fontFamily: Fonts.bodyBold,
    fontSize: 14,
    // LAUNCH_REDESIGN `.mr`: the standard row colour, the same on every row.
    color: ROW_INK,
  },
  rowLabelActive: {
    color: Colors.ember,
  },
  rowLabelMuted: {
    color: Colors.textTertiary,
  },
  // The "PLUS" chip on Philoi+ (mock `.plus`).
  badge: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: '#FFB05A',
  },
  badgeLabel: {
    fontFamily: Fonts.bodyBold,
    fontSize: 9.5,
    letterSpacing: 1,
    color: '#2a1206',
  },
});
