import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomBar, TAB_SLOTS, type TabKey } from '@/components/nav/bottom-bar';
import { FloatingTabBar, SHELL_TABS, shellBarClearance, type ShellTabKey } from '@/components/v2/shell/floating-tab-bar';
import { UI_V2 } from '@/constants/feature-flags';
import { fetchMyDmThreads } from '@/lib/api/dm';
import { useActiveSession } from '@/lib/active-session-context';
import { useAuth } from '@/lib/auth/auth-context';
import { useClubMode } from '@/lib/club/club-mode';
import { FULL_BLEED_PATHS, setFloatingFooterClearance, setFloatingFooterHeight } from '@/lib/floating-footer';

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
//
// UI_V2 (v4 shell, spec 21 §E): the bar is the FLOATING pill (components/v2/shell/floating-tab-bar)
// and is absolutely positioned. On the five main tabs content runs under it; on every other route a
// spacer of the bar's clearance sits where the in-flow bar used to, so those screens are unchanged.

const TAB_PATHS: Record<string, TabKey> = {
  '/': 'index',
  '/social': 'social',
  '/lock-in': 'lockin',
  '/chat': 'chat',
  '/profile': 'profile',
  // Mock 331: the board has no slot of its own any more — Standings is reached from You, so You lights.
  '/board': 'profile',
};

// v2 / v4 shell (UI_V2, spec 21 §E): Home · Map · [Lock in] · Messages · Profile. Old routes keep
// resolving and light the slot that now owns them — Discover (/social) is reached from Home's
// search, /messages is the old DM list. The Board and Challenges have no slot any more (Board opens
// from Profile and from Lock in), so they keep the slot you came from lit.
const V2_TAB_PATHS: Record<string, ShellTabKey> = {
  '/': 'home',
  '/social': 'home',
  '/map': 'map',
  '/lock-in': 'lockin',
  '/chat': 'messages',
  '/messages': 'messages',
  '/profile': 'profile',
};

/** Don't re-read the DM unread count more often than this on ordinary route changes. */
const DM_UNREAD_MIN_GAP_MS = 20_000;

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
  const [lastTab, setLastTab] = useState<ShellTabKey>('home');
  const messagesUnread = useDmUnreadByRoute(pathname, session?.user.id ?? null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- remembers the last tab across a route change; the pathname is the external system here
    if (onTab) setLastTab(onTab);
  }, [onTab]);

  const usable = Boolean(session) && !needsHandle && !needsConsent && !needsAccountDisabled;
  const shown = usable && !isHidden(pathname);
  // The bar ALWAYS floats (spec 21 §E). On the main tabs (FULL_BLEED_PATHS) content runs to the
  // bottom edge beneath it and pads its scroll by the clearance published here; on every other screen
  // a spacer in normal flow keeps the screen's last row above the bar instead.
  const fullBleed = shown && FULL_BLEED_PATHS.has(pathname);
  const clearance = shellBarClearance(insets.bottom);
  useEffect(() => {
    setFloatingFooterHeight(fullBleed ? clearance : 0);
    setFloatingFooterClearance(shown ? clearance : 0);
  }, [fullBleed, shown, clearance]);
  if (!shown) return null;

  return (
    <>
      {fullBleed ? null : <View style={{ height: clearance }} />}
      <View style={[styles.floating, { height: clearance }]} pointerEvents="box-none">
        <FloatingTabBar
          active={onTab ?? lastTab}
          sessionLive={Boolean(activeSession)}
          bottomInset={insets.bottom}
          messagesUnread={messagesUnread}
          club={Boolean(activeClub)}
          onSelect={(key) => {
            const tab = SHELL_TABS.find((t) => t.key === key);
            if (!tab) return;
            // Club mode: a club doesn't lock in; the centre opens the Broadcast composer (S2 §2).
            if (activeClub && tab.center) {
              router.push('/club/broadcast' as never);
              return;
            }
            // Every slot, the centre Lock in included, is a tab: navigate() back to the one copy,
            // never a second. Post is the top bar's ＋ (ShellTopBar).
            router.navigate(tab.href as never);
          }}
        />
      </View>
    </>
  );
}

/**
 * Unread 1:1 DMs for the Messages slot. The footer lives OUTSIDE every navigator screen, so it can't
 * use useFocusEffect (hooks/use-dm-unread); it re-reads on route changes instead — always when you
 * leave the Messages list or a thread (reading clears unread), otherwise at most every 20s.
 */
function useDmUnreadByRoute(pathname: string, userId: string | null): number {
  const [unread, setUnread] = useState(0);
  const last = useRef<{ at: number; path: string }>({ at: 0, path: '' });

  useEffect(() => {
    if (!userId) return;
    const prev = last.current.path;
    const leftMessages = prev === '/chat' || prev === '/messages' || prev.startsWith('/dm');
    const stale = Date.now() - last.current.at > DM_UNREAD_MIN_GAP_MS;
    last.current.path = pathname;
    if (!leftMessages && !stale) return;
    last.current.at = Date.now();
    let live = true;
    fetchMyDmThreads()
      .then((threads) => {
        if (live) setUnread(threads.reduce((n, t) => n + (t.unread ?? 0), 0));
      })
      .catch(() => {
        // Ambient decoration — a failed count draws no badge rather than an error.
      });
    return () => {
      live = false;
    };
  }, [pathname, userId]);

  return userId ? unread : 0;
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
