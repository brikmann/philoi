import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';

import { DailyLog } from '@/components/log/daily-log';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { useAfterglowMode } from '@/lib/afterglow-mode';
import { useAuth } from '@/lib/auth/auth-context';

// HOME: PEOPLE ↔ PLACES (21_FIX_map_nav_v4 §E2). Replaces the FEED_AND_NAV §3 Home | Places pill,
// its double-tap shortcut and the Places swipe deck.
//
//   · A two-segment People | Places pill, centred directly under the Home header and above the
//     stories row. A tap ANYWHERE on it flips the mode, with a light haptic and a quick crossfade.
//   · People: the normal feed, the stories row shows people.
//   · Places: the feed does NOT change (same posts, layout, scroll position). Only the stories row
//     swaps to place tiles; tapping a tile filters the feed to that place (DailyLog owns that).
//   · Switching back to People clears any place filter.
//   · The last choice is remembered per account (AsyncStorage, keyed by user id); default People.

export type HomeMode = 'people' | 'places';

const MODES: { key: HomeMode; label: string }[] = [
  { key: 'people', label: 'People' },
  { key: 'places', label: 'Places' },
];
const SEGMENT_W = 82;

const modeKey = (userId: string) => `philoi.home.mode.v1:${userId}`;
// The last mode per account this app session, so a remount doesn't flash People first.
const sessionModes = new Map<string, HomeMode>();

function useHomeMode(userId: string | undefined): [HomeMode, (next: HomeMode) => void] {
  const [state, setState] = useState<{ userId: string | undefined; mode: HomeMode }>(() => ({
    userId,
    mode: (userId && sessionModes.get(userId)) || 'people',
  }));
  // A different account signed in: start from its own remembered mode (or People).
  let current = state;
  if (state.userId !== userId) {
    current = { userId, mode: (userId && sessionModes.get(userId)) || 'people' };
    setState(current);
  }

  useEffect(() => {
    if (!userId || sessionModes.has(userId)) return;
    let cancelled = false;
    AsyncStorage.getItem(modeKey(userId))
      .then((v) => {
        // A tap before storage answered wins over the stored value.
        if (cancelled || sessionModes.has(userId) || (v !== 'people' && v !== 'places')) return;
        sessionModes.set(userId, v);
        setState((s) => (s.userId === userId ? { userId, mode: v } : s));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const setMode = useCallback(
    (next: HomeMode) => {
      setState({ userId, mode: next });
      if (!userId) return;
      sessionModes.set(userId, next);
      AsyncStorage.setItem(modeKey(userId), next).catch(() => {});
    },
    [userId]
  );
  return [current.mode, setMode];
}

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
 * The Home tab body: the People | Places pill, an optional banner under it, then the feed.
 * `banner` is passed in so the pill can sit directly under the top bar.
 */
export function LogModes({ banner }: { banner?: ReactNode }) {
  const { session } = useAuth();
  const [mode, setMode] = useHomeMode(session?.user.id);
  const reduceMotion = useReduceMotion();
  const [notice, setNotice] = useState<string | null>(null);
  const noticeShown = useSharedValue(0);
  const thumb = useSharedValue(mode === 'places' ? 1 : 0);

  // Keep the thumb on the right segment when the mode changes from storage or an account switch.
  useEffect(() => {
    thumb.set(withTiming(mode === 'places' ? 1 : 0, { duration: reduceMotion ? 0 : 160 }));
  }, [mode, reduceMotion, thumb]);

  const flip = useCallback(() => {
    if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setMode(mode === 'people' ? 'places' : 'people');
  }, [mode, setMode]);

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

  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: thumb.value * SEGMENT_W }] }));
  const noticeStyle = useAnimatedStyle(() => ({
    opacity: noticeShown.value,
    transform: [{ translateY: (1 - noticeShown.value) * -6 }],
  }));

  const other = mode === 'people' ? 'Places' : 'People';
  return (
    <View style={styles.root}>
      <View style={styles.switchRow}>
        {/* One target: a tap anywhere on the pill flips it. */}
        <Pressable
          onPress={flip}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          style={styles.switch}
          accessibilityRole="button"
          accessibilityLabel={`Feed: ${mode === 'people' ? 'People' : 'Places'}`}
          accessibilityHint={`Switches to ${other}`}>
          <Animated.View pointerEvents="none" style={[styles.thumb, thumbStyle]} />
          {MODES.map((m) => (
            <View key={m.key} style={styles.segment}>
              <Text style={[styles.segmentText, mode === m.key && styles.segmentTextOn]}>{m.label}</Text>
            </View>
          ))}
        </Pressable>
      </View>
      {banner}
      <View style={styles.root}>
        <DailyLog mode={mode} />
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
  // A dark capsule; the selected segment is a light chip with dark ink that slides across.
  switchRow: { alignItems: 'center', paddingBottom: 10 },
  switch: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(14,10,28,.92)',
    borderWidth: 1,
    borderColor: V2.line,
  },
  thumb: { position: 'absolute', top: 3, bottom: 3, left: 3, width: SEGMENT_W, borderRadius: 999, backgroundColor: V2.ink },
  segment: { width: SEGMENT_W, paddingVertical: 6, alignItems: 'center', borderRadius: 999 },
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
