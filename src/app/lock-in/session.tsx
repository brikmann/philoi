import * as Crypto from 'expo-crypto';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router as globalRouter, useIsFocused, useLocalSearchParams, useNavigationContainerRef, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { BodyDoubleStrip, BodyDoubleStripCollapsed } from '@/components/body-double-strip';
import { CindyBubble } from '@/components/cindy/cindy-bubble';
import { CindyFlamePress } from '@/components/cindy/cindy-flame-press';
import { CindyQuickSheet, type CindyQuickAction } from '@/components/cindy/cindy-quick-sheet';
import { DriftingEmbers } from '@/components/drifting-embers';
import { ErrorBoundary } from '@/components/error-boundary';
import { useFocusNudgeArmed } from '@/components/focus-nudge-sync';
import { EquippedFlameSvg } from '@/components/flame-icon';
import {
  EquippedFlameParticles,
  EquippedFlarePerimeter,
  FlareTierCaption,
  flareTierForMinutes,
  GYM_FLARE_DAMPEN,
  useFlareEquipped,
} from '@/components/economy/flare-perimeter';
import { useKeepScreenAwakePref } from '@/lib/reward-settings';
import { FireShareCard } from '@/components/fire-share-card';
import { FlameMeterComplete } from '@/components/flame-meter-complete';
import { LockInDoneScreen } from '@/components/lockin-done-screen';
import { LockInPresencePill } from '@/components/lockin-presence-pill';
import { CheerTally, LockedInWithYouCluster, LockInCheerBannerView } from '@/components/lockin-cheers/locked-in-with-you-cluster';
import { LockInCheersSheet } from '@/components/lockin-cheers/lockin-cheers-sheet';
import { StoryShareSheet } from '@/components/story-sticker/story-share-sheet';
import { SessionFlame } from '@/components/session-flame';
import { SessionPhotoGallery } from '@/components/session-photo-gallery';
import { TutorialTooltip } from '@/components/tutorial-tooltip';
import { SessionGlyph } from '@/components/ui/glyphs-session';
import { Screen } from '@/components/ui/screen';
import { SpaceButton } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { WorkoutLog } from '@/components/workout-log';
import { ECONOMY_V2_ENABLED, SESSION_AUDIO_ENABLED, UI_V2 } from '@/constants/feature-flags';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useActiveWorkout } from '@/hooks/use-active-workout';
import { useCindy } from '@/hooks/use-cindy';
import { useCindyLockInLine } from '@/hooks/use-cindy-lockin-line';
import { useLockInCheers } from '@/hooks/use-lockin-cheers';
import { useLockInPresence } from '@/hooks/use-lockin-presence';
import { useDocumentVisible } from '@/hooks/use-document-visible';
import { useElapsedSeconds } from '@/hooks/use-elapsed-seconds';
import { useGatedInterval } from '@/hooks/use-motion-active';
import { useInventory } from '@/hooks/use-inventory';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { useActiveSession } from '@/lib/active-session-context';
import { track } from '@/lib/analytics';
import { creditLockInTimeGoals } from '@/lib/api/challenges';
import type { ReceivedCheer } from '@/lib/api/lockin-cheers';
import { sendToCindy } from '@/lib/api/coach';
import { fetchOrCreateDailyFire } from '@/lib/api/daily-fire';
import { fetchMyRanks } from '@/lib/api/goals';
import { fetchWorkoutRecap, startWorkout } from '@/lib/api/gym';
import { type ActiveCircleLockIn, fetchMyVisibleActiveLockIns, stopLockInSession } from '@/lib/api/lock-ins';
import { fetchMyStreak } from '@/lib/api/profile';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { withPermissionPrompt } from '@/lib/permission-prompt';
import { formatDurationClock } from '@/lib/format';
import { shareFireCompleteStory } from '@/lib/fire-share-card';
import { GOAL_TYPE_META, LOCK_IN_CATEGORY_META, sessionLabel } from '@/lib/goal-types';
import { useLocationEngine } from '@/lib/location/engine';
import { fetchPeopleActiveNow } from '@/lib/api/home';
import { SessionAudioSheet } from '@/components/economy/session-audio-sheet';
import { clearSessionAudioChoice, playEquippedSfx, stopEquippedAmbient } from '@/lib/economy/equipped-audio';
import { fireIgnite } from '@/lib/reward-feedback';
import { SessionMusicChip } from '@/components/integrations/session-music-chip';
import { SpotifyMiniPlayer } from '@/components/v2/lockin/spotify-mini-player';

import { isFirstLockInTutorialDone, markFirstLockInTutorialDone } from '@/lib/tutorial';
import { CameraExplainer } from '@/components/timelapse/camera-explainer';
import { GraceCard } from '@/components/timelapse/grace-card';
import { TimelapseCamera } from '@/components/timelapse/timelapse-camera';
import { TimelapseClipScreen } from '@/components/timelapse/timelapse-clip-screen';
import { canMakeClips } from '@/lib/timelapse/encode';
import { getTimelapsePrefs, setTimelapsePrefs, type TimelapsePrefs } from '@/lib/timelapse/prefs';
import { clearHonestPause, getTimelapseSession, setSessionMode, useTimelapseSession } from '@/lib/timelapse/session-store';
import { canMakeClip } from '@/lib/timelapse/frames';
import { deleteSessionFrames, listFrameSeqs, readCaptureTimes } from '@/lib/timelapse/storage';
import type {
  CheckIn,
  FitnessActivity,
  GoalType,
  LockInCategory,
  MyRank,
  WorkoutEnergy,
  WorkoutRecap,
} from '@/types/database';

const PARTICIPANTS_POLL_MS = 20000;
const MAX_PHOTOS = 6;
// One tag for this screen's wake lock, so activate/deactivate always refer to the same lock.
const KEEP_AWAKE_TAG = 'philoi-lock-in';
// Cindy's inline status check. The ask is the same string the quick-sheet used to push into
// /cindy?ask=, kept verbatim so her answers read identically whichever route the user takes.
const CINDY_STATUS_ASK = 'how am I doing this session?';
const CINDY_STATUS_PENDING = 'Checking your session…';
const CINDY_STATUS_FAILED = "Couldn't reach Cindy right now. Tap to open the chat.";
/** Idle = show whatever proactive line the hook has, if any. The other three own the bubble. */
type CindyStatusState =
  | { phase: 'idle' }
  | { phase: 'pending' }
  | { phase: 'answered'; text: string }
  | { phase: 'failed' };
// "Immersive darker background, minimal chrome" (PHILOI_UI_SPEC.md §13, design-mocks/51). Was a
// one-off '#17131f' warm-grey; the space-purple pass puts it on the same deepest canvas the Lock In
// tab hands off from, so Start reads as stepping further in rather than onto a different screen.
const IMMERSIVE_BG = Colors.spaceBg;
// How far the equipped flare's perimeter calms while paused — a hold, not an off switch, so the
// cosmetic is still visibly yours on a break.
const PAUSED_FLARE_DAMPEN = 0.35;
// The play glyph on the lit resume disc — the kit's on-ember ink, dark enough to read on navEmber.
const PAUSE_RESUME_INK = '#2A0F05';
// The pre-workout energy state, shrunk to a single word for the gym header chip (design-mocks/52's
// `.energy`, which reads "DIALED") — it's what nudged the suggested numbers on every row below,
// so it stays visible while lifting, just no longer as a full sentence.
const ENERGY_CHIP_LABEL: Record<WorkoutEnergy, string> = {
  light: 'Light',
  same: 'Same',
  dialed: 'Dialed',
};

// Mock 52's top scrim — `linear-gradient(180deg,BG 8%,BG/.55 40%,BG/.15 70%,transparent)` over
// IMMERSIVE_BG, so the workout log stays readable over the flame behind
// it. An SVG gradient rather than stacked translucent Views, which band visibly at this height.
function GymScrim() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="gymScrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.08" stopColor={IMMERSIVE_BG} stopOpacity={1} />
            <Stop offset="0.4" stopColor={IMMERSIVE_BG} stopOpacity={0.55} />
            <Stop offset="0.7" stopColor={IMMERSIVE_BG} stopOpacity={0.15} />
            <Stop offset="1" stopColor={IMMERSIVE_BG} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#gymScrim)" />
      </Svg>
    </View>
  );
}

function isLockInCategory(value: string | undefined): value is LockInCategory {
  return value != null && Object.prototype.hasOwnProperty.call(LOCK_IN_CATEGORY_META, value);
}

// LAUNCH_REDESIGN §4 `.halo` — a soft radial ember glow behind the flame, 260px. Sits a little
// below the flame's centre, where the fire's body is, rather than around its tip.
const HALO_SIZE = 260;
function FlameHalo() {
  return (
    <View style={styles.halo} pointerEvents="none">
      <Svg width={HALO_SIZE} height={HALO_SIZE}>
        <Defs>
          <RadialGradient id="lockInHalo" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="rgb(255,140,60)" stopOpacity={0.38} />
            <Stop offset="0.45" stopColor="rgb(255,122,47)" stopOpacity={0.1} />
            <Stop offset="0.7" stopColor="rgb(255,122,47)" stopOpacity={0} />
            <Stop offset="1" stopColor="rgb(255,122,47)" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={HALO_SIZE / 2} cy={HALO_SIZE / 2} r={HALO_SIZE / 2} fill="url(#lockInHalo)" />
      </Svg>
    </View>
  );
}

/** How often the "your people" count is re-read mid-session (same cadence as PeopleLockedInNudge). */
const PEOPLE_POLL_MS = 60_000;

/**
 * LAUNCH_REDESIGN §4 `.pres` — presence as plain text under the timer, not a pill. Same source and
 * rules as PeopleLockedInNudge (your people, get_people_active_now; reciprocal hide; polls only
 * while `active`), drawn as a line. When none of your people are live it draws `fallback`, the
 * app-wide presence line.
 */
function PresenceLine({ active, fallback }: { active: boolean; fallback: ReactNode }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!active) return;
    // Per-run flag, read only by THIS run's own callbacks — a dep change starts a fresh run with
    // its own flag, so nothing here gates work that should still land.
    let live = true;
    const load = () =>
      fetchPeopleActiveNow()
        .then((n) => {
          if (live) setCount(n && !n.youHidden ? n.count : 0);
        })
        .catch(() => {});
    void load();
    const t = setInterval(load, PEOPLE_POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [active]);

  if (!active || count <= 0) return <>{fallback}</>;
  return (
    <Text style={styles.presenceText} accessibilityRole="text">
      {count === 1
        ? '1 of your people is locked in right now'
        : `${count.toLocaleString('en-US')} of your people are locked in right now`}
    </Text>
  );
}

/**
 * <Screen>, with the safe area applied as plain padding from the ROOT provider instead of by a
 * native <SafeAreaView>.
 *
 * This route is a fullScreenModal (_layout.tsx), so on iOS it is a separately presented native
 * root. A native SafeAreaView inside it measures against that root, and the answer drifts between
 * presentations — enter, minimize, re-enter, and the header and footer were padded by the wrong
 * amount until they sat off the visible screen. It is the drawer bug from dce4996 in a different
 * modal. useSafeAreaInsets() reads the app-root provider, which is the window's insets and does
 * not resync per present.
 *
 * The inner View takes exactly the box the SafeAreaView's padding used to leave, so `style`,
 * `padded` and every absoluteFill child lay out as they did before. The ground and `overlay` still
 * sit outside it and stay full-bleed.
 */
function LockInScreenFrame({ style, padded = true, children, ...rest }: ComponentProps<typeof Screen>) {
  const insets = useSafeAreaInsets();
  return (
    <Screen
      {...rest}
      edges={[]}
      padded={false}
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={[styles.frame, padded && styles.framePadded, style]}>{children}</View>
    </Screen>
  );
}

function findUniversal(ranks: MyRank[]): MyRank | undefined {
  return ranks.find((r) => r.scope === 'universal');
}

// TL-1 §1 · camera permission, asked ONCE — the first time someone locks in with filming on. A
// "no" (or no camera at all) leaves the lock-in a plain timer, never a blocked one (Apple 5.1.1),
// and nothing asks again on its own: Settings → Timelapse says how to turn it back on.
//
// `explain` shows the in-app §6 explanation first (CameraExplainer); "Not now" there is a plain
// timer and counts as the one ask. The system prompt itself runs inside withPermissionPrompt: on
// Android it backgrounds the app, and honest time must not pause the brand-new session for it
// (device audit C: paused at 0:00:00, a false "you left" push, then the grace card).
async function cameraAllowed(
  prefs: TimelapsePrefs,
  mayAsk: boolean,
  explain?: () => Promise<boolean>
): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const { Camera } = require('expo-camera') as typeof import('expo-camera');
    const current = await Camera.getCameraPermissionsAsync();
    if (current.granted) return true;
    if (!mayAsk || prefs.cameraAsked || !current.canAskAgain) return false;
    await setTimelapsePrefs({ cameraAsked: true });
    if (explain && !(await explain())) return false;
    return (await withPermissionPrompt(() => Camera.requestCameraPermissionsAsync())).granted;
  } catch {
    return false;
  }
}

type NavState = { index?: number; routes: { name: string; state?: NavState }[] } | undefined;

/** Is the tab navigator anywhere in the stack along the focused path (i.e. something to dismiss to)? */
function tabsInStack(state: NavState): boolean {
  let s = state;
  while (s) {
    if (s.routes.some((r) => r.name === '(tabs)')) return true;
    s = s.routes[s.index ?? s.routes.length - 1]?.state;
  }
  return false;
}

export default function LockInScreenWithBoundary() {
  // A failed RPC on this screen (e.g. a stale PostgREST schema cache right after a migration —
  // this project has hit that exact class of bug before) must never trap the user on a frozen
  // screen with no way out. See error-boundary.tsx.
  //
  // QA3 (5b/5d): "Go home" used to be the boundary's default — reset the error, then
  // router.replace('/'). From inside this fullScreenModal that re-mounted LockInScreen for a frame
  // (whose start effect, with the session already stopped and `type` still in the params, starts a
  // brand-new session) while replace() stacked a second (tabs) navigator on the first. It now leaves
  // the way every other exit here does — dismiss the modal — and never re-mounts on the way out.
  // "Try again" still re-mounts, but may only RESUME a live session, never start one from params.
  const router = useRouter();
  const navRef = useNavigationContainerRef();
  const [retries, setRetries] = useState(0);
  return (
    <ErrorBoundary
      title="Something went wrong with this lock-in"
      onRetry={() => setRetries((n) => n + 1)}
      onExit={() => {
        if (navRef.isReady() && tabsInStack(navRef.getRootState() as NavState)) router.dismissTo('/');
        else router.replace('/');
      }}>
      <LockInScreen canStart={retries === 0} />
    </ErrorBoundary>
  );
}

function LockInScreen({ canStart }: { canStart: boolean }) {
  const router = useRouter();
  // Every way off this screen (Done, Share, minimize, bail-outs). It is a fullScreenModal over
  // (tabs), so leaving means DISMISSING back to the tabs already beneath it. It used to be
  // router.replace('/'), which swapped the modal for a second, fresh (tabs) navigator stacked on the
  // first (frozen) one: a white frame, a glitchy re-mount of Home, then the old stack behind it
  // (FIX-B). replace() only remains for a cold deep link with nothing beneath to dismiss to.
  //
  // Device audit C (Android): after a T4 return, Done left a blank purple screen (the root
  // background through a (tabs) that never drew) and Back left the app. dismissTo('/') did two
  // things in ONE action: pop this modal AND re-route the frozen (freezeOnBlur) tab navigator
  // beneath it to Home via nested params, while it was still frozen. Now it's two plain steps:
  //   1. pop back to (tabs) as it was (POP_TO with merge, so its params are untouched): an
  //      ordinary dismiss, which unfreezes the tabs as they regain focus;
  //   2. once this screen has actually unmounted (the pop is done), switch the now-live tab
  //      navigator to Home.
  // canDismiss() only says SOME stack can pop, not that (tabs) is beneath this modal, so the
  // state itself is asked; with no (tabs) beneath (a cold deep link) it's replace('/').
  const navRef = useNavigationContainerRef();
  const homeOnLeaveRef = useRef(false);
  useEffect(
    () => () => {
      if (homeOnLeaveRef.current) globalRouter.navigate('/');
    },
    []
  );
  const exitToHome = () => {
    if (navRef.isReady() && tabsInStack(navRef.getRootState() as NavState)) {
      homeOnLeaveRef.current = true;
      navRef.dispatch({ type: 'POP_TO', payload: { name: '(tabs)', merge: true } });
    } else {
      router.replace('/');
    }
  };
  const {
    type: typeParam,
    detail: detailParam,
    circleId: circleIdParam,
    // Gym only (PHILOI_UI_SPEC.md §23) — chosen in the goal picker's routine block, turned into
    // the workout itself once the session exists. Absent for every other goal type.
    routineId: routineIdParam,
    energy: energyParam,
    // The two-tap choice (0182). Absent when a session is started from somewhere that has not
    // been moved onto the new picker yet, in which case the server derives it from `type`.
    category: categoryParam,
    activity: activityParam,
    courseId: courseIdParam,
  } = useLocalSearchParams<{
    type?: string;
    detail?: string;
    circleId?: string;
    routineId?: string;
    energy?: string;
    category?: string;
    activity?: string;
    courseId?: string;
  }>();
  const { session, profile, refreshProfile } = useAuth();
  const {
    session: activeSession,
    loading: activeLoading,
    start,
    clear,
    pause: pauseSession,
    resume: resumeSession,
    reconcile: reconcileSession,
    endedRemotelyId,
  } = useActiveSession();
  // Pause (0218, mock 218). Paused time earns nothing server-side; everything below that reacts to
  // it — the frozen clock, the dimmed flame, the released wake lock —
  // is this screen agreeing with the server about what the session is doing.
  const paused = Boolean(activeSession?.pausedAt);
  const [pauseBusy, setPauseBusy] = useState(false);
  // Read-only. FocusNudgeSync in _layout owns arming and disarming — this screen only reports
  // whether it happened, because the shield has to survive navigating away from here.
  const focusNudgeOn = useFocusNudgeArmed();

  const [activeLockIns, setActiveLockIns] = useState<ActiveCircleLockIn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [stopping, setStopping] = useState(false);
  // Flips 12s into a start that hasn't resolved — reveals the manual way out below rather than
  // stranding the user on a modal with no back affordance (punchlist #42).
  const [startStalled, setStartStalled] = useState(false);
  const [photos, setPhotos] = useState<{ id: string; uri: string }[]>([]);
  const [galleryOpen, setGalleryOpen] = useState(false);
  // The in-session music swap (CODE_PROMPT_lockin_audio_midsession_switch.md §C). Mounted only
  // while open: the sheet reads the inventory to list the environments you own, and a live session
  // should not be paying for that fetch on a screen you might never touch.
  const [audioSheetOpen, setAudioSheetOpen] = useState(false);
  // The finished gym workout (exercises, top sets, PRs), read back once the check-in exists so
  // the done screen can offer it as part of the lock-in data — private or posted (§23).
  const [workoutRecap, setWorkoutRecap] = useState<WorkoutRecap | null>(null);
  // 0 = resolved-done or not-yet-resolved; 1/2 = which of the two tooltips is showing.
  const [tutorialStep, setTutorialStep] = useState<0 | 1 | 2>(0);

  const [posted, setPosted] = useState(false);
  const [postedCheckIn, setPostedCheckIn] = useState<CheckIn | null>(null);
  const [rankBefore, setRankBefore] = useState<MyRank | undefined>(undefined);
  const [rankAfter, setRankAfter] = useState<MyRank | undefined>(undefined);
  const [streakBefore, setStreakBefore] = useState(0);
  const [streakAfter, setStreakAfter] = useState(0);
  // Set only when this exact stop is the one that crosses the daily flame meter to 100%
  // (PHILOI_UI_SPEC.md §13) — never on later same-day lock-ins, which still earn normal XP but
  // don't re-trigger the celebration. (The rank-up forge that used to show first is retired, FIX-B.)
  const [fireCompleteInfo, setFireCompleteInfo] = useState<{
    bonusXp: number;
    bonusEmbers: number;
    embersBefore: number;
    day: string;
  } | null>(null);
  const [fireSharing, setFireSharing] = useState(false);
  // Snapshot of activeSession's circle at the moment Stop succeeds — clear() (called right
  // after a successful stop, so the mini-map/home update immediately) wipes activeSession
  // before this screen's own Done-recap render happens, so this is captured separately.
  const [doneCircleId, setDoneCircleId] = useState<string | null>(null);
  const [doneCircleName, setDoneCircleName] = useState<string | null>(null);
  // QA 2026-12-15: the map knew you were at Lazaridis Hall, the lock-in never said so. The engine's
  // auto check-in (2 min inside a spot, precise GPS) is the source; Ghost mode hides it, as on the
  // map. Only you see this line — the server stamps the same place privately (0316 check_in_places).
  const locationEngine = useLocationEngine();
  const placeName = !locationEngine.ghost ? (locationEngine.checkedIn?.name ?? null) : null;
  const [donePlace, setDonePlace] = useState<string | null>(null);
  // The cheers this session received, for the v2 Session Done (agents/11). get_my_lockin_cheers
  // only answers while the session is ACTIVE and useLockInCheers drops them the moment it isn't, so
  // they are snapshotted at Stop, the same way the circle is above.
  const [doneCheers, setDoneCheers] = useState<ReceivedCheer[]>([]);

  // ── TIMELAPSE (TL-1) ──
  // 'camera' films the session (T1–T3); 'timer' is the plain lock-in. Every fresh solo start from the
  // picker films by default; Room / campfire starts begin as a timer with a "Film this one" chip;
  // anything that RESUMES a session (widget, Live Activity, notification, Cindy, an auto Strava/
  // Health lock-in, which the server starts) never opens the camera — those land here without a
  // fresh start. Gym is left out: the phone is in a pocket and the set-clip recorder owns the camera.
  const [lockMode, setLockMode] = useState<'camera' | 'timer'>('timer');
  const [tlPrefs, setTlPrefs] = useState<TimelapsePrefs | null>(null);
  const [filmChip, setFilmChip] = useState(false);
  const [clip, setClip] = useState<{ sessionId: string; seqs: number[]; times: number[]; seconds: number; label: string } | null>(null);
  const [clipDone, setClipDone] = useState(false);
  const honest = useTimelapseSession();
  // The pending answer to CameraExplainer, while it's up. A function in state, so set it with the
  // updater form.
  const [cameraExplainer, setCameraExplainer] = useState<((allow: boolean) => void) | null>(null);
  const explainCamera = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        setCameraExplainer(() => (allow: boolean) => {
          setCameraExplainer(null);
          resolve(allow);
        });
      }),
    []
  );

  // The off-screen 9:16 share cards — mounted (but never visible) as soon as their celebration
  // is set, so they're already laid out and ready to capture by the time the user actually
  // taps Share.
  const fireCardRef = useRef<View>(null);
  // The story sticker (CODE_PROMPT story-share sticker) — the done screen's own share. Its sheet
  // owns the preview, the capture and the Instagram hand-off.
  const [stickerOpen, setStickerOpen] = useState(false);

  // Slow ink->coral color breathe on the running timer — a quiet "this is live" signal
  // distinct from SessionFlame's own flick (kept separate to avoid prop-drilling a shared value).
  const reduceMotion = useReduceMotion();
  const timerPulse = useSharedValue(0);
  useEffect(() => {
    // Paused rests too: a pulsing clock that isn't moving reads as a live one. Assigning the value
    // cancels the running repeat.
    if (reduceMotion || paused) {
      // Rest at 0 = plain ink, the same color the pulse spends most of its cycle at.
      timerPulse.value = 0;
      return;
    }
    timerPulse.value = withRepeat(withSequence(withTiming(1, { duration: 1400 }), withTiming(0, { duration: 1400 })), -1, false);
  }, [timerPulse, reduceMotion, paused]);
  const timerPulseStyle = useAnimatedStyle(() => ({
    color: interpolateColor(timerPulse.value, [0, 1], [Colors.ink, Colors.navEmber2]),
  }));

  // Landing here IS the "press to start" action, unless there's already an active session
  // (e.g. reopened from a "still here?" notification, or resumed from the mini-map) — that
  // always wins over the incoming params, since a user can only ever have one active session
  // (enforced server-side, and now also reflected app-wide via ActiveSessionProvider).
  //
  // startHandledRef guards against a real bug: clear() (called from handleStop, right after a
  // successful stop) sets activeSession back to null while typeParam/detailParam/circleIdParam
  // are still sitting in the route params (they don't clear themselves) — without this guard,
  // activeSession flipping to null re-triggers this effect, activeSession is falsy again, and
  // it happily calls start() a second time with the same stale params, spawning a phantom
  // session right after Stop. The ref makes the start/resume decision fire at most once per
  // mount; `posted || stopping` is a second, redundant belt-and-suspenders check for the same
  // window (once a stop is underway or done, this effect should never do anything more).
  const startHandledRef = useRef(false);
  // TRUE for as long as this screen is on-screen — deliberately NOT the old per-effect-run
  // `let mounted` flag. That flag was set false by the effect's CLEANUP, which React runs on
  // every dep change, not just unmount; `start()` below sets activeSession (a dep), so the
  // in-flight run was routinely marked "stale" the instant it succeeded. Everything after the
  // await then short-circuited — including `finally { setLoading(false) }` — while
  // startHandledRef.current, already claimed, blocked the re-run from ever retrying. Result:
  // `loading` pinned true forever on the "Starting your session…" screen with no way out
  // (punchlist #42, the gym freeze — gym hit it hardest because its own start_workout effect
  // fires in the same commit and adds the extra render that loses the race). Unmount is the
  // only thing that should silence this work, so that's what this tracks.
  const screenMountedRef = useRef(true);
  useEffect(() => {
    screenMountedRef.current = true;
    return () => {
      screenMountedRef.current = false;
    };
  }, []);
  // Read inside the async body instead of via the dep array — this effect is "at most once per
  // mount" by construction (startHandledRef), so re-running it on every activeSession change
  // bought nothing and caused the churn above.
  const activeSessionRef = useRef(activeSession);
  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);
  useEffect(() => {
    if (activeLoading || !session) return;
    if (posted || stopping) return;
    if (startHandledRef.current) return;
    (async () => {
      // Claimed immediately, before any await — "at most once per mount" regardless of which
      // branch below ends up running or how long it takes.
      startHandledRef.current = true;
      try {
        let tutorialDone = await isFirstLockInTutorialDone();
        // The flag is device-scoped and only set by a stop on this mount, so an idle auto-stop
        // (0271), a stop from the notification, or a fresh install left it unset and the two
        // tooltips replayed for people who have locked in plenty. Anyone with a streak on record
        // has done this before — they never see it, and the flag catches up.
        if (!tutorialDone) {
          const streak = await fetchMyStreak(session.user.id).catch(() => null);
          if (streak && streak.longest_streak > 0) {
            tutorialDone = true;
            void markFirstLockInTutorialDone();
          }
        }
        if (!screenMountedRef.current) return;
        if (!tutorialDone) {
          setTutorialStep(1);
          track('first_lock_in_tutorial_shown', {});
        }

        if (!activeSessionRef.current) {
          if (typeParam && canStart) {
            await start(
              typeParam as GoalType,
              detailParam ?? null,
              circleIdParam ?? null,
              categoryParam
                ? {
                    category: categoryParam as LockInCategory,
                    activity: (activityParam as FitnessActivity | undefined) ?? null,
                    courseId: courseIdParam ?? null,
                  }
                : undefined
            );
            if (!screenMountedRef.current) return;
            // "Ignite" (PHILOI_UI_SPEC.md §22) — only for a genuinely NEW session, never on
            // resuming an existing one (e.g. reopened from a "still here?" notification).
            fireIgnite();
            // TL-1 §1: a fresh start is the only thing that opens the camera.
            const prefs = await getTimelapsePrefs();
            if (!screenMountedRef.current) return;
            setTlPrefs(prefs);
            const isGymStart = typeParam === 'gym' || activityParam === 'strength';
            if (prefs.film && canMakeClips() && !isGymStart) {
              if (circleIdParam) setFilmChip(true);
              else if (await cameraAllowed(prefs, true, explainCamera)) {
                if (screenMountedRef.current) setLockMode('camera');
              }
            }
          } else {
            setError('No active lock-in session to resume.');
          }
        } else {
          // RESUMING (minimise → back, relaunch, widget, notification). Never a new camera start —
          // but a session that was already filming carries on filming, if the camera is still ours.
          const current = activeSessionRef.current;
          const prefs = await getTimelapsePrefs();
          if (!screenMountedRef.current || !current) return;
          setTlPrefs(prefs);
          const store = getTimelapseSession();
          const wasFilming =
            store.sessionId === current.id ? store.mode === 'camera' : listFrameSeqs(current.id).length > 0;
          if (wasFilming && canMakeClips() && (await cameraAllowed(prefs, false))) {
            if (screenMountedRef.current) setLockMode('camera');
          }
        }
      } catch (e) {
        if (screenMountedRef.current) setError(getErrorMessage(e, 'Could not start your session.'));
      } finally {
        if (screenMountedRef.current) setLoading(false);
      }
    })();
    // categoryParam/activityParam/courseIdParam are read once at start, exactly like
    // routineId/energy above: they are route params that outlive the start they configured, and
    // re-running this when one changes would spawn a second session for the same screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [activeLoading, session, typeParam, detailParam, circleIdParam, start, posted, stopping]);

  const starting = loading || activeLoading || !activeSession;

  // HonestTimeSync (root) decides camera-vs-timer rules on leaving the app from this.
  const activeSessionId = activeSession?.id ?? null;
  useEffect(() => {
    if (activeSessionId) setSessionMode(activeSessionId, lockMode);
  }, [activeSessionId, lockMode]);

  /** T1/T3 "Camera off": a plain timer for the rest of this session; frames so far are kept. */
  const cameraOff = useCallback(() => setLockMode('timer'), []);
  const flipCamera = useCallback(() => {
    setTlPrefs((prev) => {
      const facing = prev?.facing === 'front' ? 'back' : 'front';
      void setTimelapsePrefs({ facing });
      return prev ? { ...prev, facing } : prev;
    });
  }, []);
  const countdownDone = useCallback(() => {
    if (tlPrefs && !tlPrefs.firstRunDone) {
      void setTimelapsePrefs({ firstRunDone: true });
    }
  }, [tlPrefs]);
  /** Room starts: "Film this one" — the first-time permission ask applies here too. */
  async function filmThisOne() {
    const prefs = tlPrefs ?? (await getTimelapsePrefs());
    setFilmChip(false);
    if (await cameraAllowed(prefs, true, explainCamera)) setLockMode('camera');
  }
  useEffect(() => {
    if (!starting) return;
    const timer = setTimeout(() => setStartStalled(true), 12000);
    // Cleared rather than reset via setState — once the start resolves this effect simply stops
    // arming the timer, and `starting && startStalled` at the render site is what gates the
    // escape hatch, so there's no synchronous state write in an effect body here.
    return () => clearTimeout(timer);
  }, [starting]);

  // "Locked in with you" (PHILOI_UI_SPEC.md §13) — everyone RLS lets you see locked in right now:
  // campfire-mates AND accepted friends (0233), in a solo session as much as a campfire one. It used
  // to be this campfire's sessions only, so a solo lock-in showed nobody. The campfire interior keeps
  // fetchActiveCircleLockIns — that view is deliberately that-campfire-only. This campfire's people
  // sort first, then the longest-running. Polling, not Realtime Presence (see the lock-in build plan
  // for why: no existing Presence usage in this codebase yet).
  //
  // Gated on focus/foreground: a session outlives this screen, so without that the app would keep
  // asking the server who else is here every 20s for the entire length of a two-hour lock-in spent
  // in another app. The gate refetches on return, which is the only moment the answer is read.
  const circleId = activeSession?.circleId ?? null;
  const pollParticipants = useCallback(async () => {
    if (!session) return;
    try {
      const active = await fetchMyVisibleActiveLockIns(session.user.id);
      const here = (a: ActiveCircleLockIn) => (circleId != null && a.session.circle_id === circleId ? 0 : 1);
      setActiveLockIns(
        active.sort((a, b) => here(a) - here(b) || a.session.started_at.localeCompare(b.session.started_at))
      );
    } catch {
      // Ambient presence is a nice-to-have — a failed poll shouldn't surface an error to the user.
    }
  }, [session, circleId]);
  useGatedInterval(pollParticipants, PARTICIPANTS_POLL_MS, Boolean(session));

  // The live workout log (PHILOI_UI_SPEC.md §23). `mode` on the active session already routes
  // gym here (see active-session-context.tsx) — this is the logger that hook was reserved for.
  const isGym = activeSession?.goalType === 'gym';
  // B2.3 — the session's two-tap category, off the session row (so re-entry after minimize still
  // says "Deep Work"); the start param covers the first frame before the row lands.
  const activeCategory: LockInCategory | null =
    activeSession?.category ??
    (isLockInCategory(categoryParam) ? categoryParam : null);
  const {
    workout,
    loading: workoutLoading,
    refetch: refetchWorkout,
    logSet,
    removeSet,
    patchSetClip,
    addExercise,
    replaceExercise,
    removeExercise,
    moveExercise,
  } = useActiveWorkout(Boolean(isGym) && !posted);

  // start_workout is idempotent by design, so this runs on BOTH paths that can land here with a
  // gym session: a fresh start (creating the workout from the picked routine + energy) and a
  // resume after the app was closed mid-session (returning the workout already in progress).
  // Once per session id — routineId/energy are stale route params that outlive the start, same
  // hazard startHandledRef guards above.
  const gymStartedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeSession || !isGym || posted || stopping) return;
    if (gymStartedRef.current === activeSession.id) return;
    gymStartedRef.current = activeSession.id;
    const sessionId = activeSession.id;
    (async () => {
      try {
        await startWorkout(sessionId, routineIdParam ?? null, (energyParam as WorkoutEnergy) ?? 'same');
      } catch (e) {
        if (screenMountedRef.current) setError(getErrorMessage(e, 'Could not set up your workout.'));
      }
      // Unconditional (same fix as the start effect above): this used to be gated on a
      // per-effect-run `mounted` flag that the cleanup cleared on any dep change, so a single
      // extra render between start_workout being called and it returning left `workout` null
      // forever — a gym session stuck on an empty log with no exercises and no way to add any,
      // since gymStartedRef had already been claimed. useActiveWorkout's own setState is the
      // right place to be unmount-safe, not this call site.
      if (screenMountedRef.current) await refetchWorkout();
    })();
  }, [activeSession, isGym, posted, stopping, routineIdParam, energyParam, refetchWorkout]);

  // Credited seconds — paused time excluded, frozen while paused — so the flare tier below and
  // Cindy's milestones can't advance on a break (0218).
  const elapsedSeconds = useElapsedSeconds(activeSession ?? null);
  // How hard the equipped flare burns right now — it starts near-invisible and steps up at
  // 15/30/60 minutes of THIS session. Derived here rather than inside the renderer because this
  // screen already re-renders every second for the clock, so the ramp costs nothing extra, and
  // because the caption under the timer has to read the same tier the aura is drawing at.
  const flareTier = flareTierForMinutes(elapsedSeconds / 60);

  // ── HOLD THE SCREEN ON (COSMETIC_UI_FIXES §7) ──
  //
  // The reported bug is that a lock-in quietly dies: the display auto-sleeps mid-session and the
  // flare, the flame and the ambient loop all stop at the same instant, because all three are
  // driven by things a sleeping screen suspends. Every cosmetic on this screen is undercut by it,
  // and the user's own read of the moment is that the app broke.
  //
  // activateKeepAwakeAsync/deactivateKeepAwake rather than `useKeepAwake()`: the hook holds the
  // lock for as long as the component is mounted, unconditionally, and this has to be gated on
  // BOTH an actually-running session and the user's preference — neither of which a hook call at
  // the top of the component can express. The tag is explicit so this lock is the only one this
  // screen releases, whatever else in the app might hold one.
  //
  // Failures are swallowed. A device that cannot take a wake lock is a device where the session
  // still runs; it is not a reason to put an error on top of someone's timer.
  //
  // This covers auto-sleep. The other half — a manually locked phone or a backgrounded app — was
  // flagged here as not built, and now is (#147): shouldPlayInBackground in sound.ts plus
  // UIBackgroundModes:['audio'] and the Android media-playback service in app.config. It needed a
  // native rebuild, which is why it landed as its own bundle rather than with the wake lock.
  //
  // FOCUS IS THE THIRD CONDITION, and it was the missing one. Backgrounding needs no handling —
  // this resolves to FLAG_KEEP_SCREEN_ON on Android and `isIdleTimerDisabled` on iOS, both of
  // which the OS scopes to a foreground window on its own — but BLUR is not backgrounding. A
  // session outlives this screen, so starting one and then walking into a campfire left the
  // display pinned on for the rest of the session, for a timer that was no longer on it.
  //
  // Nothing above is given up by this. The argument for the wake lock is that a sleeping screen
  // stops the flare, the flame and the ambient loop — and the first two are not being drawn when
  // this screen is not the visible one, while the third plays in the background regardless (#147).
  const keepScreenAwake = useKeepScreenAwakePref();
  const lockInFocused = useIsFocused();
  //
  // PAUSE IS THE FOURTH. They've stepped away, so the screen is allowed to sleep; resume takes the
  // lock back. The cleanup below is what releases it on the pause.
  //
  // TAB VISIBILITY IS THE FIFTH, and web only (always true on native). On web this is the Screen
  // Wake Lock API, which the browser drops whenever the tab is hidden and never re-takes; keying on
  // visibility re-takes it when they come back to the tab.
  const tabVisible = useDocumentVisible();
  useEffect(() => {
    if (!activeSession || !keepScreenAwake || !lockInFocused || paused || !tabVisible) return;
    activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    return () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    };
  }, [activeSession, keepScreenAwake, lockInFocused, paused, tabVisible]);

  // The real spendable balance (ember_wallet via get_inventory) — see the note at the
  // embersBeforeSnapshot capture below.
  const { embers: walletEmbers, refetch: refetchInventory } = useInventory();
  const flareEquipped = useFlareEquipped();
  // ── CINDY, mid-session (CINDY_SPEC "Entry points — Lock-in", mock 117 §C) ──
  // Consent gates both halves, the same way home does: no consent means no bubble, no fetch, and
  // a flame that behaves exactly as it did before she existed.
  // ── "N studying right now" (CODE_PROMPT_live_presence_counter.md) ──
  // Event-driven end to end: one 45s heartbeat, a broadcast subscription that is idle until the
  // number moves, and nothing at all once this screen blurs. Passing null while stopping/posted
  // sends the goodbye immediately rather than waiting for the server's reaper, so the people
  // still locked in see the count tick down within one 30s tick of the Stop being tapped.
  // Paused counts as not-studying: null sends the same immediate goodbye a Stop does, and resume
  // re-joins on the next beat.
  const presence = useLockInPresence(activeSession && !stopping && !posted && !paused ? activeSession.id : null);

  // ── Lock-in cheers (0270, mock 298) ── friends live right now, bottom-left; their cheers and
  // lines land as a quiet banner over the timer and a tally under it. Paused still counts as
  // live: the session hasn't ended, so the thread stays open.
  const {
    friends: cheerFriends,
    cheers: cheersReceived,
    unreadTotal: cheerUnread,
    banners: cheerBanners,
    inboundSeq: cheerInboundSeq,
    dismissBanner: dismissCheerBanner,
    markCheered,
    markThreadRead,
    refetch: refetchCheers,
  } = useLockInCheers({ live: Boolean(activeSession) && !posted, banners: !posted });
  const [cheersOpen, setCheersOpen] = useState(false);
  // One "Locked in with you" on screen: the body-double strip opens cheers when a friend is
  // cheerable, instead of a second pill beside it.
  const stripCheers = cheerFriends.length > 0 ? { unread: cheerUnread, onPress: () => setCheersOpen(true) } : undefined;
  const cheersSheet = (
    <LockInCheersSheet
      visible={cheersOpen}
      onClose={() => setCheersOpen(false)}
      friends={cheerFriends}
      meId={session?.user.id ?? null}
      meLive={Boolean(activeSession) && !posted}
      inboundSeq={cheerInboundSeq}
      onCheered={markCheered}
      onThreadRead={markThreadRead}
      onChanged={refetchCheers}
    />
  );

  const { consented: cindyConsented, bubbleEnabled } = useCindy();
  const [cindySheetOpen, setCindySheetOpen] = useState(false);
  const { line: cindyLine, dismiss: dismissCindyLine, notePr } = useCindyLockInLine({
    enabled: cindyConsented && bubbleEnabled && !posted && !stopping && !paused,
    sessionId: activeSession?.id ?? null,
    elapsedSeconds,
  });

  // ── "How am I doing?" answers HERE (mock 117 §C) ──
  // A status check is read-only and one sentence long, so pushing /cindy for it turned a glance
  // into a detour — the exact thing the quick-sheet exists to avoid. `note` still goes to chat
  // because she has to take the note conversationally, and chat is chat.
  //
  // The request counter is what makes dismissing mid-flight mean it: a reply that lands after the
  // user closed the bubble (or asked again) is dropped rather than re-opening something they just
  // took away.
  const cindyStatusReq = useRef(0);
  const [cindyStatus, setCindyStatus] = useState<CindyStatusState>({ phase: 'idle' });

  function dismissCindyStatus() {
    cindyStatusReq.current += 1;
    setCindyStatus({ phase: 'idle' });
  }

  async function askCindyStatus() {
    const req = ++cindyStatusReq.current;
    setCindyStatus({ phase: 'pending' });
    try {
      const reply = await sendToCindy(CINDY_STATUS_ASK);
      if (cindyStatusReq.current !== req) return;
      const text = reply.text?.trim();
      setCindyStatus(text ? { phase: 'answered', text } : { phase: 'failed' });
      track('cindy_lockin_status_result', { ok: Boolean(text) });
    } catch {
      // Never a dead tap and never a stuck spinner: the bubble says so, and tapping it opens the
      // full chat with the same question prefilled — the pre-inline behaviour, kept as the escape
      // hatch rather than as the default.
      if (cindyStatusReq.current !== req) return;
      setCindyStatus({ phase: 'failed' });
      track('cindy_lockin_status_result', { ok: false });
    }
  }

  function handleCindyQuickAction(action: CindyQuickAction) {
    setCindySheetOpen(false);
    track('cindy_lockin_quick_action', { action, inline: action === 'status' });
    if (action === 'status') {
      void askCindyStatus();
      return;
    }
    // "Add a note" is deliberately conversational (§C: she takes the note in chat) — the
    // in-session caption field the §13 redesign moved to the done screen does not come back here.
    const ask = action === 'note' ? 'add a note to my current lock-in' : null;
    router.push(ask ? `/cindy?ask=${encodeURIComponent(ask)}` : '/cindy');
  }

  // ONE bubble over the flame, never two stacked on it. An inline answer outranks the proactive
  // line because the user just asked for it; the proactive line comes back once it is dismissed.
  //
  // Deliberately not gated on `bubbleEnabled`: that preference governs lines she volunteers, and
  // this is one the user explicitly requested.
  const cindyBubbleMessage =
    cindyStatus.phase === 'pending'
      ? CINDY_STATUS_PENDING
      : cindyStatus.phase === 'answered'
        ? cindyStatus.text
        : cindyStatus.phase === 'failed'
          ? CINDY_STATUS_FAILED
          : cindyLine;
  const cindyBubbleIdle = cindyStatus.phase === 'idle';

  function handleCindyBubblePress() {
    if (cindyStatus.phase === 'failed') {
      dismissCindyStatus();
      router.push(`/cindy?ask=${encodeURIComponent(CINDY_STATUS_ASK)}`);
      return;
    }
    setCindySheetOpen(true);
  }

  // A personal record is the one milestone the clock cannot predict, so the logger tells her.
  // Wrapping logSet rather than reaching into useActiveWorkout keeps the server's `is_pr` verdict
  // the single source of truth — this only listens to it.
  async function handleLogSet(workoutExerciseId: string, weight: number | null, reps: number) {
    const set = await logSet(workoutExerciseId, weight, reps);
    if (set.is_pr) notePr();
    return set;
  }

  async function handlePauseToggle() {
    if (!activeSession || pauseBusy || stopping) return;
    setPauseBusy(true);
    setError(null);
    try {
      await (paused ? resumeSession() : pauseSession());
    } catch (e) {
      if (screenMountedRef.current) setError(getErrorMessage(e, paused ? 'Could not resume.' : 'Could not pause.'));
    } finally {
      if (screenMountedRef.current) setPauseBusy(false);
    }
  }

  async function takePhoto() {
    if (photos.length >= MAX_PHOTOS) return;
    setError(null);
    try {
      // Both hand the screen to the system (the prompt, then the camera app), which backgrounds
      // Philoi on Android — flagged so honest time doesn't pause the session for its own photo.
      const permission = await withPermissionPrompt(() => ImagePicker.requestCameraPermissionsAsync());
      if (!permission.granted) {
        setError('Philoi needs camera access to add a photo.');
        return;
      }
      const result = await withPermissionPrompt(() =>
        ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
      );
      if (result.canceled || !result.assets[0]) return;

      // Resize + compress before it ever touches state — these are the images that bounce
      // around the screen for the rest of the session, so keeping them small keeps that
      // animation cheap, and it's the size that eventually uploads at Stop time too.
      const manipulated = await ImageManipulator.manipulateAsync(
        result.assets[0].uri,
        [{ resize: { width: 1600 } }],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
      );
      setPhotos((prev) => [...prev, { id: Crypto.randomUUID(), uri: manipulated.uri }]);
    } catch (e) {
      setError(getErrorMessage(e, 'Could not open the camera.'));
    }
  }

  function removePhoto(id: string) {
    setPhotos((prev) => prev.filter((p) => p.id !== id));
  }

  async function handleStop() {
    if (!activeSession || !session) return;
    setStopping(true);
    setError(null);
    // Close the camera first so no still lands after the snapshot below (and the dim lifts).
    const modeBeforeStop = lockMode;
    setLockMode('timer');
    try {
      // The WALLET balance, not profiles.embers (Ember pass §4). These were two different
      // numbers pretending to be one currency: the daily-fire trigger in 0065 pays into
      // ember_wallet, which is what the shop, boxes and Forge Pass all spend from, while
      // profiles.embers is a legacy counter nothing credits any more. The celebration was
      // counting up from the legacy figure — so a user with thousands of real embers watched
      // the fire bonus land on a balance of 40.
      //
      // Still snapshotted up front: refetch() after the stop replaces this with the POST-bonus
      // balance, and the counter animation needs the pre-bonus number to count FROM.
      const embersBeforeSnapshot = walletEmbers;
      const [ranksBefore, streakBefore] = await Promise.all([
        fetchMyRanks().catch(() => [] as MyRank[]),
        fetchMyStreak(session.user.id).catch(() => ({ current_streak: 0, longest_streak: 0 })),
      ]);
      const wasFirstEver = streakBefore.current_streak === 0 && streakBefore.longest_streak === 0;
      const goalType = activeSession.goalType;

      // No caption here: the §13 redesign took the field off this screen, and it now lives on the
      // done screen next to "Post to the campfire" (written via set_my_check_in_caption, migration
      // 0048) — you caption a session once you know how it went, at the moment you decide who
      // sees it. stopLockInSession's `caption` param stays optional for that reason.
      const checkIn = await stopLockInSession({
        sessionId: activeSession.id,
        userId: session.user.id,
        goalType,
        photoUris: photos.map((p) => p.uri),
      });
      // TL-1 T5: a session with stills becomes a clip first (Camera off mid-way keeps what was filmed).
      void clearHonestPause();
      // 22_FIX §B: under MIN_CLIP_STILLS (a lock-in of ~20 s or less) there's no clip at all — the
      // stills go and the regular Done screen shows.
      const filmed = canMakeClips() ? listFrameSeqs(activeSession.id) : [];
      if (filmed.length > 0 && !canMakeClip(filmed.length)) deleteSessionFrames(activeSession.id);
      if (canMakeClip(filmed.length)) {
        setClip({
          sessionId: activeSession.id,
          seqs: filmed,
          times: readCaptureTimes(activeSession.id, filmed),
          seconds: checkIn.duration_seconds ?? 0,
          label: `${sessionLabel(activeSession.goalType, activeSession.category)}${
            activeSession.goalDetail ? ` · ${activeSession.goalDetail}` : ''
          }`,
        });
      }

      // The session's closing beat (PUNCHLIST_12/13). Order matters: the ambient loop is torn down
      // FIRST so the sting lands in silence rather than fighting a bonfire crackle that's still
      // running. LoadoutSync would stop the loop anyway once activeSession clears, but that's a
      // render away — too late for a sting firing on this tick.
      stopEquippedAmbient();
      // This session's audio choice dies with this session (COSMETIC_UI_FIXES §6.2). Cleared HERE
      // rather than inside stopEquippedAmbient(), which also runs as LoadoutSync's effect cleanup
      // on the very render that starts the next session — clearing there would wipe the choice the
      // start sheet had just made, a frame before it was read.
      clearSessionAudioChoice();
      playEquippedSfx('sfx_stop');

      // The gym log was already persisted set-by-set; stop_lock_in_session bound it to this
      // check-in and rolled it up, so this reads back the finished summary (including whether
      // the "dialed" brag was actually earned — see §23's honest-brag rule).
      if (goalType === 'gym') {
        setWorkoutRecap(await fetchWorkoutRecap(checkIn.id).catch(() => null));
      }

      // A time-counted custom goal (design-mocks/74) is fed by exactly this: a finished lock-in
      // whose detail matches the goal's name. Idempotent per check-in server-side, and swallowed
      // on failure — a goal that misses a credit is a bad day, a stop that fails because of one
      // is a lost session.
      creditLockInTimeGoals(checkIn.id).catch(() => {});

      const [streakAfter, ranksAfter] = await Promise.all([
        fetchMyStreak(session.user.id).catch(() => streakBefore),
        fetchMyRanks().catch(() => [] as MyRank[]),
      ]);

      const universalBefore = findUniversal(ranksBefore);
      const universalAfter = findUniversal(ranksAfter);
      // No rank-up forge any more (FIX-B; ranks are retired in FIX-H). A stop goes straight to the
      // flame-meter payout or the done screen.

      // Did THIS stop cross the daily flame meter? just_completed is only true on the exact
      // call that transitions completed false->true, so later same-day lock-ins never
      // re-trigger this even though they still call the same RPC (§13).
      // The daily fire retired with the economy (0329): under v2 it is never asked for, so a stop
      // can't land on its payout.
      const dailyFire = ECONOMY_V2_ENABLED ? null : await fetchOrCreateDailyFire().catch(() => null);
      if (dailyFire?.just_completed) {
        setFireCompleteInfo({
          bonusXp: dailyFire.bonus_xp,
          bonusEmbers: dailyFire.bonus_embers,
          embersBefore: embersBeforeSnapshot,
          day: dailyFire.day,
        });
      }

      setRankBefore(universalBefore);
      setRankAfter(universalAfter);
      setStreakBefore(streakBefore.current_streak);
      setStreakAfter(streakAfter.current_streak);
      setPostedCheckIn(checkIn);
      // Snapshot before clear() wipes activeSession, then clear immediately — the session is
      // done server-side, so the mini-map/home should stop reflecting it right away, even
      // while this screen still shows the recap.
      setDoneCircleId(activeSession.circleId);
      setDoneCircleName(activeSession.circleName);
      setDonePlace(placeName);
      setDoneCheers(cheersReceived);
      clear();
      setPosted(true);

      if (wasFirstEver) track('first_check_in', { goal_type: goalType });

      // Tutorial completes on the real action (a successfully stopped lock-in), not on
      // dismissing tooltip chrome — see tutorial.ts.
      if (tutorialStep > 0) {
        setTutorialStep(0);
        await markFirstLockInTutorialDone();
        track('first_lock_in_tutorial_completed', { goal_type: goalType });
      }

      await refreshProfile();
      // The wallet moves server-side when the daily-fire trigger pays out, and nothing else on
      // this screen would notice — without this the balance stays stale until a cold reload, which
      // is the same "my purchase did nothing" class of bug punchlist 8 §3 fixed for the shop.
      await refetchInventory();
    } catch (e) {
      setLockMode(modeBeforeStop);
      setError(getErrorMessage(e, 'Could not end your session.'));
      // A session the sweep already closed can never be stopped — find that out rather than
      // leaving Stop to fail on every tap.
      void reconcileSession();
    } finally {
      setStopping(false);
    }
  }

  async function handleShareFireComplete() {
    if (!fireCompleteInfo) return;
    setFireSharing(true);
    try {
      await shareFireCompleteStory(fireCardRef);
    } finally {
      setFireSharing(false);
    }
  }

  // TL-1 T5: a filmed session's Done screen is the clip; leaving it continues to Session Done.
  if (posted && postedCheckIn && clip && !clipDone && session) {
    return (
      <View style={styles.timelapseRoot}>
        <TimelapseClipScreen
          sessionId={clip.sessionId}
          seqs={clip.seqs}
          times={clip.times}
          sessionSeconds={clip.seconds}
          label={clip.label}
          checkInId={postedCheckIn.id}
          userId={session.user.id}
          handle={profile?.handle ?? null}
          xpEarned={postedCheckIn.xp_earned}
          onDone={() => setClipDone(true)}
        />
      </View>
    );
  }

  // TL-1 T4: back from a pause honest time made — Resume / Finish here, or finish when time's up.
  const honestPause =
    honest.returnState && honest.honest && activeSession && honest.honest.sessionId === activeSession.id && !posted
      ? honest.honest
      : null;
  const cameraExplainerNode = cameraExplainer ? <CameraExplainer onAnswer={cameraExplainer} /> : null;
  const graceNode = honestPause ? (
    <GraceCard
      pausedAtMs={honestPause.pausedAtMs}
      busy={stopping || pauseBusy}
      onResume={() => {
        void clearHonestPause();
        if (paused) void handlePauseToggle();
      }}
      onFinish={() => void handleStop()}
      onExpire={() => void handleStop()}
    />
  ) : null;

  // v2 (UI_V2): EVERY stop lands on Session Done. The daily-fire payout below is the retired
  // economy's screen — embers to claim, a rank bar, a placement card (ECONOMY_V2 rides UI_V2) — and
  // it was what QA saw instead of Session Done on the day's first stop. The crossing is still
  // recorded server-side by fetchOrCreateDailyFire; only the payout screen is skipped.
  if (!UI_V2 && posted && postedCheckIn && fireCompleteInfo) {
    return (
      <LockInScreenFrame dark>
        <FlameMeterComplete
          displayName={profile?.display_name ?? 'You'}
          goalType={postedCheckIn.goal_type}
          goalDetail={postedCheckIn.goal_detail}
          durationSeconds={postedCheckIn.duration_seconds ?? 0}
          checkInId={postedCheckIn.id}
          xpEarned={postedCheckIn.xp_earned}
          bonusXp={fireCompleteInfo.bonusXp}
          bonusEmbers={fireCompleteInfo.bonusEmbers}
          embersBefore={fireCompleteInfo.embersBefore}
          day={fireCompleteInfo.day}
          rankBefore={rankBefore}
          rankAfter={rankAfter}
          circleId={doneCircleId}
          circleName={doneCircleName}
          onShare={handleShareFireComplete}
          sharing={fireSharing}
          onDone={exitToHome}
        />
        <View style={styles.offscreenCard} pointerEvents="none">
          <FireShareCard
            ref={fireCardRef}
            handle={profile?.handle ?? null}
            streakDays={streakAfter}
            // Ranks are retired under economy v2: no rank hex on the card.
            tier={ECONOMY_V2_ENABLED ? undefined : (rankAfter?.tier ?? 'bronze')}
            division={ECONOMY_V2_ENABLED ? undefined : (rankAfter?.division ?? 3)}
          />
        </View>
      </LockInScreenFrame>
    );
  }

  if (posted && postedCheckIn) {
    return (
      // v2's Session Done brings its own 16px gutter and stretches edge to edge; the v1 `container`
      // (alignItems: 'center' + the frame's gutter) shrank it to a content-width column.
      <LockInScreenFrame style={UI_V2 ? styles.doneV2 : styles.container} padded={!UI_V2}>
        <LockInDoneScreen
          goalType={postedCheckIn.goal_type}
          goalDetail={postedCheckIn.goal_detail}
          category={postedCheckIn.category}
          durationSeconds={postedCheckIn.duration_seconds ?? 0}
          placeName={donePlace}
          checkInId={postedCheckIn.id}
          xpEarned={postedCheckIn.xp_earned}
          rankBefore={rankBefore}
          rankAfter={rankAfter}
          streakBefore={streakBefore}
          streakAfter={streakAfter}
          photos={photos}
          workoutRecap={workoutRecap}
          circleId={doneCircleId}
          circleName={doneCircleName}
          cheers={doneCheers}
          onDone={exitToHome}
          onShare={() => setStickerOpen(true)}
        />
        {/* "I did a session" — distinct from the daily-fire card, which is "I kept the fire". */}
        <StoryShareSheet
          visible={stickerOpen}
          onClose={() => setStickerOpen(false)}
          session={{
            checkInId: postedCheckIn.id,
            goalType: postedCheckIn.goal_type,
            goalDetail: postedCheckIn.goal_detail,
            category: postedCheckIn.category,
            durationSeconds: postedCheckIn.duration_seconds ?? 0,
            xpEarned: postedCheckIn.xp_earned,
            distanceM: postedCheckIn.distance_m,
            streakDays: streakAfter,
            // SHARE-1 §4b: the place they're checked in at, offered (off) to the Location toggle.
            lookUpPlace: true,
          }}
        />
      </LockInScreenFrame>
    );
  }

  // The server closed this session while the app wasn't looking (the 3-hour pause cap, or a Stop
  // from another device). Say so, rather than parking on "Starting your session…" or a dead timer.
  if (!activeSession && endedRemotelyId && !loading && !posted && !stopping) {
    return (
      <LockInScreenFrame style={styles.container}>
        <Text style={styles.loading}>
          This session ended while you were away — it was paused for over 3 hours, or stopped on another
          device. Your time was saved.
        </Text>
        <SpaceButton label="Back to Philoi" variant="secondary" onPress={exitToHome} style={styles.bailOut} />
      </LockInScreenFrame>
    );
  }

  if (loading || activeLoading || !activeSession) {
    return (
      <LockInScreenFrame style={styles.container}>
        <Text style={styles.loading}>{error ?? 'Starting your session…'}</Text>
        {cameraExplainerNode}
        {/* Belt-and-braces for punchlist #42: the wedge above is fixed at the source, but a
            genuinely stalled network call can still park someone here, and this screen is a
            modal with no header — i.e. no back button. Never leave the only way out as a
            force-quit. */}
        {(startStalled || error) && (
          <SpaceButton label="Back to Philoi" variant="secondary" onPress={exitToHome} style={styles.bailOut} />
        )}
      </LockInScreenFrame>
    );
  }

  // GYM (PHILOI_UI_SPEC.md §23, design-mocks/52) — the sole exception to the base screen. The
  // giant flame STAYS but drops to a dimmed background layer with a top scrim over it, and the
  // translucent workout log rides on top. The timer shrinks to a header pill beside an energy
  // chip, the body-doubles collapse to one line, and the CTA becomes "Finish workout."
  // TL-1 T1–T3: filming. Camera off drops back to the screen below with the clock still running.
  if (lockMode === 'camera') {
    return (
      <View style={styles.timelapseRoot}>
        <TimelapseCamera
          sessionId={activeSession.id}
          label={`${sessionLabel(activeSession.goalType, activeCategory)}${
            activeSession.goalDetail ? ` · ${activeSession.goalDetail}` : ''
          }`}
          placeName={placeName}
          elapsedSeconds={elapsedSeconds}
          paused={paused}
          firstRun={!tlPrefs?.firstRunDone}
          facing={tlPrefs?.facing ?? 'front'}
          dimEnabled={tlPrefs?.dim !== false}
          busy={stopping || pauseBusy}
          onCountdownDone={countdownDone}
          onFlip={flipCamera}
          onCameraOff={cameraOff}
          onPauseToggle={handlePauseToggle}
          onFinish={handleStop}
        />
        {graceNode}
      </View>
    );
  }

  if (isGym) {
    return (
      <LockInScreenFrame
        backgroundColor={IMMERSIVE_BG}
        style={styles.gymContainer}
        padded={false}
        // The equipped flare's perimeter aura (FLARES_SPEC.md, punchlist 15.2). LOCK-IN ONLY, and
        // only for as long as the session runs — it used to be mounted at the root and painted every
        // screen in the app, which read as a permanent full-screen wash rather than a cosmetic.
        // Renders nothing when the slot is empty (most users — there is no free flare), and is
        // pointer-transparent end to end. Through `overlay`, not as a child: only a layer outside the
        // SafeAreaView reaches behind the status bar.
        //
        // GYM RUNS FAINTER (GYM_FLARE_DAMPEN). This screen is picked up between every set, so a
        // full-strength perimeter is in the user's face in a way it never is for study — where the
        // phone goes face-down. The ramp still happens here, it is just quieter throughout.
        overlay={
          <EquippedFlarePerimeter tier={flareTier} dampen={GYM_FLARE_DAMPEN * (paused ? PAUSED_FLARE_DAMPEN : 1)} />
        }>
        <View style={styles.gymFlameLayer} pointerEvents="none">
          {/* The equipped PARTICLE cosmetic, finally painted (COSMETIC_UI_FIXES §5) — a field
              scoped to the flame's own box, not to the screen, so it can be worn alongside a flare
              without the two becoming one wash. Dimmed here for the same reason the flame is: the
              workout log has to stay readable over it. */}
          <View style={styles.flameField}>
            <EquippedFlameParticles dimmed />
            <SessionFlame height={240} dimmed />
          </View>
        </View>
        <GymScrim />
        {graceNode}
        <LockInCheerBannerView banner={cheerBanners[0]} onDone={dismissCheerBanner} />

        <View style={styles.gymHeader}>
          <View style={styles.gymHeaderText}>
            <Text style={styles.activityLine} numberOfLines={1}>
              {GOAL_TYPE_META.gym.label}
              {workout?.routine_name ? ` · ${workout.routine_name}` : activeSession.goalDetail ? ` · ${activeSession.goalDetail}` : ''}
            </Text>
            {activeSession.circleName && <Text style={styles.campfireName}>{activeSession.circleName}</Text>}
          </View>
          {/* Gym's Cindy entry point. The giant flame behind the log is a pointer-transparent
              background layer here, so it cannot be the hit target the base screen uses — a
              full-screen tap zone under a scrolling logger would fight every swipe. This is the
              same small header flame she wears on every non-home screen (mock 117 "Global"),
              just routed to the session quick-sheet rather than straight to chat. */}
          {cindyConsented && (
            <CindyFlamePress
              size={22}
              onTap={() => setCindySheetOpen(true)}
              accessibilityLabel="Ask Cindy about this session">
              <EquippedFlameSvg width={18} height={22} />
            </CindyFlamePress>
          )}
          <View style={styles.gymHeaderRight}>
            <View style={styles.timerPill}>
              {paused && <SessionGlyph name="pause" size={10} color={Colors.spaceDim} />}
              <Animated.Text style={[styles.timerPillValue, paused ? styles.timerPaused : timerPulseStyle]}>
                {formatDurationClock(elapsedSeconds)}
              </Animated.Text>
            </View>
            <FlareTierCaption tier={flareTier} />
            {workout && (
              <View style={styles.energyChip}>
                <Text style={styles.energyChipText}>{ENERGY_CHIP_LABEL[workout.energy]}</Text>
              </View>
            )}
          </View>
          {/* Minimize, NOT stop — same as the study screen. Gym had none because the iOS sheet's
              swipe-down did the job; the route is a fullScreenModal now (so the flare can reach the
              status bar), which has no swipe, and Stop would have been the only way out. */}
          <Pressable
            onPress={exitToHome}
            hitSlop={12}
            style={styles.minimizeBtn}
            accessibilityLabel="Minimize lock-in"
            accessibilityRole="button">
            <SessionGlyph name="minimize" size={18} color={Colors.spaceDim} />
          </Pressable>
        </View>

        <ScrollView
          style={styles.gymLog}
          contentContainerStyle={styles.gymLogContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag">
          {/* Same Option A placement as the base screen, read against gym's own chrome: under the
              header, above the log — never over the sets being typed. */}
          {cindyBubbleMessage && (
            <View style={styles.gymCindyLine}>
              <CindyBubble
                message={cindyBubbleMessage}
                onPress={handleCindyBubblePress}
                onDismiss={cindyBubbleIdle ? dismissCindyLine : dismissCindyStatus}
              />
            </View>
          )}

          {/* Same line, gym's chrome. It goes above the collapsed body-double strip because the
              two answer the same question at different scales — "who of mine" and "how many of
              everyone" — and the wide number is the one that carries at the gym. */}
          <LockInPresencePill presence={presence} compact />

          <BodyDoubleStripCollapsed lockIns={activeLockIns} cheers={stripCheers} />

          {activeLockIns.length === 0 && (
            <LockedInWithYouCluster friends={cheerFriends} unread={cheerUnread} onPress={() => setCheersOpen(true)} />
          )}
          <CheerTally cheers={cheersReceived} />

          {/* Spec 24 §6a: the gym is where people lock in to their own music most. */}
          <SpotifyMiniPlayer />

          {workoutLoading && !workout &&<Text style={styles.loading}>Setting up your workout…</Text>}

          {workout && (
            <WorkoutLog
              workout={workout}
              onLogSet={handleLogSet}
              onRemoveSet={removeSet}
              onAddExercise={addExercise}
              onReplaceExercise={replaceExercise}
              onRemoveExercise={removeExercise}
              onMoveExercise={moveExercise}
              onSetClipChanged={patchSetClip}
            />
          )}

          {error && <Text style={styles.error}>{error}</Text>}
        </ScrollView>

        <View style={styles.gymFooter}>
          <View style={styles.actions}>
            <Pressable
              onPress={takePhoto}
              disabled={photos.length >= MAX_PHOTOS}
              style={[styles.cameraButton, photos.length >= MAX_PHOTOS && styles.cameraButtonDisabled]}
              accessibilityLabel="Take a photo"
              accessibilityRole="button">
              <SessionGlyph name="camera" size={20} color={Colors.ink} />
              {photos.length > 0 && (
                <View style={styles.cameraBadge}>
                  <Text style={styles.cameraBadgeText}>{photos.length}</Text>
                </View>
              )}
            </Pressable>
            {/* The gym branch gets it too, and arguably needs it most: "6am study vs mid-workout"
                is the case the whole switcher exists for, and this is the mid-workout half.
                Spec 24 §6a: flag-hidden; the Spotify mini player above the log replaces it. */}
            {SESSION_AUDIO_ENABLED && (
              <Pressable
                onPress={() => setAudioSheetOpen(true)}
                style={styles.cameraButton}
                accessibilityLabel="Change this session's audio"
                accessibilityRole="button">
                <SessionGlyph name="music" size={20} color={Colors.ink} />
              </Pressable>
            )}
            {photos.length > 0 && (
              <Pressable
                onPress={() => setGalleryOpen(true)}
                style={styles.galleryArrow}
                accessibilityLabel="See this session's photos"
                accessibilityRole="button">
                <UiGlyph name="up" size={14} color={Colors.spaceDim} />
              </Pressable>
            )}
            <PauseToggle paused={paused} busy={pauseBusy || stopping} onPress={handlePauseToggle} />
            {/* Solid coral, unlike the base screen's quiet Stop (mock 52) — finishing a logged
                workout is a deliberate commit, not the same "let the session end" gesture. */}
            <Pressable
              onPress={handleStop}
              disabled={stopping}
              style={styles.finishButton}
              accessibilityLabel="Finish workout"
              accessibilityRole="button">
              <Text style={styles.finishLabel}>{stopping ? 'Finishing…' : 'Finish workout'}</Text>
            </Pressable>
          </View>
        </View>

        {/* Slides up over the camera/Stop row with the screen dimmed behind, so the flame and the
            timer stay visible above it — you can see your session while you ask about it (§C). */}
        <CindyQuickSheet
          visible={cindySheetOpen}
          onClose={() => setCindySheetOpen(false)}
          onSelect={handleCindyQuickAction}
        />

        <SessionPhotoGallery
          visible={galleryOpen}
          photos={photos}
          onRemove={removePhoto}
          onClose={() => setGalleryOpen(false)}
        />

        {SESSION_AUDIO_ENABLED && audioSheetOpen && <SessionAudioSheet visible onClose={() => setAudioSheetOpen(false)} />}
        {cheersSheet}
      </LockInScreenFrame>
    );
  }

  // BASE — every non-gym goal type uses this exact screen, v1 and v2 alike (FIX-B: the v2
  // "immersive" variant, with its +25 focus block and venue chip, is gone — LAUNCH_REDESIGN §4 is
  // this layout). Order, top to bottom: SessionFlame (240) → activity line → campfire name →
  // "Locked in" eyebrow → 64px timer → presence line → camera / music / pause / End. One clock:
  // `elapsedSeconds` from useElapsedSeconds(activeSession) above.
  return (
    <LockInScreenFrame
      backgroundColor={IMMERSIVE_BG}
      style={styles.container}
      padded={false}
      // The equipped flare's perimeter aura — LOCK-IN ONLY, through `overlay` so it reaches behind
      // the status bar (see the gym screen above). Paused: the tier holds where it was (credited
      // time is frozen) and the surge calms.
      overlay={<EquippedFlarePerimeter tier={flareTier} dampen={paused ? PAUSED_FLARE_DAMPEN : 1} />}>
      <DriftingEmbers />
      {graceNode}
      {cameraExplainerNode}
      <LockInCheerBannerView banner={cheerBanners[0]} onDone={dismissCheerBanner} />

      {/* TOP — just minimize, a bare chevron-down parked top-LEFT (B1_DECISIONS §4 / LAUNCH_REDESIGN
          `.chev`). The activity + campfire name sit under the flame. */}
      <View style={[styles.top, styles.topBare]}>
        {/* Minimize, NOT stop — the session lives in ActiveSessionContext, so it keeps running
            and home swaps its CTA to "Return to your lock-in" (and the Live Activity carries it).
            Same exitToHome handler as before the move. */}
        <Pressable
          onPress={exitToHome}
          hitSlop={12}
          style={styles.chevron}
          accessibilityLabel="Minimize lock-in"
          accessibilityRole="button">
          <UiGlyph name="down" size={20} color={Colors.muted} />
        </Pressable>
        {/* TL-1 §1: a Room / campfire start begins as a timer; filming is one tap away. */}
        {filmChip && !paused ? (
          <Pressable
            onPress={() => void filmThisOne()}
            style={styles.filmChip}
            accessibilityRole="button"
            accessibilityLabel="Film this lock-in as a timelapse">
            <View style={styles.filmChipDot} />
            <Text style={styles.filmChipText}>Film this one</Text>
          </Pressable>
        ) : null}
      </View>

      {/* CENTER — the only flex:1 sibling in this column, so it claims 100% of whatever's left
          between TOP and BOTTOM and centers the flame/label/timer group inside that space.
          This is what pins BOTTOM to the bottom too — nothing below here needs its own
          flex/margin trick, it just renders right after however much space this consumes. */}
      <View style={styles.stage}>
        {/* CINDY'S PROACTIVE LINE — ABOVE the flame, under the header (mock 117 §C, Option A).
            Deliberately not over the flame or beside the timer: those two are the centrepiece the
            screen exists for, and Option A was chosen precisely so a line from her never lands on
            top of them. Milestones only, and it takes itself away. */}
        {cindyBubbleMessage && (
          <CindyBubble
            message={cindyBubbleMessage}
            onPress={handleCindyBubblePress}
            onDismiss={cindyBubbleIdle ? dismissCindyLine : dismissCindyStatus}
          />
        )}
        {/* Steps back ~50% when a flare is equipped (punchlist 17 P2c): the flare is the
            centrepiece, and a full-strength coloured flame competes with it for the same eye.
            No flare -> full strength. */}
        {/* Tapping her HERE opens the quick-sheet, not the full chat — mid-session, a whole
            conversation over the timer turns a glance into a detour (§C). No hold-to-talk on this
            screen for the same reason: voice mid-lock-in is the derailment the sheet avoids.
            Ring size tracks the glow rather than the flame box; at 240 a full-width ripple would
            run off both edges of the screen. */}
        <CindyFlamePress
          size={200}
          disabled={!cindyConsented}
          onTap={() => setCindySheetOpen(true)}
          accessibilityLabel="Ask Cindy about this session">
          <View style={styles.flameField}>
            {/* The soft ember halo (LAUNCH_REDESIGN §4), behind everything in the flame's box. */}
            <FlameHalo />
            {/* Particles sit BEHIND the flame in the same box, so they read as thrown off it
                rather than as a layer over the top of it. */}
            <EquippedFlameParticles dimmed={paused} />
            <SessionFlame height={240} dimmed={flareEquipped || paused} />
          </View>
        </CindyFlamePress>
        <TutorialTooltip
          visible={tutorialStep === 1}
          text="This is your flame — it burns for as long as you stay locked in."
          onDismiss={() => setTutorialStep(2)}
        />
        <Text style={[styles.activityLine, styles.activityLineStage]} numberOfLines={1}>
          {/* B2.3: "Deep Work", not "Custom" — the category names the session when it's set. */}
          {sessionLabel(activeSession.goalType, activeCategory)}
          {activeSession.goalDetail ? ` · ${activeSession.goalDetail}` : ''}
        </Text>
        {activeSession.circleName ? <Text style={styles.campfireName}>{activeSession.circleName}</Text> : null}
        <Text
          style={[styles.lockedLabel, styles.lockedLabelUnderName, styles.eyebrow, paused && styles.pausedLabel]}
          numberOfLines={1}
          adjustsFontSizeToFit>
          {paused ? 'Paused' : placeName ? `Locked in at ${placeName}` : 'Locked in'}
        </Text>
        {/* White, steady (B1_DECISIONS §4): no ink->amber breathe here — QA read it as an amber
            timer. The ember lives in the text-shadow. Gym's pill keeps its pulse. */}
        <Text style={[styles.timer, styles.timerBase, paused && styles.timerPaused]}>
          {formatDurationClock(elapsedSeconds)}
        </Text>
        {/* Mock 218's reminder, and the reason pausing isn't a loophole. */}
        {paused ? (
          <Text style={styles.pausedNote}>
            The clock&apos;s stopped. Paused time doesn&apos;t count toward your credit — resume when you&apos;re back.
          </Text>
        ) : (
          /* "15m elapsed — flare up" and friends. Invisible except for a few seconds after a
             threshold crossing, so it never competes with the clock it sits under. */
          <FlareTierCaption tier={flareTier} />
        )}
        {/* "540 studying right now." Under the clock rather than over the flame: the flame and the
            timer are the hero, and this is the thing you glance at once and feel accompanied by.
            Renders nothing at all until the number is worth showing, so on a quiet night this
            space simply does not exist. */}
        {/* Mock 359 (ShareSpot ss4 §B): "🔥 12 of your people are locked in now" — your people
            first; the app-wide count is the fallback when none of them are live. */}
        {/* Plain text, not a pill (B1_DECISIONS §4). */}
        <View style={[styles.presenceSlot, styles.presenceSlotBase]}>
          <PresenceLine
            active={Boolean(activeSession) && !stopping && !posted && !paused}
            fallback={<LockInPresencePill presence={presence} plain />}
          />
        </View>
        <CheerTally cheers={cheersReceived} />
        {/* Spec 24 §6a (mock D): "From your Spotify" with ⏮ ⏸ ⏭, or "Connect Spotify". While
            nothing is playing it steps aside for CORE-1 §E.20's "Started to <song>" chip. */}
        <SpotifyMiniPlayer
          style={styles.miniPlayer}
          fallback={<SessionMusicChip sessionId={activeSession?.id} />}
        />
      </View>

      {/* BOTTOM — pinned, natural size. */}
      <View style={styles.footer}>
        {/* "75% to Gold III" with the pulsing gap + "~2h" (#87 surface 4, mock 91). It sits at the
            bottom on purpose: the flame and the timer are the hero, and the ladder is context you
            glance at, not the thing you're staring at for an hour. Renders nothing until the rank
            resolves, so a slow network can't push the actions around mid-session. */}
        {/* No rank bar here. The projection lives on Home and on the Lock-Screen Live Activity;
            the in-app lock-in screen is flame + timer only (mock 91 / FLARES_SPEC). I added this in
            868b1f6 against the older spec — punchlist 17 P2(a) removes it. */}

        {/* "Focus Nudge on" (APP_BLOCKER_SPEC §B). Deliberately a quiet pill and not a claim about
            enforcement — nothing is being blocked, and someone who reads this as a lock will feel
            tricked the first time they walk straight through it. Absent entirely when the feature
            is off, which is the common case and must never look like a broken control. */}
        {focusNudgeOn && (
          <View style={styles.focusNudgePill}>
            <SessionGlyph name="shield" size={13} color={Colors.legend} />
            <Text style={styles.focusNudgePillText}>Focus Nudge on</Text>
          </View>
        )}

        <BodyDoubleStrip lockIns={activeLockIns} cheers={stripCheers} />

        {error && <Text style={styles.error}>{error}</Text>}

        <TutorialTooltip visible={tutorialStep === 2} text="Tap End when you're done to lock it in for real." />

        {/* "Locked in with you" (mock 298) rides the body-double strip above. This pill only shows
            when the strip is empty — e.g. a friend just stopped and their thread is still open. */}
        {activeLockIns.length === 0 && (
          <LockedInWithYouCluster friends={cheerFriends} unread={cheerUnread} onPress={() => setCheersOpen(true)} />
        )}

        <View style={styles.actions}>
          <Pressable
            onPress={takePhoto}
            disabled={photos.length >= MAX_PHOTOS}
            style={[styles.footButton, photos.length >= MAX_PHOTOS && styles.cameraButtonDisabled]}
            accessibilityLabel="Take a photo"
            accessibilityRole="button">
            <SessionGlyph name="camera" size={19} color={Colors.ink} />
            {photos.length > 0 && (
              <View style={styles.cameraBadge}>
                <Text style={styles.cameraBadgeText}>{photos.length}</Text>
              </View>
            )}
          </Pressable>
          {/* The music swap. Beside the camera rather than as a chip under the timer because it is
              a session CONTROL and this row is where the session's controls live — and because the
              area under the clock is the one piece of this screen the §13 redesign kept empty.
              Spec 24 §6a: flag-hidden; the Spotify mini player under the timer replaces it. */}
          {SESSION_AUDIO_ENABLED && (
            <Pressable
              onPress={() => setAudioSheetOpen(true)}
              style={styles.footButton}
              accessibilityLabel="Change this session's audio"
              accessibilityRole="button">
              <SessionGlyph name="music" size={19} color={Colors.ink} />
            </Pressable>
          )}
          {/* Only once there's something to show — an empty gallery arrow is a dead control. */}
          {photos.length > 0 && (
            <Pressable
              onPress={() => setGalleryOpen(true)}
              style={styles.galleryArrow}
              accessibilityLabel="See this session's photos"
              accessibilityRole="button">
              <UiGlyph name="up" size={14} color={Colors.spaceDim} />
            </Pressable>
          )}
          {/* Directly LEFT of Stop (mock 218), so the one destructive control keeps the edge. */}
          <PauseToggle paused={paused} busy={pauseBusy || stopping} onPress={handlePauseToggle} round />
          {/* Not alarm-red (§13) — closing a good session should feel satisfying. The wide light pill
              of LAUNCH_REDESIGN `.end`. */}
          <Pressable
            onPress={handleStop}
            disabled={stopping}
            style={styles.endPill}
            accessibilityLabel="End lock-in"
            accessibilityRole="button">
            {/* Mock 359: Pause / End. */}
            <Text style={styles.endLabel}>{stopping ? 'Ending…' : 'End'}</Text>
          </Pressable>
        </View>
      </View>

      {/* Slides up over the camera/Stop row with the screen dimmed behind, so the flame and the
          timer stay visible above it — you can see your session while you ask about it (§C). */}
      <CindyQuickSheet
        visible={cindySheetOpen}
        onClose={() => setCindySheetOpen(false)}
        onSelect={handleCindyQuickAction}
      />

      <SessionPhotoGallery
        visible={galleryOpen}
        photos={photos}
        onRemove={removePhoto}
        onClose={() => setGalleryOpen(false)}
      />

      {SESSION_AUDIO_ENABLED && audioSheetOpen && <SessionAudioSheet visible onClose={() => setAudioSheetOpen(false)} />}
      {cheersSheet}
    </LockInScreenFrame>
  );
}

// Pause / Resume (mock 218). The same 42px round control as the camera beside it, so it reads as a
// session control rather than a second primary action: an ember-rimmed pause while running, a lit
// navEmber disc to resume — the one thing on a paused screen that should pull the eye.
function PauseToggle({
  paused,
  busy,
  onPress,
  round = false,
}: {
  paused: boolean;
  busy: boolean;
  onPress: () => void;
  /** The base screen's footer (LAUNCH_REDESIGN `.fb`): the same 46px soft disc as camera/music. */
  round?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={[
        round ? styles.footButton : styles.pauseButton,
        paused && styles.resumeButton,
        busy && styles.cameraButtonDisabled,
      ]}
      accessibilityLabel={paused ? 'Resume lock-in' : 'Pause lock-in'}
      accessibilityRole="button">
      <SessionGlyph
        name={paused ? 'play' : 'pause'}
        size={round ? 18 : 16}
        color={paused ? PAUSE_RESUME_INK : round ? Colors.ink : Colors.navEmber2}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Wraps the flame so the particle field has a box to fill: it is absolutely positioned and works
  // outward from its parent, and this parent is sized to the flame and nothing else.
  flameField: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: {
    flex: 1,
  },
  // Matches <Screen>'s own `padded` gutter, which the frame now has to supply.
  framePadded: {
    paddingHorizontal: Spacing.four,
  },
  container: {
    flex: 1,
    gap: Spacing.three,
    paddingTop: Spacing.three,
    alignItems: 'center',
  },
  doneV2: {
    flex: 1,
    alignItems: 'stretch',
  },
  loading: {
    fontFamily: Fonts.body,
    color: Colors.spaceDim,
    textAlign: 'center',
    marginTop: Spacing.six,
  },
  bailOut: {
    marginTop: Spacing.three,
    alignSelf: 'center',
  },
  // Flame + timer + "LOCKED IN" claim the leftover vertical space between the header chip and
  // whatever's below (still-here banner / body-doubles / photos / actions) and center within
  // it — the focal moment of the screen, not packed up against the header.
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    // Mock 51's `.center{gap:2px}` — the flame, label and timer read as ONE stacked object, so
    // this is deliberately tight; the label's own negative margin tucks it under the flame's base.
    gap: 2,
  },
  // Centered header (mock 51): activity line on top, campfire name under it, minimize parked
  // absolutely top-right so it doesn't push the centered text off-axis.
  top: {
    alignItems: 'center',
    alignSelf: 'stretch',
    paddingTop: Spacing.two,
    paddingHorizontal: Spacing.five,
  },
  // The base screen's top row holds only the absolutely-placed minimize, so it needs its own height.
  topBare: {
    minHeight: 36,
  },
  activityLine: {
    fontFamily: Fonts.bodyBold,
    fontSize: 16,
    color: Colors.ink,
  },
  // The base screen's activity line sits under the flame now (LAUNCH_REDESIGN §4); gym keeps it up top.
  activityLineStage: {
    fontFamily: Fonts.black, // LAUNCH_REDESIGN `.act` is heavy; gym's header line keeps bodyBold
    marginTop: Spacing.two,
    paddingHorizontal: Spacing.four,
    textAlign: 'center',
  },
  // After the campfire name (mock `.eyebrow{margin-top:8px}`), not tucked under the flame's base.
  lockedLabelUnderName: {
    marginTop: Spacing.two,
  },
  // LAUNCH_REDESIGN `.chev` — a bare chevron, top-left, no disc. 36px box so the hit area matches
  // the old round button.
  timelapseRoot: {
    flex: 1,
    backgroundColor: '#000',
  },
  filmChip: {
    position: 'absolute',
    right: Spacing.five,
    top: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  filmChipDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#FF4D4D',
  },
  filmChipText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12,
    color: Colors.ink,
  },
  chevron: {
    position: 'absolute',
    top: 0,
    left: Spacing.twelve,
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  halo: {
    position: 'absolute',
    width: HALO_SIZE,
    height: HALO_SIZE,
    // Low on the flame, where the body of the fire is (mock: halo centre sits under the flame's).
    transform: [{ translateY: 24 }],
  },
  // LAUNCH_REDESIGN `.eyebrow` — heavy, a little more air above it than the shared label.
  eyebrow: {
    fontFamily: Fonts.black,
    marginTop: Spacing.three,
  },
  // LAUNCH_REDESIGN `.timer` — white, ember glow, tabular so the digits don't jitter as they tick.
  timerBase: {
    fontFamily: Fonts.black,
    letterSpacing: -2,
    color: Colors.ink,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(255,122,47,0.55)',
    textShadowRadius: 22,
    lineHeight: 68,
  },
  // `.pres{margin-top:8px}` — the plain line sits closer than the old pill's slot did.
  presenceSlotBase: {
    marginTop: Spacing.two,
  },
  presenceText: {
    fontFamily: Fonts.body,
    fontSize: 12.5,
    color: '#C9BFE6',
    textAlign: 'center',
    paddingHorizontal: Spacing.four,
  },
  // LAUNCH_REDESIGN `.fb` — 46px soft discs: camera · music · pause.
  footButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // LAUNCH_REDESIGN `.end` — the wide light pill.
  endPill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.ink,
    borderRadius: Radius.pill,
    paddingVertical: 14,
  },
  endLabel: {
    fontFamily: Fonts.black,
    fontSize: 14,
    color: '#160F2A',
  },
  // The kit's 36px round header action (SpaceIconButton's look), so minimize reads as the same
  // control the Lock In tab's top bar uses — still quiet: dim glyph, no ember.
  minimizeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // BOTTOM zone — a plain (non-flex) block; it renders at its natural size right after
  // whatever space CENTER's flex:1 didn't consume, which is what pins it to the bottom.
  // Full-bleed inside the footer's own padding, sitting above the still-here banner and actions.
  footer: {
    alignSelf: 'stretch',
    gap: Spacing.twelve,
    paddingBottom: Spacing.two,
  },
  campfireName: {
    fontFamily: Fonts.body,
    fontSize: 11.5,
    color: Colors.spaceDim,
    marginTop: 3,
  },
  timer: {
    fontFamily: Fonts.displayHeavy,
    fontSize: 64,
    letterSpacing: 1,
    color: Colors.ink,
    // Mock's `text-shadow:0 0 28px` glow, in navEmber — the timer catches the firelight.
    textShadowColor: 'rgba(255,122,47,0.42)',
    textShadowRadius: 28,
  },
  // Sits between the flame and the timer (mock 51), tucked up under the flame's base.
  lockedLabel: {
    fontFamily: Fonts.bodyBold,
    fontSize: 11,
    letterSpacing: 2.5,
    textTransform: 'uppercase',
    color: Colors.navEmber2,
    marginTop: -6,
  },
  // Mock 109's `.lkbadge` — a warm-outlined pill, not a chip with a fill. It is status, not an
  // action, and nothing on this screen should compete with the flame.
  // A fixed slot, not a bare child. The pill appears and disappears on its own schedule (it is
  // absent below the density floor and it fades in when a broadcast first lands), and without a
  // reserved gap that arrival would shove the flame and the clock upward mid-session — on the one
  // screen in the app where nothing is allowed to move but the timer.
  presenceSlot: {
    height: 34,
    justifyContent: 'center',
    marginTop: Spacing.twelve,
  },
  // Spec 24 §6a (mock D): full-width card under the timer, inset like the mock's 14px body.
  miniPlayer: { marginTop: Spacing.twelve, marginHorizontal: 20 },
  focusNudgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: Spacing.two,
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: '#3A2D5A',
    backgroundColor: 'rgba(185,139,255,0.08)',
    marginBottom: Spacing.two,
  },
  // Legend purple, not ember: it is a status (secondary), and ember is the one action colour.
  focusNudgePillText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 11.5,
    color: Colors.legend,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    width: '100%',
    paddingHorizontal: Spacing.three,
  },
  // Smaller than the old 52px (mock 51's `.cam` is 42) — the controls deliberately recede so the
  // fire and timer stay the loudest thing on screen.
  cameraButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraButtonDisabled: {
    opacity: 0.5,
  },
  // Deliberately smaller and quieter than the camera it sits beside — a peek at what you've
  // already shot, not a second primary control competing with it.
  galleryArrow: {
    width: 26,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -6,
  },
  cameraBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: Colors.navEmber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBadgeText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10,
    color: '#2A0F05',
  },
  // Mock 218's `.disc.pause` / `.disc.resume`, at the row's 42px.
  pauseButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,122,47,0.08)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,176,90,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeButton: {
    backgroundColor: Colors.navEmber,
    borderColor: Colors.navEmber,
    shadowColor: Colors.navEmber,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 10,
    elevation: 5,
  },
  // Mock 218: the clock and the label step back to the dim ink; the note sits under the clock.
  timerPaused: {
    color: Colors.spaceDim,
    textShadowRadius: 0,
  },
  pausedLabel: {
    color: Colors.spaceDim,
  },
  pausedNote: {
    fontFamily: Fonts.body,
    fontSize: 11.5,
    lineHeight: 16,
    color: Colors.spaceDim,
    textAlign: 'center',
    maxWidth: 240,
    marginTop: 6,
  },
  // The kit's primary: the one ember action on the gym screen.
  finishButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.navEmber,
    borderRadius: 14,
    paddingVertical: Spacing.twelve,
    shadowColor: Colors.navEmber,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 6,
  },
  finishLabel: {
    fontFamily: Fonts.black,
    fontSize: 14,
    color: '#2A0F05',
  },
  error: {
    fontFamily: Fonts.body,
    color: Colors.danger,
    textAlign: 'center',
    paddingHorizontal: Spacing.three,
  },
  // ─────────────── gym session (§23, design-mocks/52) ───────────────
  // Its own three-band layout — header / scrolling log / footer — rather than the flame
  // screen's TOP/CENTER/BOTTOM, because the middle band here is a scroll view that has to
  // claim every pixel the other two don't. The flame and scrim sit behind all three.
  gymContainer: {
    flex: 1,
  },
  // The giant flame, kept but demoted: pinned low and centered so it glows up through the log
  // (mock 52's `.bgflame` at bottom:2%). zIndex-free — it's first in the tree, so everything
  // after it paints on top.
  gymFlameLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: '2%',
    alignItems: 'center',
  },
  gymHeader: {
    flexDirection: 'row',
    // Vertically center the activity title against the timer pill on the right (was 'flex-start',
    // which top-aligned the title above the "minutes" pill instead of level with it).
    alignItems: 'center',
    gap: 8,
    paddingTop: Spacing.twelve,
    paddingBottom: 10,
    paddingHorizontal: Spacing.three,
  },
  gymHeaderText: {
    flex: 1,
    alignItems: 'flex-start',
    minWidth: 0,
  },
  gymHeaderRight: {
    alignItems: 'flex-end',
    gap: 5,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: Radius.pill,
    paddingVertical: 5,
    paddingHorizontal: 11,
  },
  timerPillValue: {
    fontFamily: Fonts.bodyBold,
    fontSize: 12.5,
    color: Colors.ink,
  },
  energyChip: {
    backgroundColor: 'rgba(255,122,47,0.14)',
    borderRadius: Radius.pill,
    paddingVertical: 3,
    paddingHorizontal: 9,
  },
  energyChipText: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10,
    textTransform: 'uppercase',
    color: Colors.navEmber2,
  },
  gymCindyLine: {
    // The bubble sizes itself to its own 280px max and centres its tail; the log column it sits
    // in is full-bleed, so the alignment has to come from here.
    alignItems: 'center',
    alignSelf: 'center',
  },
  gymLog: {
    flex: 1,
  },
  gymLogContent: {
    gap: Spacing.twelve,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.three,
    paddingHorizontal: Spacing.three,
  },
  gymFooter: {
    paddingTop: 9,
    paddingBottom: Spacing.twelve,
  },
  // Laid out (so react-native-view-shot has real dimensions to capture) but positioned well
  // outside the viewport — never a screenshot of the visible celebration UI, a purpose-built
  // 9:16 card rendered in its own hidden tree (see fire-share-card.tsx).
  offscreenCard: {
    position: 'absolute',
    top: -10000,
    left: 0,
  },
});
