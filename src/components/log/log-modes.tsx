import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';

import { DailyLog } from '@/components/log/daily-log';
import { PlacesDeck } from '@/components/log/places-deck';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useAfterglowMode } from '@/lib/afterglow-mode';

// THE LOG'S TWO MODES (FEED_AND_NAV §3): Friends ↔ Places, with NO visible toggle.
//
//   · Double-tap the feed (two taps < 320ms, no drag) switches mode. A transient pill names the mode
//     you landed in, then fades.
//   · The last mode is remembered for the app session (module memory — a per-device convenience;
//     a cold start opens on Friends).
//   · Both modes stay mounted so switching back is instant and keeps your scroll position; the hidden
//     one stops polling.
//
// Known limit: a card's own tap (open the post) fires on the FIRST tap, so a double tap that lands on
// a post's photo opens the post. Gaps, the rail and every non-pressable area switch cleanly; in
// Places the deck's tap zones wait for the double tap to fail.

export type LogMode = 'friends' | 'places';

let sessionMode: LogMode = 'friends';
let hintShown = false;

const LABEL: Record<LogMode, string> = { friends: 'Friends', places: 'Places' };

export function LogModes() {
  const [mode, setModeState] = useState<LogMode>(sessionMode);
  // The first time the Log is seen this session, the pill says how to switch (there is no button).
  const [showHint] = useState(() => !hintShown);
  const [pillText, setPillText] = useState<string>(() =>
    showHint ? `${LABEL[sessionMode]} · double-tap for ${LABEL[sessionMode === 'friends' ? 'places' : 'friends']}` : LABEL[sessionMode]
  );
  const pill = useSharedValue(0);

  const animatePill = useCallback(
    (hold: number) => {
      pill.set(withSequence(withTiming(1, { duration: 140 }), withDelay(hold, withTiming(0, { duration: 260 }))));
    },
    [pill]
  );

  const flash = useCallback(
    (text: string) => {
      setPillText(text);
      animatePill(900);
    },
    [animatePill]
  );

  useEffect(() => {
    if (!showHint) return;
    hintShown = true;
    animatePill(2200);
  }, [showHint, animatePill]);

  const toggle = useCallback(() => {
    // sessionMode always mirrors `mode`, so it is the current value without a stale closure.
    const next: LogMode = sessionMode === 'friends' ? 'places' : 'friends';
    sessionMode = next;
    setModeState(next);
    flash(LABEL[next]);
  }, [flash]);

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

  const pillStyle = useAnimatedStyle(() => ({
    opacity: pill.value,
    transform: [{ translateY: (1 - pill.value) * -6 }],
  }));

  return (
    <View style={styles.root}>
      <GestureDetector gesture={doubleTap}>
        <View style={styles.root} accessibilityHint="Double-tap to switch between Friends and Places">
          <View style={[styles.root, mode !== 'friends' && styles.hidden]}>
            <DailyLog />
          </View>
          <View style={[styles.root, mode !== 'places' && styles.hidden]}>
            <PlacesDeck active={mode === 'places'} doubleTap={doubleTap} />
          </View>
        </View>
      </GestureDetector>
      <Animated.View pointerEvents="none" style={[styles.pill, pillStyle]}>
        <View style={[styles.pillDot, mode === 'places' && styles.pillDotPlaces]} />
        <Text style={styles.pillText}>{pillText}</Text>
      </Animated.View>
      {/* Screen readers can't double-tap a region as a gesture: give them a real control. */}
      <Pressable
        style={styles.a11ySwitch}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={`Switch to ${LABEL[mode === 'friends' ? 'places' : 'friends']}`}
        importantForAccessibility="yes"
        accessible
      />
    </View>
  );
}

/** The moon in the Log's header: Afterglow mode for the whole app (FEED_AND_NAV §5). */
export function AfterglowModeButton() {
  const { on, status, setOn } = useAfterglowMode();
  return (
    <Pressable
      onPress={() => {
        if (!setOn(!on) && !status.open) Alert.alert('Afterglow', `${status.reason}`.trim() || 'Afterglow opens on weekend nights.');
      }}
      hitSlop={6}
      style={[styles.moonBtn, on && styles.moonBtnOn]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: !status.open }}
      accessibilityLabel="Afterglow night mode"
      accessibilityHint={status.open ? status.label : status.reason}>
      <Icon name="moon" size={18} color={on ? '#FFD27A' : status.open ? '#b98bff' : V2.dim} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  hidden: { display: 'none' },
  pill: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(14,10,28,.92)',
    borderWidth: 1,
    borderColor: V2.line,
  },
  pillDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: V2.ember2 },
  pillDotPlaces: { backgroundColor: '#39D98A' },
  pillText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  a11ySwitch: { position: 'absolute', width: 1, height: 1, opacity: 0 },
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
