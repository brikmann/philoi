import { usePathname, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomBar, TAB_SLOTS, type TabKey } from '@/components/nav/bottom-bar';
import { BottomBarV2, V2_SLOTS, type V2TabKey } from '@/components/nav/bottom-bar-v2';
import { UI_V2 } from '@/constants/feature-flags';
import { useActiveSession } from '@/lib/active-session-context';
import { useAuth } from '@/lib/auth/auth-context';
import { useClubMode } from '@/lib/club/club-mode';
import { FULL_BLEED_PATHS, setFloatingFooterHeight } from '@/lib/floating-footer';

// THE FOOTER THAT NEVER GOES AWAY (ui_pass2 §2).
//
// The tab navigator's own bar only exists inside (tabs), so every drawer destination — Shop, Forge,
// Campfires, Settings — was pushed onto the root Stack ABOVE it and lost the bar: a dead end with no
// way to Home but back, back, back. So the bar is mounted ONCE, here, under the whole navigator (the
// root layout gives the navigator flex:1 and this sits after it in normal flow, so every screen lays
// out above it rather than underneath it). The (tabs) navigator's own bar is switched off; this is
// the only one, on tabs and drawer screens alike, so it never jumps when you cross between them.
//
// Lit slot: the tab you're on, or — on a drawer screen — the tab you came from, so "where am I"
// stays answered. A tap navigates to that tab, which pops any drawer screens above (tabs) first.
//
// Hidden where a bar would be wrong: the immersive lock-in, the first-run gates, OAuth returns,
// chat threads (their composer owns the bottom edge), and every modal / full-screen flow.

const TAB_PATHS: Record<string, TabKey> = {
  '/': 'index',
  '/social': 'social',
  '/lock-in': 'lockin',
  '/chat': 'chat',
  '/profile': 'profile',
  // Mock 331: the board has no slot of its own any more — Standings is reached from You, so You lights.
  '/board': 'profile',
};

// v2 (UI_V2, FEED_AND_NAV §4): Log · Map · [Lock in] · Board · Chat. Old routes keep resolving and
// light the slot that now owns them — the Agora (/social) is part of the Log, Challenges sit under
// Board, the lock-in picker lights the center. /profile lights nothing of its own (it's the header
// avatar now), so no slot lights there (V2_UNLIT_PATHS).
const V2_TAB_PATHS: Record<string, V2TabKey> = {
  '/': 'log',
  '/social': 'log',
  '/map': 'map',
  '/board': 'board',
  '/lock-in': 'lockin',
  '/challenges': 'board',
  '/chat': 'chat',
};

// Screens that are no tab's child, so no slot lights (audit A): your own profile is the header
// avatar's, and lighting the tab you came from (Map, say) read as "you're on the Map".
const V2_UNLIT_PATHS = new Set(['/profile']);

/** Path prefixes with no footer. Matched as `path === p || path.startsWith(p + '/')`. */
const HIDDEN: string[] = [
  // immersive / full-screen
  '/shop/open',
  '/purchase-success',
  '/paywall',
  '/cindy-voice',
  // first run + gates + auth returns
  '/sign-in',
  '/setup-handle',
  '/account-disabled',
  '/tutorial',
  '/house/claim',
  '/join',
  '/auth',
  '/strava-auth',
  '/gcal-auth',
  // chat threads — the composer owns the bottom edge
  '/dm',
  '/forest-chat',
  '/cindy',
  // modals
  '/goal',
  '/group/create',
  '/challenge/create',
  '/challenge-change',
  '/milestone/new',
  '/agora/compose',
  // the v2 composer (FIX-A). A live bar under the sheet let a tap on its (+) push a second composer
  // and a tap on Log drop you out of the one you were writing.
  '/compose',
  '/forest/create',
  '/activity',
  '/edit-profile',
  '/report',
  // v2 reveals — full-bleed night scenes
  '/afterglow',
];

const MODAL_SUFFIXES = ['/edit', '/invite'];

function isHidden(path: string): boolean {
  // Everything under /lock-in/ (the running session, a past session) is immersive; /lock-in itself is
  // the hub tab and keeps the bar.
  if (path.startsWith('/lock-in/')) return true;
  if (HIDDEN.some((p) => path === p || path.startsWith(p + '/'))) return true;
  // group/[id]/edit, group/[id]/invite and inventory/[itemId] are modals.
  if (path.startsWith('/group/') && MODAL_SUFFIXES.some((s) => path.endsWith(s))) return true;
  if (path.startsWith('/inventory/')) return true;
  return false;
}

export function GlobalFooter() {
  return UI_V2 ? <GlobalFooterV2 /> : <GlobalFooterV1 />;
}

function GlobalFooterV2() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { session, needsHandle, needsConsent, needsAccountDisabled } = useAuth();
  const { session: activeSession } = useActiveSession();
  const { activeClub } = useClubMode();
  const onTab = V2_TAB_PATHS[pathname] ?? null;
  const [lastTab, setLastTab] = useState<V2TabKey>('log');

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remembers the last tab across a route change; the pathname is the external system here
    if (onTab) setLastTab(onTab);
  }, [onTab]);

  const usable = Boolean(session) && !needsHandle && !needsConsent && !needsAccountDisabled;
  const shown = usable && !isHidden(pathname);
  // Full-bleed routes (the v2 Map): the bar floats OVER the screen instead of sitting under it, so
  // the map runs to the bottom edge behind it. The screen insets its own controls by the height
  // published here (lib/floating-footer).
  const floating = shown && FULL_BLEED_PATHS.has(pathname);
  useEffect(() => {
    if (!floating) setFloatingFooterHeight(0);
  }, [floating]);
  if (!shown) return null;

  const bar = (
    <BottomBarV2
      active={onTab ?? (V2_UNLIT_PATHS.has(pathname) ? null : lastTab)}
      sessionLive={Boolean(activeSession)}
      bottomInset={insets.bottom}
      club={Boolean(activeClub)}
      floating={floating}
      onSelect={(key) => {
        const slot = V2_SLOTS.find((s) => s.key === key);
        if (!slot) return;
        // Club mode: a club doesn't lock in; the center opens the Broadcast composer (S2 §2).
        if (activeClub && slot.center) {
          router.push('/club/broadcast' as never);
          return;
        }
        // Every slot, the center Lock-in included, is a tab: navigate() back to the one copy, never
        // a second. Post is not here (FEED_AND_NAV §4) — it's the story rail's own-avatar "+".
        router.navigate(slot.href as never);
      }}
    />
  );
  if (!floating) return bar;
  return (
    <View
      style={styles.floating}
      pointerEvents="box-none"
      onLayout={(e) => setFloatingFooterHeight(e.nativeEvent.layout.height)}>
      {bar}
    </View>
  );
}

const styles = StyleSheet.create({
  floating: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});

function GlobalFooterV1() {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { session, needsHandle, needsConsent, needsAccountDisabled } = useAuth();
  const { session: activeSession } = useActiveSession();
  const onTab = TAB_PATHS[pathname] ?? null;
  // The unread-DM badge moved to Home's ✉ (ShareSpot §2) along with Chat's slot.
  const [lastTab, setLastTab] = useState<TabKey>('index');

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remembers the last tab across a route change; the pathname is the external system here
    if (onTab) setLastTab(onTab);
  }, [onTab]);

  const usable = Boolean(session) && !needsHandle && !needsConsent && !needsAccountDisabled;

  if (!usable || isHidden(pathname)) return null;

  return (
    <BottomBar
      active={onTab ?? lastTab}
      sessionLive={Boolean(activeSession)}
      bottomInset={insets.bottom}
      onSelect={(key) => {
        const slot = TAB_SLOTS.find((s) => s.key === key);
        if (!slot) return;
        // Post opens the composer modal on top of wherever you are (mock 346: one tap from every screen).
        if (key === 'post') {
          router.push(slot.href as never);
          return;
        }
        // navigate(), not push(): back to the (tabs) screen already in the stack, never a second copy.
        router.navigate(slot.href as never);
      }}
    />
  );
}
