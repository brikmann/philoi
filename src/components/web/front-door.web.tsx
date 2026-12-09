import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { type Href, usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { FLAME_ASPECT_RATIO, FlameSvg } from '@/components/flame-icon';
import { NightSky } from '@/components/ui/night-sky';
import { DoorAuth, type DoorParams } from '@/components/web/front-door-auth-web';
import { PhoneDemo } from '@/components/web/phone-demo-web';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';

// THE SIGNED-OUT FRONT DOOR — philoi.app/ for anyone without a session (WEB-2 §3), the instagram.com
// model: the root URL is the app; signed out, it is a page that says what Philoi is and lets you in
// (email + password; no Apple / Google on web). App Review and Google's verification both look for
// exactly this: a description, a way in, and the privacy policy linked from the home page.
//
// It is an OVERLAY, not a route. "/" is the Log tab behind the signed-in guard, and the guard parks a
// signed-out visit on /sign-in; this layer covers that (position: fixed, above the 480px column) and
// owns the address bar while it is up. The router keeps its own state, and iOS / Android never see
// any of it (front-door.tsx renders nothing).
//
// URL = state (§3a): /?mode=signin, /?mode=signin&as=<id>, /?mode=signin&form=1, /?mode=reset, each
// a history entry, so Back walks the sign-in states and never leaves the site.
//
// ?next= — a signed-out visit to any app route (/map, /board, /<handle>) lands here as /?next=/map,
// kept in sessionStorage too (an email confirmation round trip reloads the page) and replayed the
// first time a signed-in session reaches "/" — after the handle / consent gates, so a brand-new
// account finishes onboarding first.

const NEXT_KEY = 'philoi.next';
const APP_STORE_URL = 'https://apps.apple.com/app/id6790697786';
// Not public on Google Play yet (the listing 404s); the badge appears once this is set.
const PLAY_STORE_URL = process.env.EXPO_PUBLIC_PLAY_STORE_URL ?? '';
const WIDE = 900;
const TITLE = 'Philoi: Your Campus Hub';

/** Routes a signed-out visitor sees without the door over them. */
function isPublicPath(path: string) {
  return path.startsWith('/auth/') || path === '/join' || path.startsWith('/join/') || path === '/reset-password';
}

/** Same-origin paths only: "/map", never "//evil.com" or "https://…". */
function safeNext(raw: string | null | undefined): string | undefined {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return undefined;
  return raw;
}

function parseDoor(search: string): DoorParams {
  const q = new URLSearchParams(search);
  const mode = q.get('mode');
  return {
    mode: mode === 'signin' || mode === 'reset' ? mode : undefined,
    as: q.get('as') ?? undefined,
    form: q.get('form') === '1' ? '1' : undefined,
    next: safeNext(q.get('next')),
  };
}

function doorUrl(p: DoorParams): string {
  const q = new URLSearchParams();
  if (p.mode) q.set('mode', p.mode);
  if (p.mode === 'signin' && p.as) q.set('as', p.as);
  if (p.mode === 'signin' && p.form) q.set('form', p.form);
  if (p.next && p.next !== '/') q.set('next', p.next);
  const s = q.toString();
  return s ? `/?${s}` : '/';
}

// Read once, before the router rewrites the URL to /sign-in.
const ENTRY: DoorParams = (() => {
  if (typeof window === 'undefined') return {};
  const url = new URL(window.location.href);
  if (url.pathname === '/' || url.pathname === '/sign-in') return parseDoor(url.search);
  if (isPublicPath(url.pathname)) return {};
  return { next: safeNext(url.pathname + url.search) };
})();

function readStoredNext() {
  try {
    return safeNext(window.sessionStorage.getItem(NEXT_KEY));
  } catch {
    return undefined;
  }
}

function storeNext(next: string | undefined) {
  try {
    if (next) window.sessionStorage.setItem(NEXT_KEY, next);
    else window.sessionStorage.removeItem(NEXT_KEY);
  } catch {
    // Private mode without storage: the visitor just lands on home after sign-in.
  }
}

const fixedFill = { position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 1000 } as unknown as ViewStyle;
/** react-native-web renders a Text with href as a real <a> (crawlable, middle-clickable). */
const link = (href: string, external = false) =>
  (external ? { href, hrefAttrs: { target: '_blank', rel: 'noopener' } } : { href }) as object;

export function SignedOutFrontDoor() {
  const { ready, session } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [params, setParams] = useState<DoorParams>(() => ({ ...ENTRY, next: ENTRY.next ?? readStoredNext() }));

  const show = ready && !session && !isPublicPath(pathname);

  useEffect(() => {
    if (params.next) storeNext(params.next);
  }, [params.next]);

  // The door owns the address bar while it is up. The router underneath keeps writing its own idea
  // of the URL (/sign-in, the guard's parking spot) — sometimes AFTER the door has written its own,
  // and over the very history entry Back will return to. So, while the door is up, the router's
  // history writes are intercepted: anything aimed at /sign-in or "/" keeps the door URL instead.
  // The door's own writes go through History.prototype directly and are never rewritten.
  const paramsRef = useRef(params);
  useEffect(() => {
    paramsRef.current = params;
  }, [params]);

  useEffect(() => {
    if (!show) return;
    const own = window.history;
    const doorTarget = () =>
      // Mid-popstate the location already IS the entry being returned to; keep it as it is.
      window.location.pathname === '/' ? window.location.pathname + window.location.search : doorUrl(paramsRef.current);
    const intercept = (method: 'pushState' | 'replaceState') => {
      const original = History.prototype[method];
      own[method] = function (this: History, state: unknown, unused: string, url?: string | URL | null) {
        const path = url == null ? null : new URL(String(url), window.location.href).pathname;
        const next = path === '/sign-in' || path === '/' ? doorTarget() : url;
        // A router PUSH to its parking spot would only stack a duplicate entry: replace instead.
        const via = path === '/sign-in' ? History.prototype.replaceState : original;
        return via.call(this, state, unused, next);
      };
    };
    intercept('pushState');
    intercept('replaceState');
    const url = doorUrl(paramsRef.current);
    if (window.location.pathname + window.location.search !== url) History.prototype.replaceState.call(own, null, '', url);
    return () => {
      // Back to the prototype's methods: the instance overrides go away.
      delete (own as unknown as Record<string, unknown>).pushState;
      delete (own as unknown as Record<string, unknown>).replaceState;
    };
  }, [show]);

  useEffect(() => {
    if (!show) return;
    const previousTitle = document.title;
    document.title = TITLE;
    return () => {
      document.title = previousTitle;
    };
  }, [show]);

  // Back / Forward between door states: the entry's own URL is the state.
  useEffect(() => {
    if (!show) return;
    const onPop = () => {
      if (window.location.pathname !== '/') return;
      const p = parseDoor(window.location.search);
      paramsRef.current = p;
      setParams(p);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [show]);

  const navigate = useCallback((next: DoorParams, opts?: { replace?: boolean }) => {
    const url = doorUrl(next);
    paramsRef.current = next;
    (opts?.replace ? History.prototype.replaceState : History.prototype.pushState).call(window.history, null, '', url);
    setParams(next);
  }, []);

  // Signed in and home: replay where they were headed, once.
  useEffect(() => {
    if (!session || pathname !== '/') return;
    const next = readStoredNext();
    if (!next) return;
    storeNext(undefined);
    if (next !== '/') router.replace(next as Href);
  }, [session, pathname, router]);

  if (!show) return null;
  return <FrontDoor params={params} navigate={navigate} />;
}

function FrontDoor({ params, navigate }: { params: DoorParams; navigate: (p: DoorParams, o?: { replace?: boolean }) => void }) {
  const { width, height } = useWindowDimensions();
  const wide = width >= WIDE;

  return (
    <View style={[fixedFill, styles.page]}>
      <NightSky width={width} height={height} />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={[styles.hero, wide && styles.heroWide]}>
          {wide && <PhoneDemo />}

          <View style={styles.panel}>
            <View style={styles.lockupBlock}>
              {/* Philoi is the plural of philos, "friend" — not philia, "friendship". */}
              <Text style={[styles.note, !wide && styles.noteNarrow]}>FEE-loy, Greek for &quot;friends&quot;</Text>
              <View style={styles.brand}>
                <FlameSvg width={44 * FLAME_ASPECT_RATIO} height={44} />
                <Text style={styles.wordmark} role="heading" aria-level={1}>
                  Philoi
                </Text>
              </View>
            </View>
            <Text style={styles.tagline}>Lock in and know what&apos;s happening on campus.</Text>

            <DoorAuth params={params} navigate={navigate} />

            <View style={styles.getApp}>
              <Text style={styles.getAppLabel}>Get the app</Text>
              <View style={styles.badges}>
                <Text {...link(APP_STORE_URL, true)} accessibilityLabel="Download on the App Store">
                  <Image source={{ uri: '/badges/app-store.svg' }} style={styles.appStoreBadge} contentFit="contain" />
                </Text>
                {PLAY_STORE_URL ? (
                  <Text {...link(PLAY_STORE_URL, true)} accessibilityLabel="Get it on Google Play">
                    <Image source={{ uri: '/badges/google-play.png' }} style={styles.playBadge} contentFit="contain" />
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
        </View>

        <About wide={wide} />

        <View style={styles.footer}>
          <View style={styles.footerLinks}>
            <Text style={styles.footerLink} {...link('#about')}>
              About
            </Text>
            <Text style={styles.footerLink} {...link('/support.html')}>
              Support
            </Text>
            <Text style={styles.footerLink} {...link('/privacy.html')}>
              Privacy
            </Text>
            <Text style={styles.footerLink} {...link('/terms.html')}>
              Terms
            </Text>
            <Text style={styles.footerLink} {...link('/child-safety.html')}>
              Child safety
            </Text>
            <Text style={styles.footerLink} {...link('/delete-account.html')}>
              Delete account
            </Text>
          </View>
          <Text style={styles.copyright}>© 2026 Philoi</Text>
        </View>
      </ScrollView>
    </View>
  );
}

// What Philoi is, in three lines — the "explains the app" part reviewers look for. Footer "About"
// jumps here (nativeID renders as the element id on web).
const POINTS: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string }[] = [
  { icon: 'flame-outline', title: 'Lock in together', body: 'Start a focus session and see which of your people are locked in right now.' },
  { icon: 'map-outline', title: 'Your campus, live', body: 'The places your friends study, train and hang out, on one map of your school.' },
  { icon: 'people-outline', title: 'Circles, not followers', body: 'Small groups of people you actually know. No public follower counts.' },
];

function About({ wide }: { wide: boolean }) {
  return (
    <View nativeID="about" style={[styles.about, wide && styles.aboutWide]}>
      {POINTS.map((p) => (
        <View key={p.title} style={[styles.point, wide && styles.pointWide]}>
          <Ionicons name={p.icon} size={22} color={Colors.ember} />
          <Text style={styles.pointTitle}>{p.title}</Text>
          <Text style={styles.pointBody}>{p.body}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: Colors.twilight900 },
  scroll: { minHeight: '100%', paddingHorizontal: Spacing.four, paddingTop: Spacing.six, alignItems: 'center' },
  hero: { width: '100%', maxWidth: 420, alignItems: 'center' },
  heroWide: { maxWidth: 900, flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-start', gap: 72 },
  panel: { width: '100%', maxWidth: 400, paddingTop: Spacing.two },
  lockupBlock: { alignSelf: 'flex-start', alignItems: 'center' },
  note: { fontFamily: 'Caveat', fontWeight: '700', fontSize: 24, lineHeight: 28, color: '#FFD166', marginBottom: 2 },
  noteNarrow: { fontSize: 21, lineHeight: 25 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  wordmark: { fontFamily: Fonts.displayHeavy, fontSize: 40, color: Colors.ink, letterSpacing: -0.5 },
  // One line on desktop (WEB-2 §3); it wraps only on a phone-width column.
  tagline: { marginTop: Spacing.three, fontFamily: Fonts.bodySemiBold, fontSize: 17, lineHeight: 24, color: Colors.ink },

  getApp: { marginTop: Spacing.five, gap: Spacing.two },
  getAppLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.spaceDim, letterSpacing: 0.4 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  appStoreBadge: { width: 132, height: 44 },
  playBadge: { width: 149, height: 58 },

  about: { width: '100%', maxWidth: 420, marginTop: 72, gap: Spacing.four },
  aboutWide: { maxWidth: 900, flexDirection: 'row' },
  point: { gap: Spacing.one },
  pointWide: { flex: 1 },
  pointTitle: { marginTop: Spacing.one, fontFamily: Fonts.bodyBold, fontSize: 16, color: Colors.ink },
  pointBody: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 21, color: Colors.spaceDim },

  footer: {
    width: '100%',
    maxWidth: 900,
    marginTop: 64,
    paddingVertical: Spacing.four,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.spaceLine,
    alignItems: 'center',
    gap: Spacing.two,
  },
  footerLinks: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: Spacing.four, rowGap: Spacing.two },
  footerLink: { fontFamily: Fonts.body, fontSize: 13, color: Colors.spaceDim },
  copyright: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceFaint },
});
