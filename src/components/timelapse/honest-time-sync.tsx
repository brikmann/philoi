import { useNavigationContainerRef, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import { useActiveSession } from '@/lib/active-session-context';
import { creditedSeconds } from '@/lib/lock-in-clock';
import { ensureNotificationChannels } from '@/lib/notifications';
import { permissionPromptActive } from '@/lib/permission-prompt';
import { restoreBrightnessOnLaunch, restoreScreen } from '@/lib/timelapse/brightness';
import { canMakeClips, encodeClip, screenInteractive } from '@/lib/timelapse/encode';
import { defaultLength } from '@/lib/timelapse/frames';
import { formatClock, onBackground, onReturn } from '@/lib/timelapse/grace';
import {
  clearHonestPause,
  getTimelapseSession,
  loadHonestPause,
  recordHonestPause,
  setReturnState,
} from '@/lib/timelapse/session-store';
import { clipFile, deleteSessionFrames, listFrameSeqs, listFrameSessions, readCaptureTimes, writeClipMeta } from '@/lib/timelapse/storage';

// TL-1 §3 / T4 · HONEST TIME, for every lock-in (camera or plain timer). Mounted once at the root,
// beside LiveActivitySync, because the running session outlives its screen (minimise → mini-map)
// and leaving the app has to pause it either way.
//
//   leave the app   → pause (the server's pause: paused time earns nothing, 0218) unless it's a
//                     timer lock-in and the phone was just locked (grace.ts explains the signal),
//                     restore brightness, and send ONE local notification
//   come back       → within 15 min: the session screen shows Resume / Finish here
//                     after 15 min:  the session screen finishes it at the paused time
//   relaunch        → the same check, from the pause record persisted before the kill
//
// The pause is written optimistically and then by RPC. If the OS suspends JS before the RPC lands
// (iOS gives a few seconds), the server never paused, and reconcile() on return will show the
// session running: that window is credited, which is the existing behaviour, not a new hole.

const AWAY_TITLE = (clock: string) => `Your lock-in is paused at ${clock}`;
const AWAY_BODY_CAMERA = 'You left Philoi, so the clock and camera stopped. Come back within 15 minutes to keep going.';
const AWAY_BODY_TIMER = 'You left Philoi, so the clock stopped. Come back within 15 minutes to keep going.';

async function notifyAway(clock: string, camera: boolean): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return null;
    await ensureNotificationChannels();
    return await Notifications.scheduleNotificationAsync({
      content: {
        title: AWAY_TITLE(clock),
        body: camera ? AWAY_BODY_CAMERA : AWAY_BODY_TIMER,
        // The existing tap handler (_layout) opens the running session for this type.
        data: { type: 'lockin_still_here' },
      },
      trigger: Platform.OS === 'android' ? { channelId: 'accountability' } : null,
    });
  } catch {
    return null;
  }
}

async function dismissAway(id: string | null): Promise<void> {
  if (!id) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    await Notifications.dismissNotificationAsync(id);
  } catch {
    // Already gone.
  }
}

export function HonestTimeSync() {
  const router = useRouter();
  const navRef = useNavigationContainerRef();
  const { session, loading, pause } = useActiveSession();
  const sessionRef = useRef(session);
  const pauseRef = useRef(pause);
  useEffect(() => {
    sessionRef.current = session;
    pauseRef.current = pause;
  }, [session, pause]);

  // Launch: the app died dimmed → give the brightness back.
  useEffect(() => {
    void restoreBrightnessOnLaunch();
  }, []);

  // Coming back (or relaunching) to a pause honest time made.
  const checkReturn = useRef(async () => {
    const s = sessionRef.current;
    const honest = await loadHonestPause();
    if (!honest) return;
    if (!s || s.id !== honest.sessionId || !s.pausedAt) {
      // Finished elsewhere, resumed elsewhere, or the server closed it: the record is stale.
      await dismissAway(honest.notificationId);
      await clearHonestPause();
      return;
    }
    await dismissAway(honest.notificationId);
    setReturnState(onReturn(honest.pausedAtMs, Date.now()));
    // Only bring the session forward when it isn't already the screen on top. Navigating to the
    // route that is already focused rewrote its params in place, and a return from elsewhere is the
    // only case that needs it; the done screen's exit then had a stack it didn't expect (audit C:
    // Done after a T4 return left a blank screen).
    const current = navRef.isReady() ? (navRef.getCurrentRoute() as { name?: string } | undefined) : undefined;
    const onSession = current?.name === 'lock-in/session';
    if (!onSession) router.navigate('/lock-in/session');
  });

  useEffect(() => {
    if (loading) return;
    void checkReturn.current();
  }, [loading, session?.id]);

  // Launch only: stills left behind by a lock-in that is no longer running (the app died on the
  // clip screen, or before it) become a clean clip at the default length instead of being lost,
  // then go. Too few to make a clip (22_FIX §B) just go.
  const sweptRef = useRef(false);
  useEffect(() => {
    if (loading || sweptRef.current) return;
    sweptRef.current = true;
    const activeId = session?.id ?? null;
    void (async () => {
      for (const id of listFrameSessions()) {
        if (id === activeId) continue;
        const seqs = listFrameSeqs(id);
        try {
          const lengthS = defaultLength(seqs.length);
          if (lengthS != null && canMakeClips()) {
            const clipId = `${id}-${lengthS}-none`;
            const times = readCaptureTimes(id, seqs);
            await encodeClip({ sessionId: id, seqs, times, lengthS, outputUri: clipFile(clipId).uri, overlay: null });
            writeClipMeta({ id: clipId, label: 'Lock-in', sessionSeconds: 0, lengthS, createdAt: new Date().toISOString(), checkInId: null });
          }
          deleteSessionFrames(id);
        } catch {
          // Leave the stills; the next launch tries again.
        }
      }
    })();
  }, [loading, session?.id]);

  useEffect(() => {
    let inactiveSince: number | null = null;
    let last: AppStateStatus = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      const prev = last;
      last = next;
      if (next === 'inactive') {
        inactiveSince = Date.now();
        return;
      }
      if (next === 'background') {
        void restoreScreen();
        const s = sessionRef.current;
        if (!s || s.pausedAt) return;
        const store = getTimelapseSession();
        const mode = store.sessionId === s.id ? store.mode : 'timer';
        const decision = onBackground({
          mode,
          screenInteractive: screenInteractive(),
          inactiveDwellMs: prev === 'inactive' && inactiveSince != null ? Date.now() - inactiveSince : null,
          // Philoi's own permission dialog / system camera backgrounds the app on Android: not leaving.
          permissionPrompt: permissionPromptActive(),
        });
        inactiveSince = null;
        if (decision === 'keep') return;
        const pausedAtMs = Date.now();
        const clock = formatClock(
          creditedSeconds(
            { startedAt: s.startedAt, pausedAt: null, accumulatedPausedSeconds: s.accumulatedPausedSeconds },
            pausedAtMs
          )
        );
        pauseRef.current().catch(() => {});
        void (async () => {
          const notificationId = await notifyAway(clock, mode === 'camera');
          await recordHonestPause({ sessionId: s.id, pausedAtMs, notificationId });
        })();
        return;
      }
      if (next === 'active') {
        inactiveSince = null;
        void checkReturn.current();
      }
    });
    return () => sub.remove();
  }, []);

  return null;
}
