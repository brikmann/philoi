import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';

import { DailyLog } from '@/components/log/daily-log';
import { PlacesDeck } from '@/components/log/places-deck';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useAfterglowMode } from '@/lib/afterglow-mode';

// THE LOG'S TWO MODES (FEED_AND_NAV §3): Home ↔ Places.
//
//   · A visible Home | Places pill sits under the top bar (device audit B: double-tap alone was
//     undiscoverable). It is styled like the Map's Friends | Places pill (LAUNCH_REDESIGN_v2 mock 8).
//   · Double-tap the feed (two taps < 320ms, no drag) still switches mode, as a shortcut.
//   · The last mode is remembered for the app session (module memory — a per-device convenience;
//     a cold start opens on Home).
//   · Both modes stay mounted so switching back is instant and keeps your scroll position; the hidden
//     one stops polling.
//
// Known limit: a card's own tap (open the post) fires on the FIRST tap, so a double tap that lands on
// a post's photo opens the post. Gaps, the rail and every non-pressable area switch cleanly; in
// Places the deck's tap zones wait for the double tap to fail.

export type LogMode = 'friends' | 'places';

let sessionMode: LogMode = 'friends';

const MODES: { key: LogMode; label: string }[] = [
  { key: 'friends', label: 'Home' },
  { key: 'places', label: 'Places' },
];

// ── The Log's in-theme notice ──
// A short, dark toast under the mode pill. The header's moon lives in AppTopBar (a sibling of
// LogModes), so it reaches the notice through this tiny module-level channel rather than a context.
type NoticeListener = (text: string) => void;
const noticeListeners = new Set<NoticeListener>();

function showLogNotice(text: string) {
  AccessibilityInfo.announceForAccessibility(text);
  noticeListeners.forEach((listener) => listener(text));
}

/**
 * The Log tab: the Home | Places pill, an optional banner under it (campus verification), then the
 * two modes. `banner` is passed in so the pill can sit directly under the top bar.
 */
export function LogModes({ banner }: { banner?: ReactNode }) {
  const [mode, setModeState] = useState<LogMode>(sessionMode);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeShown = useSharedValue(0);

  const setMode = useCallback((next: LogMode) => {
    sessionMode = next;
    setModeState(next);
  }, []);

  const toggle = useCallback(() => {
    // sessionMode always mirrors `mode`, so it is the current value without a stale closure.
    setMode(sessionMode === 'friends' ? 'places' : 'friends');
  }, [setMode]);

  useEffect(() => {
    const listener: NoticeListener = (text) => {
      setNotice(text);
      noticeShown.set(withSequence(withTiming(1, { duration: 160 }), withDelay(3400, withTiming(0, { duration: 260 }))));
    };
    noticeListeners.add(listener);
    return () => {
      noticeListeners.delete(listener);
    };
  }, [noticeShown]);

  const doubleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .maxDelay(320)
        .maxDistance(12)
        .runOnJS(true)
        .onEnd((_e, ok) => {
          if (ok) toggle();
        }),
    [toggle]
  );

  const noticeStyle = useAnimatedStyle(() => ({
    opacity: noticeShown.value,
    transform: [{ translateY: (1 - noticeShown.value) * -6 }],
  }));

  return (
    <View style={styles.root}>
      <View style={styles.switchRow}>
        <View style={styles.switch} accessibilityRole="tablist">
          {MODES.map((m) => {
            const on = mode === m.key;
            return (
              <Pressable
                key={m.key}
                onPress={() => setMode(m.key)}
                hitSlop={{ top: 6, bottom: 6 }}
                style={[styles.segment, on && styles.segmentOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={m.label}>
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {banner}
      <View style={styles.root}>
        <GestureDetector gesture={doubleTap}>
          <View style={styles.root}>
            <View style={[styles.root, mode !== 'friends' && styles.hidden]}>
              <DailyLog />
            </View>
            <View style={[styles.root, mode !== 'places' && styles.hidden]}>
              <PlacesDeck active={mode === 'places'} doubleTap={doubleTap} />
            </View>
          </View>
        </GestureDetector>
        {notice ? (
          <Animated.View pointerEvents="none" style={[styles.notice, noticeStyle]}>
            <Icon name="moon" size={15} color={V2.legend} />
            <Text style={styles.noticeText}>{notice}</Text>
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * The moon in the Log's header: Afterglow mode for the whole app (FEED_AND_NAV §5). Only exists
 * during nightlife hours (V4 §G) — outside them it isn't drawn at all, not greyed out.
 */
export function AfterglowModeButton() {
  const { on, status, setOn } = useAfterglowMode();
  if (!status.open) return null;
  return (
    <Pressable
      onPress={() => {
        // Turning it on re-themes the whole app: say so (and when it ends) in the Log's notice.
        if (setOn(!on) && !on) showLogNotice(`Afterglow on · ${status.label}`);
      }}
      hitSlop={6}
      style={[styles.moonBtn, on && styles.moonBtnOn]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Afterglow night mode"
      accessibilityHint={status.label}>
      <Icon name="moon" size={18} color={on ? '#FFD27A' : '#b98bff'} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hidden: { display: 'none' },
  // Mock 8's pill: a dark capsule, the selected segment a light chip with dark ink.
  switchRow: { alignItems: 'center', paddingBottom: 10 },
  switch: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(14,10,28,.92)',
    borderWidth: 1,
    borderColor: V2.line,
  },
  segment: { paddingVertical: 6, paddingHorizontal: 18, borderRadius: 999 },
  segmentOn: { backgroundColor: V2.ink },
  segmentText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.dim },
  segmentTextOn: { color: V2.bg },
  notice: {
    position: 'absolute',
    top: 4,
    left: 20,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(14,10,28,.96)',
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,0.4)',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  noticeText: { flex: 1, fontFamily: Fonts.bodySemiBold, fontSize: 13, lineHeight: 18, color: V2.ink },
  moonBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: 'rgba(26,18,48,.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Lit (B1_DECISIONS §7): moonlight gold with a soft glow.
  moonBtnOn: {
    borderColor: 'rgba(255,210,122,0.55)',
    backgroundColor: 'rgba(255,210,122,0.12)',
    shadowColor: '#FFD27A',
    shadowOpacity: 0.8,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
});
