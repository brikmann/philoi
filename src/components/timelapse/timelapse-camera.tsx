import { useKeepAwake } from 'expo-keep-awake';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { dimScreen, restoreScreen } from '@/lib/timelapse/brightness';
import { addFrame, claimSeq, initialCapture, type CaptureState } from '@/lib/timelapse/frames';
import { formatClock } from '@/lib/timelapse/grace';
import type { CameraFacing } from '@/lib/timelapse/prefs';
import {
  deleteFrame,
  keepCapturedFrame,
  listFrameSeqs,
  readCaptureInterval,
  readCaptureTimes,
  writeCaptureState,
} from '@/lib/timelapse/storage';

// TL-1 T1–T3 · the camera lock-in, drawn over the running session screen.
//
//   countdown (T1)  live preview, a 3-2-1 to aim the phone; tap anywhere to start now
//   dim (T2)        near-black: faint REC dot, the clock, "Tap to wake"; brightness to minimum
//   awake (T3)      live preview behind the clock, Pause / Finish, Camera off; back to dim in 5s
//
// Frames, not video: one still every intervalMs (lib/timelapse/frames.ts decimates so a session
// of any length ends with ≤ MAX_FRAMES). No audio, ever — mode="picture", no microphone permission asked,
// shutter sound off. The REC dot is on screen in every phase that films.
//
// The screen is held awake for the whole camera session (expo-keep-awake, tagged), and the
// user's brightness comes back on wake, pause, finish, unmount, background (HonestTimeSync) and at
// the next launch if the app died dimmed (lib/timelapse/brightness.ts).

const COUNTDOWN_FROM = 3;
const REDIM_MS = 5000;
const KEEP_AWAKE_TAG = 'philoi-timelapse';
// 1080p stills for a 1080×1920 clip: 720p ones were upscaled, and read soft (QA 2026-12-15).
const TARGET_PIXELS = 1920 * 1080;

type Phase = 'countdown' | 'dim' | 'awake';

type CameraModule = typeof import('expo-camera');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, as gym-clip-recorder
const loadCamera = (): CameraModule => require('expo-camera') as CameraModule;

/** The available size closest to 720p (the spec's ~720p still). iOS also lists presets like "High". */
function pickPictureSize(sizes: string[]): string | undefined {
  let best: string | undefined;
  let bestDelta = Infinity;
  for (const s of sizes) {
    const m = /^(\d+)x(\d+)$/.exec(s);
    if (!m) continue;
    const delta = Math.abs(Number(m[1]) * Number(m[2]) - TARGET_PIXELS);
    if (delta < bestDelta) {
      best = s;
      bestDelta = delta;
    }
  }
  return best;
}

export type TimelapseCameraProps = {
  sessionId: string;
  /** "Studying · KP344" */
  label: string;
  /** The campus spot auto check-in has you at, or null. Shown only on this screen. */
  placeName?: string | null;
  elapsedSeconds: number;
  paused: boolean;
  /** First timelapse on this phone: the countdown line adds "not at other people". */
  firstRun: boolean;
  facing: CameraFacing;
  /** Settings → Dim screen. Off = stays on the woken view. */
  dimEnabled: boolean;
  busy: boolean;
  onCountdownDone: () => void;
  onFlip: () => void;
  onCameraOff: () => void;
  onPauseToggle: () => void;
  onFinish: () => void;
};

export function TimelapseCamera(props: TimelapseCameraProps) {
  useKeepAwake(KEEP_AWAKE_TAG);
  const { CameraView } = loadCamera();
  const insets = useSafeAreaInsets();
  const cameraRef = useRef<InstanceType<typeof CameraView>>(null);
  const [rawPhase, setPhase] = useState<Phase>('countdown');
  const [count, setCount] = useState(COUNTDOWN_FROM);
  const [ready, setReady] = useState(false);
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const { paused, dimEnabled, onCountdownDone, sessionId } = props;
  // Pausing wakes the screen: a paused lock-in shouldn't sit on a black screen pretending to film.
  const phase: Phase = paused && rawPhase === 'dim' ? 'awake' : rawPhase;

  // ── countdown ──
  const finishCountdown = useCallback(() => {
    setPhase(dimEnabled ? 'dim' : 'awake');
    onCountdownDone();
  }, [dimEnabled, onCountdownDone]);
  useEffect(() => {
    if (phase !== 'countdown') return;
    const t = setTimeout(() => (count <= 1 ? finishCountdown() : setCount(count - 1)), 1000);
    return () => clearTimeout(t);
  }, [phase, count, finishCountdown]);

  // ── dim / wake ──
  useEffect(() => {
    if (phase === 'dim' && !paused) void dimScreen();
    else void restoreScreen();
  }, [phase, paused]);
  useEffect(() => () => void restoreScreen(), []);
  useEffect(() => {
    if (phase !== 'awake' || paused || !dimEnabled) return;
    const t = setTimeout(() => setPhase('dim'), REDIM_MS);
    return () => clearTimeout(t);
  }, [phase, paused, dimEnabled]);

  // ── capture ──
  // Relaunch mid-session: pick up the stills already on disk and the interval they reached.
  const [resumedCapture] = useState<CaptureState>(() => {
    const kept = listFrameSeqs(sessionId);
    return {
      ...initialCapture(),
      kept,
      times: readCaptureTimes(sessionId, kept),
      nextSeq: kept.length ? kept[kept.length - 1] + 1 : 0,
      intervalMs: readCaptureInterval(sessionId) ?? initialCapture().intervalMs,
    };
  });
  const captureRef = useRef<CaptureState>(resumedCapture);
  const filming = phase !== 'countdown' && !paused && ready;
  useEffect(() => {
    if (!filming) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // 22_FIX §A4: the REAL average spacing on this phone, logged once when filming stops.
    const stats = { lastAt: 0, sumGap: 0, gaps: 0, targetMs: captureRef.current.intervalMs };
    const noteCaptureInterval = (atMs: number) => {
      if (stats.lastAt > 0) {
        stats.sumGap += atMs - stats.lastAt;
        stats.gaps += 1;
      }
      stats.lastAt = atMs;
    };
    const shoot = async () => {
      const cam = cameraRef.current;
      const state = captureRef.current;
      if (cancelled || !cam) return;
      const claimed = claimSeq(state);
      captureRef.current = claimed.state;
      try {
        // skipProcessing: Android skips its re-encode pass (a big cut in capture time); the JPEG keeps
        // its EXIF orientation, which both encoders honour. `mirror` stays off, so a front-camera
        // still is NOT mirrored (text in frame reads right) even though the preview is.
        const pic = await cam.takePictureAsync({ quality: 0.5, skipProcessing: true, shutterSound: false, exif: false });
        if (cancelled || !pic?.uri) return;
        const atMs = Date.now();
        await keepCapturedFrame(sessionId, claimed.seq, pic.uri);
        const res = addFrame(captureRef.current, claimed.seq, atMs);
        captureRef.current = res.state;
        res.drop.forEach((seq) => deleteFrame(sessionId, seq));
        writeCaptureState(sessionId, res.state.intervalMs, res.state.kept, res.state.times);
        noteCaptureInterval(atMs);
      } catch {
        // One missed still is invisible in a clip; never surface it over a running lock-in.
      } finally {
        if (!cancelled) timer = setTimeout(shoot, captureRef.current.intervalMs);
      }
    };
    // The first still right away, so even a very short session has its opening frame.
    void shoot();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (stats.gaps >= 5) {
        void track('timelapse_capture_interval_ms', {
          avg_ms: Math.round(stats.sumGap / stats.gaps),
          target_ms: stats.targetMs,
          stills: stats.gaps + 1,
        });
      }
    };
  }, [filming, sessionId]);

  const onReady = useCallback(async () => {
    setReady(true);
    try {
      const sizes = (await cameraRef.current?.getAvailablePictureSizesAsync()) ?? [];
      setPictureSize(pickPictureSize(sizes));
    } catch {
      // Default size is fine; the encoder scales.
    }
  }, []);

  const wake = () => {
    if (phase === 'dim') setPhase('awake');
  };

  const clock = formatClock(props.elapsedSeconds);
  const showPreview = phase !== 'dim' || paused;

  return (
    <View style={StyleSheet.absoluteFill}>
      <StatusBar hidden={phase === 'dim'} />
      {/* Mounted through dim: the camera has to stay open to take stills. Inactive while paused. */}
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing={props.facing}
        mode="picture"
        active={!paused}
        animateShutter={false}
        pictureSize={pictureSize}
        onCameraReady={onReady}
      />

      {phase === 'countdown' && (
        <Pressable style={StyleSheet.absoluteFill} onPress={finishCountdown} accessibilityLabel="Start filming now">
          <View style={[styles.topRow, { top: insets.top + 12 }]}>
            <Pill text={props.label} />
            <Pill text="Starting" rec />
          </View>
          {/* T1's dashed aim frame: where you (front) or the desk (back) should sit in the shot. */}
          <View style={styles.aimFrame} pointerEvents="none" />
          <View style={styles.countWrap} pointerEvents="none">
            <Text style={styles.countNum}>{Math.max(count, 1)}</Text>
            <Text style={styles.countLine}>{framingHint(props.facing, props.firstRun)}</Text>
          </View>
          <View style={[styles.roundRow, { bottom: insets.bottom + 34 }]}>
            <RoundButton icon="camera-flip" label="Flip" onPress={props.onFlip} />
            <RoundButton icon="camera-off" label="Camera off" onPress={props.onCameraOff} />
          </View>
        </Pressable>
      )}

      {phase === 'dim' && !paused && (
        <Pressable style={[StyleSheet.absoluteFill, styles.dim]} onPress={wake} accessibilityLabel="Tap to wake">
          <View style={[styles.dimRec, { top: insets.top + 24 }]}>
            <View style={styles.recDot} />
            <Text style={styles.dimRecText}>REC</Text>
          </View>
          <Text style={styles.dimClock}>{clock}</Text>
          <Text style={[styles.dimHint, { bottom: insets.bottom + 48 }]}>Tap to wake</Text>
        </Pressable>
      )}

      {showPreview && phase !== 'countdown' && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <View style={[styles.topRow, { top: insets.top + 12 }]}>
            {paused ? <Pill text={`Paused · ${clock}`} /> : <Pill text={`REC · ${clock}`} rec />}
            <Pressable onPress={props.onCameraOff} accessibilityRole="button" accessibilityLabel="Camera off">
              <Pill text="Camera off" icon="camera-off" />
            </Pressable>
          </View>
          <LinearGradient
            colors={['transparent', 'rgba(5,3,12,0.92)']}
            locations={[0, 0.4]}
            style={[styles.bottom, { paddingBottom: insets.bottom + 26 }]}>
            <Text style={styles.bigClock}>{clock}</Text>
            {props.placeName && !paused ? (
              <Text style={styles.subtle} numberOfLines={1}>
                Locked in at {props.placeName}
              </Text>
            ) : null}
            <Text style={styles.subtle}>
              {paused ? 'Paused — the clock and camera are stopped' : dimEnabled ? 'Back to dim in 5s' : 'Filming'}
            </Text>
            <View style={styles.btnRow}>
              <Pressable
                style={[styles.btn, styles.ghost]}
                onPress={props.onPauseToggle}
                disabled={props.busy}
                accessibilityRole="button"
                accessibilityLabel={paused ? 'Resume lock-in' : 'Pause lock-in'}>
                <Icon name={paused ? 'play' : 'pause'} size={15} color={Colors.ink} />
                <Text style={styles.ghostLabel}>{paused ? 'Resume' : 'Pause'}</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, styles.ember]}
                onPress={props.onFinish}
                disabled={props.busy}
                accessibilityRole="button"
                accessibilityLabel="Finish lock-in">
                <Icon name="stop" size={15} color="#2A1206" />
                <Text style={styles.emberLabel}>{props.busy ? 'Finishing…' : 'Finish'}</Text>
              </Pressable>
            </View>
          </LinearGradient>
          {/* Tapping the preview itself restarts the 5s re-dim. */}
          {!paused && dimEnabled && (
            <Pressable style={styles.previewTap} onPress={() => setPhase('awake')} accessibilityElementsHidden />
          )}
        </View>
      )}
    </View>
  );
}

/** V4 §F: the timelapse films the person, so the default (front) hint is about propping the phone. */
function framingHint(facing: CameraFacing, firstRun: boolean): string {
  if (facing === 'front') {
    return firstRun ? 'Prop your phone so it can see you — not other people.' : 'Prop your phone so it can see you';
  }
  return firstRun ? 'Point it at your desk, not at other people.' : 'Point it at your desk';
}

function Pill({ text, rec, icon }: { text: string; rec?: boolean; icon?: IconName }) {
  return (
    <View style={styles.pill}>
      {rec && <View style={styles.recDot} />}
      {icon && <Icon name={icon} size={13} color="#FFFFFF" />}
      <Text style={styles.pillText} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

function RoundButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable style={styles.round} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}>
      <View style={styles.roundDisc}>
        <Icon name={icon} size={20} color="#FFFFFF" />
      </View>
      <Text style={styles.roundLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  topRow: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(5,3,12,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    maxWidth: 220,
  },
  pillText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
  recDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#FF4D4D' },
  aimFrame: {
    position: 'absolute',
    top: '20%',
    left: '12%',
    right: '12%',
    height: '46%',
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.6)',
  },
  countWrap: { position: 'absolute', top: '40%', left: 0, right: 0, alignItems: 'center' },
  countNum: {
    fontFamily: Fonts.black,
    fontSize: 64,
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 20,
  },
  countLine: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#FFFFFF', marginTop: 4, textAlign: 'center' },
  roundRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 22 },
  round: { alignItems: 'center', gap: 6 },
  roundDisc: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(5,3,12,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundLabel: { fontFamily: Fonts.bodyBold, fontSize: 11, color: '#FFFFFF' },
  dim: { backgroundColor: '#030205' },
  dimRec: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  dimRecText: { fontFamily: Fonts.bodyExtraBold, fontSize: 11, letterSpacing: 2, color: 'rgba(255,255,255,0.28)' },
  dimClock: {
    position: 'absolute',
    top: '44%',
    left: 0,
    right: 0,
    textAlign: 'center',
    fontFamily: Fonts.black,
    fontSize: 44,
    letterSpacing: -1,
    color: 'rgba(255,255,255,0.22)',
  },
  dimHint: { position: 'absolute', left: 0, right: 0, textAlign: 'center', fontFamily: Fonts.body, fontSize: 11, color: 'rgba(255,255,255,0.2)' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 40, paddingHorizontal: 18 },
  bigClock: {
    textAlign: 'center',
    fontFamily: Fonts.black,
    fontSize: 52,
    letterSpacing: -2,
    color: Colors.ink,
    textShadowColor: 'rgba(255,122,47,0.5)',
    textShadowRadius: 22,
  },
  subtle: { textAlign: 'center', fontFamily: Fonts.bodyBold, fontSize: 12, color: Colors.muted, marginTop: 2 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  btn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 14, paddingVertical: 13 },
  ghost: { backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  ghostLabel: { fontFamily: Fonts.bodyExtraBold, fontSize: 14, color: Colors.ink },
  ember: { backgroundColor: Colors.navEmber },
  emberLabel: { fontFamily: Fonts.bodyExtraBold, fontSize: 14, color: '#2A1206' },
  previewTap: { position: 'absolute', top: 80, left: 0, right: 0, bottom: 220 },
});
