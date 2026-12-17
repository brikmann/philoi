// Web only: makes Alert.alert real (react-native-web's is a no-op). No-op on native.
import '@/lib/web/alert-polyfill';
import { useFonts as useInterFonts, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_900Black } from '@expo-google-fonts/inter';
import { DefaultTheme, Stack, ThemeProvider, usePathname, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { enableFreeze } from 'react-native-screens';
import { PostHogProvider } from 'posthog-react-native';

import { ChallengeSettlementWatcher } from '@/components/challenge-settlement-watcher';
import { CoachMarkHost } from '@/components/coach-mark';
import { GoalCompletionWatcher } from '@/components/goal-completion-watcher';
import { GoalRevealWatcher } from '@/components/goal-reveal-watcher';
import { RewardRevealHost } from '@/components/economy/reward-reveal';
import { EntitlementReconciler } from '@/components/economy/entitlement-reconciler';
import { LoadoutSync } from '@/components/economy/loadout-sync';
import { FocusNudgeSync } from '@/components/focus-nudge-sync';
import { LiveActivitySync } from '@/components/live-activity-sync';
import { HonestTimeSync } from '@/components/timelapse/honest-time-sync';
import { PresenceHeartbeat } from '@/components/presence-heartbeat';
import { NavDrawerProvider } from '@/components/nav/app-drawer';
import { GlobalFooter } from '@/components/nav/global-footer';
import { ScreenBackground } from '@/components/ui/screen-background';
import { OfflineBanner } from '@/components/offline-banner';
import { RankUpWatcher } from '@/components/rank-up-watcher';
import { CLUBS_ENABLED, ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { RelicUnlockWatcher } from '@/components/relic-unlock-watcher';
import { CindyHeaderFlame } from '@/components/cindy/cindy-header-flame';
import { SignedOutFrontDoor } from '@/components/web/front-door';
import { WebShell } from '@/components/web/web-shell';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useHasAnyCircle } from '@/hooks/use-has-any-circle';
import { ActiveSessionProvider } from '@/lib/active-session-context';
import { AfterglowModeProvider } from '@/lib/afterglow-mode';
import { AuthProvider, useAuth } from '@/lib/auth/auth-context';
import { ClubModeProvider } from '@/lib/club/club-mode';
import { isClubSignupIntent } from '@/lib/club/signup-intent';
import { fetchMyActiveLockInSession } from '@/lib/api/lock-ins';
import { registerPushToken } from '@/lib/notifications';
import { ensureWeeklySouvenirReminder } from '@/lib/souvenirs/schedule';
import { track } from '@/lib/analytics';
import { isInterestsPending } from '@/lib/interests-flow';
import { isOnboardingDone, markOnboardingDone } from '@/lib/onboarding';
import { useShareIntakeRouting } from '@/lib/share-intake';
import { isTutorialDone, isTutorialReplayRequested, markTutorialDone } from '@/lib/tutorial';
import { posthog } from '@/lib/posthog';
import { loadRewardPreferences } from '@/lib/reward-settings';
import { Sentry } from '@/lib/sentry';
import { preloadRewardSounds } from '@/lib/sound';
import { checkForAppUpdate } from '@/lib/updates';

SplashScreen.preventAutoHideAsync();

// ── STOP RECONCILING SCREENS NOBODY IS LOOKING AT (CODE_PROMPT_freeze_on_blur.md) ────────────
//
// The other half of the perf pass. `useMotionActive`/`useGatedInterval` stopped the ANIMATION
// loops and the polling clocks on a blurred screen; this stops the RENDERS. The four tabs are
// one navigator and all four stay mounted, and every screen pushed over one leaves it mounted
// underneath — so without this, a state change anywhere in a blurred tab still reconciles its
// whole tree and commits it to views nobody can see.
//
// Imported from react-native-screens, NOT from `react-freeze` directly, even though the spec
// names the latter: react-freeze is a TRANSITIVE dependency here (react-native-screens pulls it
// in — it is not in package.json), so importing it by name would be an undeclared dependency
// that a lockfile refresh is free to hoist somewhere else. react-native-screens re-exports the
// same function and is a real, declared dependency.
//
// Module scope on purpose: this flips a module-level flag that Screen reads as it renders, so it
// has to be set before the first navigator mounts rather than in an effect that runs after it.
enableFreeze(true);


// 🔴 SAFE-AREA TOP CROP FIX (DEVICE_TEST_TRIAGE_build9 §5). `initialWindowMetrics` is captured at
// module load and is NULL on a TestFlight first launch (and on any cold start before the native
// view has laid out once). Passing that null straight to SafeAreaProvider left the top band
// resolving wrong — content pushed ~10% down with the top strip exposed on notch devices.
//
// So we fall back to a metrics object built from the live window instead of null: zero insets on
// the very first frame (nothing is cropped — content simply sits flush for one frame), after which
// the provider's own native onInsetsChange delivers the real insets and every `useSafeAreaInsets`
// consumer updates to them. That is the "fall back to live insets" the triage asks for — the
// provider always renders with a valid frame and then tracks the device's real insets, rather than
// depending on a first-frame value that can be absent.
//
// (Verified the other half of §5: (tabs)/_layout.tsx's `topInset` is 0, so `paddingTop: topInset`
// is not double-applying an inset on top of this.)
const FALLBACK_METRICS = {
  frame: {
    x: 0,
    y: 0,
    width: Dimensions.get('window').width,
    height: Dimensions.get('window').height,
  },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

// Transparent so the root <ScreenBackground> shows through the iOS stack container — see the
// ThemeProvider in RootLayout.
const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: 'transparent' } };

function RootNavigator() {
  const { ready, error, session, needsHandle, needsConsent, needsAccountDisabled } = useAuth();
  const { hasCircle, refetch: refetchHasCircle } = useHasAnyCircle();
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  // Null until the flag has been read. The gate below tests `=== false` for the same reason the
  // onboarding one does: a nullish value must never be mistaken for "not done" and bounce someone
  // into the tour on every launch while the read is still in flight.
  const [tutorialDone, setTutorialDone] = useState<boolean | null>(null);
  const userId = session?.user?.id ?? null;
  const router = useRouter();
  const pathname = usePathname();
  const [interLoaded] = useInterFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_900Black });

  // The floating live-session pill is RETIRED (Ember pass §3): a running session is now shown by
  // the Live Activity / ongoing notification out of app, and by the lock-in screen in app — not by
  // a header that follows you onto every page. With no pill there is nothing to reserve space for,
  // so the global inset is gone too; leaving it would have left a session-shaped dead band at the
  // top of every screen.

  // Transparent, so the root <ScreenBackground> shows through. Explicitly 'transparent' rather
  // than omitted — react-navigation falls back to WHITE only when the value is unset.
  const headerlessContentStyle = { backgroundColor: 'transparent' };
  // B2.1 — every 'modal' / 'fullScreenModal' route is OPAQUE twilight, never transparent. On iOS a
  // native modal is its own presented view controller, NOT layered over the root
  // <ScreenBackground>, so a transparent scene there shows the sheet's default WHITE and every
  // light-on-dark label inside it went white-on-white (the Philoi+ paywall, QA round 1). Screens
  // that paint their own ground still cover this; it only decides what shows where they don't.
  const modalContentStyle = { backgroundColor: Colors.bgRadialTo };

  const appReady = ready && interLoaded;
  const [stuck, setStuck] = useState(false);

  // "Share → Philoi" (mock 324): a photo / clip from the OS share sheet opens the import composer —
  // only once the app is usable, so it never lands on top of sign-in.
  useShareIntakeRouting(appReady && Boolean(session) && !needsHandle && !needsConsent && !needsAccountDisabled);

  useEffect(() => {
    if (appReady) SplashScreen.hideAsync();
  }, [appReady]);

  // Auth restore / font loading has no built-in timeout — if either genuinely hangs (e.g. a
  // stalled fetch on a bad connection), appReady never flips and the app would otherwise
  // show a blank screen forever with no way for the user to recover.
  useEffect(() => {
    if (appReady) {
      setStuck(false);
      return;
    }
    const timer = setTimeout(() => setStuck(true), 15000);
    return () => clearTimeout(timer);
  }, [appReady]);

  useEffect(() => {
    isOnboardingDone().then(setOnboardingDone);
  }, []);

  // Preload RewardBurst audio + settings once at startup so the first check-in has zero
  // playback latency and doesn't wait on an AsyncStorage read.
  //
  // Sequenced, not fired side by side: the audio session's interruption mode is the "Duck to my
  // music" preference, so the preload has to know the stored value before it configures the
  // session. Racing them would set the mode from the default and only correct it the next time
  // the user touched the switch.
  useEffect(() => {
    loadRewardPreferences().then((prefs) => preloadRewardSounds(prefs.duck_to_music));
  }, []);

  // OTA update check, once per cold start — see lib/updates.ts.
  useEffect(() => {
    checkForAppUpdate();
  }, []);

  // Re-check membership on every navigation — cheap count query, and it's what keeps the
  // "force onboarding" redirect below from going stale right after creating a circle.
  // Also re-read the persisted onboarding flag here so "Skip for now" (which writes the flag
  // then navigates) actually takes effect — otherwise the in-memory state stays false and the
  // redirect below immediately bounces the user back to /group/create.
  useEffect(() => {
    refetchHasCircle();
    isOnboardingDone().then(setOnboardingDone);
    // Re-read on navigation, like the onboarding flag and for the same reason: Settings' "Replay
    // tutorial" clears it and then navigates, and a stale in-memory `true` would make the replay
    // silently do nothing.
    isTutorialDone(userId).then(setTutorialDone);
    // userId too, not just pathname: before sign-in there is no id and the flag reads "done", and
    // a new account's session can arrive without a navigation — re-read the moment the user changes.
  }, [pathname, refetchHasCircle, userId]);

  useEffect(() => {
    if (hasCircle) markOnboardingDone().then(() => setOnboardingDone(true));
  }, [hasCircle]);

  // Sign-out lands on sign-in, every time. Routes that aren't declared inside the signed-in
  // Stack.Protected (Your patterns, People, Friend patterns…) are not guarded, so when the guard
  // flips they stay on the stack: QA (2026-12-16 sim run) logged out from Settings and was left
  // on a "Your patterns" spinner with a dead Back, signed out but with no way to sign in short of
  // a relaunch. Only the signed-in → signed-out edge resets; a cold start with no session
  // already starts at sign-in.
  const signedInUserRef = useRef<string | null>(null);
  useEffect(() => {
    const was = signedInUserRef.current;
    signedInUserRef.current = userId;
    if (was && !userId) {
      if (router.canDismiss()) router.dismissAll();
      router.replace('/sign-in');
    }
  }, [userId, router]);

  // Register for server-sent pushes as soon as the account is usable — NOT once they have a
  // circle.
  //
  // 🔴 `&& hasCircle` used to be here, and it silently disabled push for a whole class of user.
  // The reasoning behind it was good: hold the OS permission prompt until it has in-context
  // meaning ("notify me about my circle") rather than firing cold before there is anything to be
  // notified about. What it missed is that this gate does not merely delay the PROMPT, it delays
  // the TOKEN — and the token is the whole delivery path. No row in `push_tokens` means
  // notify_push_raw() builds an empty message list, skips its net.http_post to Expo, and sends
  // nothing. Forever, for every event type.
  //
  // So a solo user got the full in-app feed (notify_event writes notification_events regardless)
  // and not one device banner, which reads exactly like "push is broken" rather than like a
  // deliberate gate. And most of what we push at someone is not social at all: rank-ups, relic
  // unlocks, session-complete, streak-at-risk. Those are the reasons a solo user opens the app.
  //
  // The in-context concern is real, and the honest trade is that the prompt now lands earlier than
  // its author wanted. It does not land repeatedly: registerPushToken() returns at the first
  // `granted` check on every later run, and once someone has declined, both platforms stop showing
  // the system prompt (iOS resolves a second request without UI; Android 13+ auto-denies after
  // two). So the cost is one prompt at a less perfect moment. The cost of the gate was every
  // notification, permanently, for anyone without a circle. Token registration must not depend on
  // social state.
  useEffect(() => {
    if (appReady && session && !needsHandle && !needsConsent && !needsAccountDisabled) {
      // Chained, not parallel: registration is what creates the Android channels the Monday
      // souvenir notification posts to (SOUVENIRS §1), and it never prompts on its own.
      void registerPushToken(session.user.id).then(() => ensureWeeklySouvenirReminder());
    }
  }, [appReady, session, needsHandle, needsConsent, needsAccountDisabled]);

  // Tapping a notification (from background or a cold start) deep-links to the relevant
  // circle — every push we send includes group_id in its data payload (see notify_push()'s
  // callers in schema.sql). The "still here?" lock-in reminder is keyed by session_id
  // instead (it's a personal session, not circle-scoped) — the lock-in screen itself takes
  // a goalId route param, so this looks up which goal the caller's one allowed active
  // session belongs to (see lock_in_sessions_one_active_per_user) and routes there; the
  // screen resumes that session automatically and shows the "still here?" banner once the
  // elapsed time crosses the same threshold the server-side reminder used.
  //
  // 🔴 A TAP ON A FORCE-QUIT APP. That tap is what launches the process, and the SDK 57 docs route
  // it through getLastNotificationResponse() rather than promising it to this listener. The listener
  // also used to subscribe before auth resolved, so a launching tap that did reach it navigated
  // before the gates below had decided where the user belongs, and was then overridden. So nothing
  // subscribes until the account is usable; on that render the launching tap is read back and
  // handled exactly like a live one. Keyed by the notification's identifier, because both paths can
  // deliver the same tap.
  const handledNotificationId = useRef<string | null>(null);
  useEffect(() => {
    if (!appReady || !session || needsHandle || needsConsent || needsAccountDisabled) return;

    async function openNotification(response: Notifications.NotificationResponse) {
      const id = response.notification.request.identifier;
      if (handledNotificationId.current === id) return;
      handledNotificationId.current = id;
      // Cleared so a JS reload inside the same process does not replay a tap already acted on.
      Notifications.clearLastNotificationResponse();

      const data = response.notification.request.content.data;

      // THE ROUTE THE EVENT WAS WRITTEN WITH, first (0086's notify_event).
      //
      // Every notify_event push carries `route` + `params` in its data payload, and the in-app
      // bell has honoured them since 0086 — this listener never did, so tapping the PUSH did
      // something different from tapping the same row in the bell, or nothing at all. That is
      // what made the settled-challenge deep-link dead: challenge_won / challenge_lost /
      // campfire_settled all carry '/challenge-info/[challengeId]' and none of them match a
      // branch below, so the tap fell off the end of this function.
      //
      // Ahead of the group_id check because a route is the more specific instruction; the legacy
      // notify_push callers that rely on group_id (join requests, 0003's challenge_completed)
      // send no route key at all, so they still fall through untouched. No per-type switch here
      // for the same reason the bell has none: a new event type gets its destination for free.
      if (typeof data?.route === 'string') {
        router.push({ pathname: data.route as never, params: (data.params ?? {}) as never });
        return;
      }

      const groupId = data?.group_id;
      if (typeof groupId === 'string') {
        router.push(`/group/${groupId}`);
        return;
      }
      if (data?.type === 'lockin_still_here' && session) {
        try {
          const active = await fetchMyActiveLockInSession(session.user.id);
          // navigate, not push: honest time's "paused" notification is tapped while the session
          // is often still the screen on top, and push stacked a second session screen (two
          // grace cards, and a stack the Done exit didn't expect). navigate reuses the focused
          // one and only pushes when it isn't there.
          if (active) router.navigate('/lock-in/session');
        } catch (e) {
          console.error('[notifications] failed to resolve active lock-in session:', e);
        }
        return;
      }
      // A friend's "lock in?" nudge (design-mocks/21) — open the lock-in goal picker (Step 4).
      // The home screen reads ?lockin=1 and pops the picker; no setup, straight to starting.
      if (data?.type === 'lock_in_nudge') {
        // The Lock In tab owns starting a session now (nav restructure). Home still forwards a
        // bare /?lockin=1 there too, for the route-carrying copy of this push.
        router.navigate('/lock-in');
        return;
      }
      // Someone wants to change or end a shared challenge (design-mocks/71, migration 0058).
      // This push is the ONLY way that request reaches the other side, so it has to land on the
      // consent screen itself rather than the challenge list.
      if (data?.type === 'challenge_change_request' && typeof data?.request_id === 'string') {
        router.push({ pathname: '/challenge-change/[requestId]', params: { requestId: data.request_id } });
        return;
      }
      // Their answer, or a forfeit — both just mean "go look at the challenge".
      if (
        (data?.type === 'challenge_change_answered' ||
          data?.type === 'challenge_forfeited' ||
          data?.type === 'challenge_terms_updated') &&
        typeof data?.challenge_id === 'string'
      ) {
        router.push('/(tabs)/challenges');
      }
    }

    const launching = Notifications.getLastNotificationResponse();
    if (launching) openNotification(launching);

    const subscription = Notifications.addNotificationResponseReceivedListener(openNotification);
    return () => subscription.remove();
  }, [appReady, session, needsHandle, needsConsent, needsAccountDisabled, router]);

  // First-run: the INSTANT the account is fully usable (signed in, handle set, consent done,
  // not disabled), mark onboarding complete and land the user on Today/home. We NO LONGER force
  // new users into create-campfire.
  //
  // 🔴 THIS IS THE SOFTLOCK FIX (DEVICE_TEST_TRIAGE_build9 §1). The old effect here did
  // `router.replace('/group/create?onboarding=true')` for anyone whose onboarding wasn't marked
  // complete — but pressing "light the campfire" never wrote the onboarding-complete flag, so the
  // guard re-fired and threw the user straight back into create: an infinite loop with no way to
  // reach the app. Creating a campfire is now an OPTION surfaced on Home (the "+ Start a campfire"
  // row) and in the tour, never a gate.
  //
  // Persisting the flag HERE — off the auth gates rather than off `hasCircle` — is also what lets
  // the Cindy tutorial gate below fire for a brand-new account: that gate is predicated on
  // `onboardingDone === true`, and before this fix the flag only ever flipped true AFTER a circle
  // existed, which the softlock made unreachable. So a fresh account now reaches home (through the
  // tutorial) without ever touching a campfire.
  //
  // `=== false` (not falsy) on purpose: `onboardingDone` is null while its AsyncStorage read is in
  // flight, and writing on a null read would be a redundant write on every returning user's cold
  // start.
  useEffect(() => {
    if (
      appReady &&
      session &&
      !needsHandle &&
      !needsConsent &&
      !needsAccountDisabled &&
      onboardingDone === false
    ) {
      markOnboardingDone().then(() => setOnboardingDone(true));
    }
  }, [appReady, session, needsHandle, needsConsent, needsAccountDisabled, onboardingDone]);

  // 🔴 THE TUTORIAL GATE (CODE_PROMPT_tutorial.md) — REPLAY ONLY NOW. The first run ends in the
  // patron claim, not the twenty-card tour: setup goes username → who you wanna be → school →
  // program → claim, and the tour is opened only from Settings' "Replay tutorial". So a flag that
  // reads "not done" means one of two things, told apart by isTutorialReplayRequested:
  //   · a replay was asked for → open the tour, as before;
  //   · it was never offered (a new account, or one that predates the flag) → mark it offered,
  //     silently. That write is load-bearing: the contextual coach-marks wait on isTutorialDone,
  //     and without it a new account would never see a single tip.
  //
  // DELIBERATELY AFTER the onboarding gate above and predicated on `onboardingDone === true`, so
  // the two can never fight over the same frame.
  //
  // Both flags are read as `=== true` / `=== false` rather than truthily: each is null while its
  // AsyncStorage read is in flight, and treating null as false here would bounce a returning user
  // into the tour on every single cold start.
  //
  // 🔴 RE-CHECK BEFORE REDIRECTING. `tutorialDone` is a snapshot. The tour leaves by marking itself
  // done and navigating in the same tick, and that navigation re-runs this effect while the snapshot
  // still says `false` — so acting on it sent "See the Flame Pass" (and Skip / Done) straight back
  // into card one. isTutorialDone() consults the in-memory record markTutorialDone sets
  // synchronously, so this check is current. `cancelled` drops a check whose inputs moved on (the
  // effect re-runs with fresh ones — that is the cleanup doing its job, not an unmount).
  useEffect(() => {
    if (
      !(
        appReady &&
        session &&
        !needsHandle &&
        !needsConsent &&
        !needsAccountDisabled &&
        onboardingDone === true &&
        tutorialDone === false &&
        pathname !== '/tutorial'
      )
    ) {
      return;
    }
    let cancelled = false;
    isTutorialDone(userId).then((done) => {
      if (cancelled) return;
      if (done) {
        setTutorialDone(true);
        return;
      }
      if (!isTutorialReplayRequested(userId)) {
        markTutorialDone(userId).catch(() => {});
        setTutorialDone(true);
        return;
      }
      track('tutorial_started', {});
      router.replace('/tutorial');
    });
    return () => {
      cancelled = true;
    };
  }, [appReady, session, needsHandle, needsConsent, needsAccountDisabled, onboardingDone, tutorialDone, pathname, router, userId]);

  // Phase 9 (0293): THE HOUSE-CLAIM CEREMONY GATE IS GONE. A patron is a persona you pick in setup's
  // step 5 (or later from Profile), not a house a program reveals, so nothing routes a first run into
  // /house/claim any more. The screen still exists for a direct link; nothing sends anyone there.

  // Interests → goals → matches (mock 323, 0285) — the last leg of first run, straight after setup now
  // that there's no claim ceremony between them (Phase 9). Only for an account setup-handle marked
  // pending (an upgrading user is never sent here), and only on Home, so it never yanks someone off
  // the paywall or a deep link. Re-read rather than trusted from state — the interests screen clears
  // its flag in memory and replaces to `/` in the same tick.
  useEffect(() => {
    if (!(appReady && session && !needsHandle && !needsConsent && !needsAccountDisabled && onboardingDone === true && pathname === '/')) {
      return;
    }
    let cancelled = false;
    isInterestsPending(userId).then((pending) => {
      if (cancelled || !pending) return;
      router.replace('/interests' as never);
    });
    return () => {
      cancelled = true;
    };
  }, [appReady, session, needsHandle, needsConsent, needsAccountDisabled, onboardingDone, pathname, router, userId]);

  // S2 club onboarding (EVENTS_AND_CLUBS §3): someone who picked Club on the welcome lands in club
  // setup the moment the account is usable, whether they just finished the basics or signed in to an
  // existing account. Only from Home, like the interests leg, so it never yanks anyone off a deep link.
  // The onboarding screen clears the intent.
  useEffect(() => {
    if (!(CLUBS_ENABLED && appReady && session && !needsHandle && !needsConsent && !needsAccountDisabled && pathname === '/')) {
      return;
    }
    let cancelled = false;
    isClubSignupIntent().then((club) => {
      if (cancelled || !club) return;
      router.push('/club/onboarding' as never);
    });
    return () => {
      cancelled = true;
    };
  }, [appReady, session, needsHandle, needsConsent, needsAccountDisabled, pathname, router]);

  if (!appReady) {
    if (!stuck) return null;
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorTitle}>This is taking longer than expected</Text>
        <Text style={styles.errorBody}>Philoi is having trouble starting up.</Text>
        <Text style={styles.errorHint}>Check your connection, then close and reopen the app.</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorTitle}>Couldn&apos;t connect to Philoi</Text>
        <Text style={styles.errorBody}>{error}</Text>
        <Text style={styles.errorHint}>
          Check SUPABASE_URL / SUPABASE_ANON_KEY in .env, that supabase/schema.sql ran with no
          errors, and your network connection — then reload the app.
        </Text>
      </View>
    );
  }

  return (
    <Stack
      screenOptions={{
        // See enableFreeze() at the top of this file. Set on BOTH navigators (the other is
        // (tabs)/_layout.tsx): this one covers a pushed screen leaving the one beneath it
        // mounted, that one covers the four tabs that never unmount at all.
        freezeOnBlur: true,
        // No paddingTop here on purpose — see headerlessContentStyle above. A headered screen
        // can't take the offset in its content (that would push the body down while leaving the
        // header itself under the pill), so the PILL moves instead — see LiveSessionBar's
        // topOffset below.
        // Transparent, like every other scene background in the app: the root <ScreenBackground>
        // sits behind this navigator and an opaque fill here paints the near-black straight over
        // it (punchlist 20.1). The HEADER stays cream — that's a real bar with its own surface,
        // not the page ground.
        contentStyle: headerlessContentStyle,
        // 🐛 THE HEADER WAS A DIFFERENT PURPLE FROM THE PAGE UNDER IT (Noah, on Watch and the live
        // challenge views — but it was every headered screen, those are just the two he was on).
        //
        // Colors.cream is #1B1726, twilight-800, and the comment above still called it "a real bar
        // with its own surface". That was true when cream WAS the app background. It stopped being
        // true at punchlist 20.1, when the ground became the ScreenBackground radial: the top of
        // that radial is bgRadialFrom #2C1B36, so the bar sat as a flat, darker, cooler slab on a
        // lighter warm-purple page with a visible seam where they met.
        //
        // Matched to the radial'''s TOP STOP rather than made transparent: headerTransparent lets
        // the scene slide under the bar, and ~20 screens would each need to learn the offset. This
        // is one token, and the header now reads as the top of the page instead of a lid on it.
        headerStyle: { backgroundColor: Colors.bgRadialFrom },
        headerShadowVisible: false,
        headerTintColor: Colors.ink,
        headerTitleStyle: { fontFamily: Fonts.bodyBold },
        // Cindy in the header of every stack screen that HAS a header (CINDY_SPEC mock 117 —
        // reachable from anywhere, and explicitly not a floating button). Set once here rather
        // than per screen; anything with headerShown: false simply never renders it, which is
        // the right answer for the modals and for Cindy's own screens.
        headerRight: () => <CindyHeaderFlame />,
      }}>
      <Stack.Protected guard={!session}>
        <Stack.Screen name="sign-in" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
      </Stack.Protected>

      <Stack.Protected guard={Boolean(session) && (needsHandle || needsConsent)}>
        <Stack.Screen name="setup-handle" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
      </Stack.Protected>

      <Stack.Protected guard={Boolean(session) && !needsHandle && !needsConsent && needsAccountDisabled}>
        <Stack.Screen name="account-disabled" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
      </Stack.Protected>

      <Stack.Protected guard={Boolean(session) && !needsHandle && !needsConsent && !needsAccountDisabled}>
        {/* contentStyle.paddingTop is explicitly zeroed here: the screenOptions default above
            reserves the live-session band for screens pushed onto THIS Stack, but the tabs group
            reserves it again itself via the Tabs navigator's `sceneStyle` (see (tabs)/_layout.tsx —
            it has to, because contentStyle doesn't reach a nested navigator's scenes). Both were
            applying to the tabs route, stacking two full bar heights of padding and leaving the
            half-screen gap between the pill and each tab's title (punchlist 4D). */}
        <Stack.Screen name="(tabs)" options={{ headerShown: false, contentStyle: { backgroundColor: 'transparent', paddingTop: 0 } }} />
        {/* The first-run tour. It lives in THIS group — signed in, handle and consent done, not
            disabled — because that is exactly when the tutorial gate below sends people here. It
            used to sit in the setup-handle group (`needsHandle || needsConsent`), which Expo
            Router has already locked by the time the gate fires, so `router.replace('/tutorial')`
            hit a protected-out route and was silently dropped: no fresh account ever saw the tour.
            No header and no back gesture: the tour owns the whole screen and has its own Skip. */}
        <Stack.Screen name="tutorial" options={{ headerShown: false, gestureEnabled: false, contentStyle: headerlessContentStyle }} />
        {/* Phase 3 — claim your house (mocks 286/287). Same group and same reason as the tour: the
            ceremony gate below the tutorial's sends people here once the account is usable. No back
            gesture — the pledge, or "Choose a different program", are the ways out. */}
        <Stack.Screen name="house/claim" options={{ headerShown: false, gestureEnabled: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="house/change-program" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="house/patron" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* Interests → goals → matches (mock 323). The gate above sends first run here after the claim;
            Edit identity pushes ?edit=1. No back gesture — every step has its own Skip / Back. */}
        <Stack.Screen name="interests" options={{ headerShown: false, gestureEnabled: false, contentStyle: headerlessContentStyle }} />
        {/* S2 clubs (real orgs): setup steps 2–8, and the club-mode center button. */}
        <Stack.Screen name="club/onboarding" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="club/broadcast" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        {/* The fitness board + any-exercise board (0265) and compare-anyone (0265). Each draws its
            own back header. */}
        <Stack.Screen name="fitness/index" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="fitness/exercise" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="versus/index" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="group/[groupId]/index" options={{ title: '' }} />
        <Stack.Screen name="group/[groupId]/edit" options={{ presentation: 'modal', headerShown: false, contentStyle: modalContentStyle }} />
        <Stack.Screen name="group/[groupId]/invite" options={{ presentation: 'modal', contentStyle: modalContentStyle, title: '', headerShown: false }} />
        <Stack.Screen name="group/[groupId]/join-requests" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="group/[groupId]/leaderboard" options={{ title: '' }} />
        {/* 🔴 THE ONE SCREEN THAT DOES NOT FREEZE.
            
            Freezing pauses renders, effects AND their cleanups' counterpart — React destroys a
            hidden subtree's effects and re-runs them when it comes back. On every other screen
            that is the entire point. Here it would fire two teardowns that mean something:

              · use-lockin-presence's goodbye effect calls endLockInPresence() in its cleanup, so
                walking from a running lock-in into a campfire would UNCOUNT the member from the
                presence they are still part of — the exact number the pill exists to show.
              · the keep-awake effect's cleanup releases the wake lock. That one happens already,
                deliberately, via useIsFocused (the locked decision: keep-awake is scoped to a
                FOCUSED lock-in) — but it would then be released twice through two different
                mechanisms, and only one of them is the one anybody reasoned about.

            The session itself is safe either way: it lives in ActiveSessionProvider above this
            navigator, the timer recomputes from startedAt, and the Live Activity is driven by
            LiveActivitySync at the root. It is the two screen-owned effects above that are not,
            and opting one modal out costs nothing — the win this feature exists for is the four
            always-mounted tabs, not a modal the user has navigated away from.

            FULL-SCREEN, not 'modal'. On iOS 'modal' is a page sheet: a card that starts BELOW the
            status bar with the previous screen peeking above it, so the flare's <Screen overlay>
            had no status-bar strip to paint, however it was mounted. The sheet's swipe-down was
            also the gym screen's only non-Stop exit; both modes have a minimize button now.
            Android draws 'modal' and 'fullScreenModal' the same way. */}
        <Stack.Screen
          name="lock-in/session"
          options={{ presentation: 'fullScreenModal', contentStyle: modalContentStyle, title: 'Lock in', headerShown: false, freezeOnBlur: false }}
        />
        <Stack.Screen name="lock-in/[checkInId]" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        <Stack.Screen name="goal/create" options={{ presentation: 'modal', contentStyle: modalContentStyle, title: 'New goal' }} />
        {/* Headerless HERE, not via an in-screen <Stack.Screen options={{ headerShown: false }}>. On
            iOS a modal that mounts with a header and drops it after the first render is the prime
            suspect for this form coming up garbled and taking no taps at all on iPhone (fresh
            account, from the valley). Declared once, like challenge/create and milestone/new. Same
            for edit above. */}
        <Stack.Screen name="group/create" options={{ presentation: 'modal', headerShown: false, contentStyle: modalContentStyle }} />
        {/* Cindy (CINDY_SPEC). Chat is a normal push — it is a conversation you come back to,
            not a modal task. Voice is a modal because it is a mode you enter and leave. */}
        <Stack.Screen name="cindy" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="cindy-voice" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        {/* The "talk to someone" surface APP_BLOCKER_SPEC §C-safety requires (mock 116 frame 3). */}
        <Stack.Screen name="support" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="settings" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* The bell feed draws its own "Activity" header (notifications.tsx). Without this line the
            route falls to the default Stack header, which stacks a lowercase "notifications" title
            and a "(tabs)" liquid-glass back button ON TOP of that header — the double-header mess. */}
        <Stack.Screen name="notifications" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="settings-notifications" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="body-metrics" options={{ title: 'Body' }} />
        {/* Focus Nudge setup — mock 109 frame 1. A real route, not just a settings sub-page: the
            shield's primary button deep-links into the app and the support surface next door is
            reached the same way. */}
        <Stack.Screen name="focus-nudge" options={{ title: 'Focus Nudge' }} />
        <Stack.Screen name="connected-apps" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* CORE-1 §A: Google Calendar detail (mock 18), Events this week (15), event detail (16–17,
            also the 'club_event_moved' push target). */}
        <Stack.Screen name="google-calendar" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="events" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="event/[id]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="fitness-trackers" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* CORE-1 §E: integration detail screens (mocks 27, 30, 32). Each draws its own SpaceHeader. */}
        <Stack.Screen name="settings/spotify" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="settings/strava" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="settings/timelapse" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="settings/health" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* Brings its own SpaceHeader. Undeclared, it got the native header too (a raw
            "settings/location-sharing" bar over the real one, 2026-12-16 sim run) and sat outside
            the signed-in guard. */}
        <Stack.Screen name="settings/location-sharing" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* minimal: the back button showed the previous route's NAME ("(tabs)", "settings"). */}
        <Stack.Screen name="campus" options={{ title: 'Campus', headerBackButtonDisplayMode: 'minimal' }} />
        <Stack.Screen name="health-connect-rationale" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="strava-auth" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* The Google Calendar OAuth return, same shape as strava-auth: a real route is what
            stops the Android redirect landing on "Unmatched Route". See app/gcal-auth.tsx. */}
        <Stack.Screen name="gcal-auth" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="spotify-auth" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* Campfires is a hamburger destination now, not a tab (punchlist 16 §4). */}
        <Stack.Screen name="campfires" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="people" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* Nav restructure: the ✈ inbox. (The old Home / Leaderboard screens it once kept as
            /your-fire and /all-boards are gone — ui_pass2 §8.) */}
        <Stack.Screen name="messages" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* ShareSpot ss1 · Rooms (374/375/380/384, 0297) + Friends (370) + Invite (369). Each draws its own header. */}
        <Stack.Screen name="room/[id]/index" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="room/[id]/chat" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="room/[id]/code" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="room/[id]/manage" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="friends" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="invite" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* Search (E11): the top bar's 🔍 pushes it from any tab. Same /search path it had as a hidden
            tab, so installed builds' links still land. */}
        <Stack.Screen name="search" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* ShareSpot ss2 · Discover: browse pages (354–357), matchmaking (383), your people (379). */}
        <Stack.Screen name="discover/people" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="discover/rooms" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="discover/clubs" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="discover/posts" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="discover/matchmaking" options={{ headerShown: false, gestureEnabled: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="discover/your-people" options={{ headerShown: false, gestureEnabled: false, contentStyle: headerlessContentStyle }} />
        {/* The Agora (AGORA_SPEC) — the town square, a Social destination beside Campfires and
            Friends. The composer is a modal so posting reads as an interruption you return from,
            not as somewhere you navigated to. */}
        <Stack.Screen name="agora/index" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="agora/[id]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="agora/compose" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        {/* The v2 composer (center (+) under UI_V2). Declared HERE, headerless from the first frame
            (FIX-A): it used to set its options from inside the screen, so it mounted as a card with
            a native "compose" header in the system font and then re-presented itself as a modal
            on every render, which re-triggered the sheet and dropped taps back onto the Log. */}
        <Stack.Screen name="compose" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        <Stack.Screen name="agora/import" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        <Stack.Screen name="share-intake" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* The social layer (0272–0275): identity, forests, grind-alikes. */}
        <Stack.Screen name="edit-identity" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="forest/[id]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="forest/create" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        <Stack.Screen name="grind-alikes" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="grind-alike/[userId]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="add-friend" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="friend-profile" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="directions" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* philoi.app/<handle> — a profile by handle (web URLs). Static routes match first. */}
        <Stack.Screen name="[handle]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* WS3 · the 1:1 thread (MESSAGING_DM_SPEC.md, migration 0206). Keyed on the FRIEND, not on
            the thread, because every way in — the Message button on a profile, the bubble on a
            friend row, a tapped dm_received push — knows who it means and not what thread id that
            resolves to. A pushed destination rather than a modal: you navigate to a conversation
            and come back to it, you don't back out of one. */}
        <Stack.Screen name="dm/[friendId]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="activity/[checkInId]" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        <Stack.Screen name="lock-in-history" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* ShareSpot ss4 · mock 361 — the duel, Cindy referees. Draws its own back row. */}
        <Stack.Screen name="duel" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* §4/§7 — the two profile showcase surfaces. Both draw their own back row and both take a
            ?userId, because both render for someone else as readily as for you. */}
        <Stack.Screen name="trophy-hall" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* §8 — the composer is a modal (it's a compose flow you back out of, not a destination);
            the milestone itself is a pushed permalink, since a cheer notification navigates to it. */}
        <Stack.Screen name="milestone/new" options={{ presentation: 'modal', headerShown: false, contentStyle: modalContentStyle }} />
        <Stack.Screen name="milestone/[id]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="watch/[challengeId]" options={{ title: 'Watch' }} />
        {/* 🔴 The header read `challenge-info/[challengeId]`, literally — the raw route string, in
            the title bar, on a screen three different notifications deep-link into. It was the one
            challenge route never registered here, and expo-router's fallback for an unregistered
            screen is its own path. A placeholder title is not the fix on its own either, so the
            screen overrides this with the challenge's real name once it has loaded one; this is
            what shows for the frame before that, and what shows if the fetch fails. */}
        <Stack.Screen name="challenge-info/[challengeId]" options={{ title: 'Challenge' }} />
        <Stack.Screen name="challenge-change/[requestId]" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        {/* Headerless: the screen draws its own top row (mock 98) — the native header was adding a
            trailing glyph at the right edge of "New challenge" that leads nowhere. */}
        <Stack.Screen name="challenge/create" options={{ presentation: 'modal', headerShown: false, contentStyle: modalContentStyle }} />
        {/* Cindy's verdict draws its own ‹ header (mock 263). Unregistered, it inherited the native
            liquid-glass pill titled "(cindy)". */}
        <Stack.Screen name="challenge/verdict" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* Forge Shop + reward economy (Step 21). All header-less — each screen draws its own
            top row with the ember balance pinned right, which a native header can't carry. The
            box-open sequence is a modal because it's a fullscreen animation you shouldn't be able
            to swipe away mid-roll. */}
        <Stack.Screen name="shop/index" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="shop/box/[boxKey]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="shop/item/[itemId]" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="shop/open" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle, gestureEnabled: false }} />
        <Stack.Screen name="inventory/index" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="inventory/[itemId]" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        {/* The loadout picker (mock 250) — draws its own top row like the rest of the Rewards surface. */}
        <Stack.Screen name="loadout" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="forge-pass" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* The Forge (mocks 155/156). Headerless like the rest of the Rewards surface — it draws its
            own top row, and the reveal it hands off to is full-bleed. Deliberately NOT a modal:
            unlike shop/open, this screen is a place you browse before you commit, and the Inventory
            shortcut deep-links into it with a preselection that should be backable-out-of. */}
        <Stack.Screen name="forge" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* The Flame Pass paywall (mock 200). INSIDE the auth gate now, which is the change:
            it used to sit with the public routes because it was a dormant "membership coming
            later" preview that sold nothing. It is a purchase surface now, and a purchase needs an
            account — RevenueCat's appUserID is the Supabase user id, which is what binds an
            entitlement to a person rather than to a handset. Nothing deep-links to it. */}
        <Stack.Screen name="paywall" options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle }} />
        {/* Post-purchase (#71). Not swipe-dismissable: it's the only confirmation the user gets
            that a real charge produced something, and losing it to a stray gesture reads as a
            purchase that vanished. */}
        <Stack.Screen
          name="purchase-success"
          options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle, gestureEnabled: false }}
        />
        <Stack.Screen
          name="plus-success"
          options={{ headerShown: false, presentation: 'modal', contentStyle: modalContentStyle, gestureEnabled: false }}
        />
        <Stack.Screen name="report" options={{ presentation: 'modal', contentStyle: modalContentStyle, title: 'Report' }} />
        <Stack.Screen name="legal" options={{ title: '' }} />
        <Stack.Screen name="blocked-users" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        <Stack.Screen name="edit-profile" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
        {/* ShareSpot 366 — a bottom sheet over whatever opened it (Campfire, the ☰ drawer header). */}
        <Stack.Screen
          name="share-campfire"
          options={{ headerShown: false, presentation: 'transparentModal', animation: 'fade', contentStyle: { backgroundColor: 'transparent' } }}
        />
      </Stack.Protected>

      {/* Public — reachable via philoi://join?code=ABC123 whether or not the user is signed in. */}
      <Stack.Screen name="join" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />

      {/* Public, static school lore — opened from onboarding's Basics step as well as later, so it
          can't live in one guard group. Declared so the native header (which showed the raw
          "setup-handle"/"campus-lore" route names while the lore loaded) is never drawn. */}
      <Stack.Screen name="campus-lore" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />

      {/* Public — the Google OAuth redirect lands here mid-sign-in, before session exists. */}
      <Stack.Screen name="auth/callback" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />

      {/* Public, web (WEB-2 §4): the email-confirmation link and the password-reset link land here.
          Outside every guard on purpose — the reset page is reached WITH a (recovery) session. */}
      <Stack.Screen name="auth/confirm" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
      <Stack.Screen name="reset-password" options={{ headerShown: false, contentStyle: headerlessContentStyle }} />
    </Stack>
  );
}

function RootLayout() {
  const content = (
    <AuthProvider>
      <ClubModeProvider>
      <ActiveSessionProvider>
        {/* THE background, mounted once behind the navigator (Ember reskin sweep). <Screen> paints
            it too, but ~9 routes roll their own root wrapper and never go through <Screen> —
            add-friend, people, friend-profile, lock-in-history, the two create forms, campfires.
            Wrapping each of those individually is seven chances to get a layout subtly wrong; one
            layer here covers them and every route added later. The navigators above it are
            transparent so it shows through. */}
        {/* Afterglow mode (FEED_AND_NAV §5): above every ScreenBackground so the night layer is app-wide. */}
        <AfterglowModeProvider>
        <ScreenBackground>
          {/* THE one nav (mock 157 option B). Mounted once, above the navigator, so a single
              drawer serves every route — the bottom tab bar is retired and this is what replaces
              it. The drawer renders inside a <Modal>, so its position in this tree decides only
              what it can READ (auth, active session), not what it can cover. */}
          <NavDrawerProvider>
            {/* iOS ONLY, and the reason every route above that relies on this radial showed WHITE
                on iPhone: native-stack paints its UINavigationController container with the
                navigation theme's colors.background (nativeContainerStyle in the vendored
                NativeStackView), and with no ThemeProvider that is DefaultTheme's white. The
                transparent contentStyle on each scene just reveals that white container instead
                of this radial. Android ignores nativeContainerStyle, which is why it looked fine. */}
            <View style={styles.navigatorArea}>
              <ThemeProvider value={navTheme}>
                <RootNavigator />
              </ThemeProvider>
            </View>
            {/* THE footer (ui_pass2 §2) — under the navigator in normal flow, so every screen lays out
                above it, tabs and drawer screens alike. It decides for itself where it hides. */}
            <GlobalFooter />
            {/* Web only (WEB-2): philoi.app/ signed out is the front door, covering the /sign-in the guard
                parks a signed-out visit on. Renders nothing on iOS / Android (front-door.tsx). */}
            <SignedOutFrontDoor />
            {/* Renders nothing until a rank actually climbs. Mounted here, above the navigator, so
                a rank earned from server-side XP (Strava/Whoop webhook, challenge payout) still
                gets the forge no matter which screen the user is on — the done screen can only ever
                celebrate a manual stop (punchlist 5.6).
                Economy v2 (launch FIX-H): ranks are retired, so there is no forge to play. */}
            {ECONOMY_V2_ENABLED ? null : <RankUpWatcher />}
            {/* And for a DISCIPLINE RELIC (0176) — the payout Noah crossed and never saw. Relics
                are granted by triggers on check_ins and lock_in_sessions, and the rows that fire
                those triggers routinely arrive from somewhere the app is not: a Strava webhook, a
                Health Connect backfill, a step sync landing after the phone went in a pocket. So
                like the three below it, this is the only surface that can ever announce it.

                AFTER RankUpWatcher and BEFORE the challenge one, which is where its reveal-floor
                priority (70) puts it: a lock-in that crosses a relic threshold and a division at
                once plays the relic, then the forge.
                Economy v2 (launch integration): off with the other payout reveals. Relic grants
                still fire from lock-in triggers (0310/0313 leave relics alone) and the reveal's
                rung variant reads "RELIC RANKED UP" — a rank-up popup after a lock-in, which the
                launch rules out. Relics stay counted on Profile v2; only the gacha reveal goes. */}
            {ECONOMY_V2_ENABLED ? null : <RelicUnlockWatcher />}
            {/* The same argument, for challenge payouts. Settlement is a pg_cron job, so a duel or
                a placement race closes and pays while the app is shut — and until this was mounted
                the only surface that could announce it was that one challenge's info screen, which
                you had to think to go and open. Renders nothing when there is nothing owed.

                DELIBERATELY AFTER RankUpWatcher. A challenge payout is itself an XP source, so both
                can be pending on the same foreground; the rank forge is a full-screen overlay at
                zIndex 100 and this is a Modal, and ordering them here is what keeps the two
                celebrations from landing on the same frame. */}
            <ChallengeSettlementWatcher />
            {/* The same argument again, for a PERSONAL goal — the one payout that had no watcher at
                all. A Cindy-scoped feat pays its box and embers through
                economy_on_challenge_completed the instant `completed_at` is set, and two of the
                three paths that set it resolve with the app shut: a second vouch landing, and
                pg_cron's settle_expired_vouches closing a 48h window. Neither of the two watchers
                above can see it — one reads the daily drip, the other reads `social_challenges` —
                so until 0167 captured the receipt the grant was simply silent.

                AFTER ChallengeSettlementWatcher, per the spec's ordering note: it draws a different
                source table entirely, so the only thing order decides here is the reveal floor. */}
            <GoalCompletionWatcher />
            {/* And the third payout that could land while the user is looking at something else: a
                personal goal the PHONE finished. Unlike the two above it was never asynchronous —
                the sync that completes a 10k-step goal is the app's own — it was just only ever run
                by the Challenges tab, on focus, so the celebration arrived whenever that tab was
                next opened rather than on the walk. This looks for it from anywhere and draws it
                from anywhere. Takes the same floor, at the lowest priority of the three. */}
            <GoalRevealWatcher />
            {/* The shared reward reveal — one at a time, app-wide, ordered as a crescendo so the
                rank-up lands last. Everything that pays out queues through showRewardReveal()
                rather than presenting itself, which is what stops a session that is simultaneously
                a rank-up, a daily fire and a settled challenge from stacking three modals. */}
            <RewardRevealHost />
            {/* Keeps the equipped-cosmetics store fed for the flame / profile / sound layers.
                Renders nothing; mounted here because the surfaces it feeds are spread across the
                whole app. */}
            <LoadoutSync />
            {/* Stamps last_seen_at (0245) while the app is foregrounded — what "Online" and
                "Active 7m ago" read. Renders nothing. */}
            <PresenceHeartbeat />
            {/* Drives the iOS Live Activity / Android ongoing notification while a lock-in runs
                (#87). Renders nothing; mounted here because the session outlives the lock-in
                screen — you can minimize it, navigate away, and background the app, and the Lock
                Screen card has to keep counting. No-ops entirely on a build without the native
                module compiled in. */}
            <LiveActivitySync />
            {/* TL-1 §3 honest time: leaving the app pauses the running lock-in (15-min grace), and the
                screen brightness a timelapse dimmed comes back — even if the session screen is closed. */}
            <HonestTimeSync />
            {/* Arms the iOS Screen Time shield for the duration of a lock-in and — the part that
                matters — takes it down when the session ends (APP_BLOCKER_SPEC §B/§D). Renders
                nothing; mounted here for the same reason as LiveActivitySync, since the shield has
                to stay armed while the user is anywhere in the app or out of it entirely. No-ops
                on Android and on any build without the extensions compiled in. */}
            <FocusNudgeSync />
            {/* Catches a Forge Pass the store says was paid for but no webhook ever granted (#71).
                Renders nothing; mounted here because a missed entitlement has to be repaired
                wherever the user happens to reopen the app. */}
            <EntitlementReconciler />
            {/* The contextual coach-marks (CODE_PROMPT_coach_marks.md) — the card tour's second
                half, shipped as a JS OTA. Renders nothing until a screen's anchor asks for it.

                🔴 IT IS NOT A <Modal>, unlike every watcher above it, and that is why it must be
                mounted HERE rather than inside a screen: it draws from `measureInWindow`
                coordinates, so it has to live in the same window as the thing it points at while
                still being able to cover the header and the nav.

                AFTER the watchers, so it paints over the navigator, and BEFORE OfflineBanner, the
                one piece of chrome that outranks it — "you are offline" has to stay readable
                whatever else is on screen. It also yields the screen entirely whenever any watcher
                above takes the reveal floor: a tooltip is not something to make a rank-up wait
                behind. */}
            <CoachMarkHost />
            {/* The guided coach TOUR is gone (onboarding simplified): the card tutorial hands
                straight to Home and the contextual marks above are the only tips. Its driver
                (components/coach-tour.tsx) is no longer mounted; `shouldShowCoachMark` no longer
                waits on it. */}
            <OfflineBanner />
          </NavDrawerProvider>
        </ScreenBackground>
        </AfterglowModeProvider>
      </ActiveSessionProvider>
      </ClubModeProvider>
    </AuthProvider>
  );

  // Punchlist 3: every screen in the app is dark twilight (Colors.cream is the near-black
  // #1B1726, not literally cream) — nothing anywhere set the OS status bar's own style, so it
  // was sitting at its platform default (dark icons on a light/transparent strip on Android,
  // `default` — i.e. dark — content on iOS). That reads as a stray light/white bar pinned to the
  // very top of every screen, most jarring on the fully immersive lock-in session (mock 51),
  // which was reported as "a white bar pushes everything down" / a leftover top bar — same root
  // cause on both counts, not two separate bugs.
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* One real SafeAreaProvider at the app root. The only other safe-area context in the tree
          comes from react-navigation's internal SafeAreaProviderCompat, which lives INSIDE the
          navigator — and the nav drawer is mounted as a SIBLING of the navigator in
          NavDrawerProvider, so its <Modal>'s <SafeAreaView> was resolving insets from outside the
          provider it should be using. initialWindowMetrics gives correct first-frame insets and
          avoids a layout flash.

          🔴 CORRECTION, because this block originally claimed otherwise: this is NOT what caused
          the drawer crash-on-open. That crash was a native SIGABRT out of libworklets.so —
          `Value::getObject(): assertion "isObject()" failed` on the mqt_v_js thread — from the
          drawer's close animation calling runOnJS on a state setter serialised into a worklet
          closure while the route was being torn down (see the note in app-drawer.tsx). It was
          fixed there, and verified on-device with this provider absent: a missing provider throws
          a catchable JS error and a red box, never a SIGABRT. Keeping this for correct insets,
          which it does give — but it is hygiene, not the fix. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics ?? FALLBACK_METRICS}>
        <StatusBar style="light" />
        {/* No-op wrapper when POSTHOG_API_KEY isn't set — see src/lib/posthog.ts. */}
        {/* Web: frames the app in a centred phone-width column on desktop (web-shell.web.tsx).
            Native: a pass-through. */}
        <WebShell>{posthog ? <PostHogProvider client={posthog}>{content}</PostHogProvider> : content}</WebShell>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

// Sentry.wrap adds automatic native crash capture + navigation tracing — no-ops harmlessly
// when SENTRY_DSN isn't set (see src/lib/sentry.ts).
export default Sentry.wrap(RootLayout);

const styles = StyleSheet.create({
  navigatorArea: {
    flex: 1,
  },
  errorContainer: {
    flex: 1,
    backgroundColor: Colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    padding: Spacing.four,
  },
  errorTitle: {
    fontFamily: Fonts.display,
    fontSize: 20,
    color: Colors.ink,
    textAlign: 'center',
  },
  errorBody: {
    fontFamily: Fonts.bodySemiBold,
    color: Colors.coral,
    textAlign: 'center',
  },
  errorHint: {
    fontFamily: Fonts.body,
    color: Colors.muted,
    textAlign: 'center',
    fontSize: 13,
  },
});
