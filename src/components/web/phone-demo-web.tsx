import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Rect } from 'react-native-svg';

import { FLAME_ASPECT_RATIO, FlameSvg } from '@/components/flame-icon';
import { NightSky } from '@/components/ui/night-sky';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { useDocumentVisible } from '@/hooks/use-document-visible';

// The front door's phone (WEB-2 §3): three real app moments, drawn as components rather than
// screenshotted so they stay crisp at any size — the lock-in (its flame halo breathing), a friend's
// photo post, and an Afterglow post under the night sky.
//
// Each holds ~4s, then crossfades (0.5s, with a 1.02 → 1 settle). The cycle stops while the tab is
// hidden, and with reduced motion on it is the lock-in alone, still.

const HOLD_MS = 4000;
const FADE_MS = 500;
const SCREEN_W = 280;
const SCREEN_H = 592;

type Slide = 'lockin' | 'photo' | 'afterglow';
const SLIDES: Slide[] = ['lockin', 'photo', 'afterglow'];
const LABELS: Record<Slide, string> = {
  lockin: 'The Philoi lock-in timer',
  photo: "A friend's photo post",
  afterglow: 'An Afterglow post',
};

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => live && setReduce(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

export function PhoneDemo() {
  const reduceMotion = useReduceMotion();
  const visible = useDocumentVisible();
  const [index, setIndex] = useState(0);
  const [fades] = useState(() => SLIDES.map((_, i) => new Animated.Value(i === 0 ? 1 : 0)));

  const running = visible && !reduceMotion;

  useEffect(() => {
    if (!running) return;
    const id = setTimeout(() => setIndex((i) => (i + 1) % SLIDES.length), HOLD_MS + FADE_MS);
    return () => clearTimeout(id);
  }, [running, index]);

  useEffect(() => {
    // Reduced motion: the lock-in, still — no fade to it either.
    const target = reduceMotion ? 0 : index;
    if (reduceMotion) {
      fades.forEach((v, i) => v.setValue(i === target ? 1 : 0));
      return;
    }
    Animated.parallel(
      fades.map((v, i) =>
        Animated.timing(v, {
          toValue: i === target ? 1 : 0,
          duration: FADE_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: false,
        }),
      ),
    ).start();
  }, [index, reduceMotion, fades]);

  const shown = reduceMotion ? 'lockin' : SLIDES[index];

  return (
    <View style={styles.phone} role="img" accessibilityLabel={LABELS[shown]}>
      <View style={styles.screen}>
        {SLIDES.map((slide, i) => (
          <Animated.View
            key={slide}
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: fades[i],
                transform: [{ scale: fades[i].interpolate({ inputRange: [0, 1], outputRange: [1.02, 1] }) }],
              },
            ]}>
            {slide === 'lockin' && <LockInScreen breathing={!reduceMotion && visible} />}
            {slide === 'photo' && <PhotoPostScreen />}
            {slide === 'afterglow' && <AfterglowScreen />}
          </Animated.View>
        ))}
        <View style={styles.island} />
      </View>
    </View>
  );
}

function LockInScreen({ breathing }: { breathing: boolean }) {
  const [seconds, setSeconds] = useState(52 * 60 + 14);
  const [halo] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!breathing) return;
    const tick = setInterval(() => setSeconds((s) => s + 1), 1000);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(halo, { toValue: 1, duration: 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: false }),
        Animated.timing(halo, { toValue: 0, duration: 2200, easing: Easing.inOut(Easing.sin), useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => {
      clearInterval(tick);
      loop.stop();
    };
  }, [breathing, halo]);

  const clock = useMemo(() => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, [seconds]);

  return (
    <View style={styles.lockin}>
      <Text style={styles.lockedIn}>LOCKED IN</Text>
      <View style={styles.flameWrap}>
        <Animated.View
          style={[
            styles.flameGlow,
            {
              opacity: halo.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }),
              transform: [{ scale: halo.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.08] }) }],
            },
          ]}
        />
        <FlameSvg width={116 * FLAME_ASPECT_RATIO} height={116} />
      </View>
      <Text style={styles.timer}>{clock}</Text>
      <Text style={styles.doing}>Studying · Calc II</Text>
      <Text style={styles.nudge}>12 of your people are locked in now</Text>
      <View style={styles.phoneButtons}>
        <View style={styles.pauseBtn}>
          <Text style={styles.pauseLabel}>Pause</Text>
        </View>
        <LinearGradient colors={['#FF7A2F', '#FFD27A']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.endBtn}>
          <Text style={styles.endLabel}>End</Text>
        </LinearGradient>
      </View>
    </View>
  );
}

// A study-desk photo, drawn: lamp glow, laptop, mug, a stack of books.
function DeskPhoto() {
  return (
    <View style={styles.photo}>
      <LinearGradient colors={['#3B2366', '#8A3F4E', '#F08A4B']} start={{ x: 0, y: 0 }} end={{ x: 0.3, y: 1 }} style={StyleSheet.absoluteFill} />
      <Svg width="100%" height="100%" viewBox="0 0 248 300" style={StyleSheet.absoluteFill}>
        <Circle cx="196" cy="70" r="70" fill="#FFD27A" opacity={0.22} />
        <Circle cx="196" cy="70" r="30" fill="#FFE7B0" opacity={0.5} />
        <Rect x="0" y="216" width="248" height="84" fill="#1B1030" opacity={0.85} />
        <Rect x="52" y="150" width="112" height="70" rx="6" fill="#120B22" />
        <Rect x="58" y="156" width="100" height="58" rx="3" fill="#2E2150" />
        <Rect x="36" y="218" width="144" height="8" rx="3" fill="#0C0718" />
        <Rect x="188" y="188" width="26" height="32" rx="4" fill="#E9DCCF" />
        <Rect x="196" y="176" width="2" height="10" rx="1" fill="#E9DCCF" opacity={0.5} />
        <Rect x="12" y="196" width="34" height="10" rx="2" fill="#5B3B8C" />
        <Rect x="14" y="186" width="30" height="10" rx="2" fill="#B5543A" />
        <Rect x="10" y="206" width="38" height="11" rx="2" fill="#2C6E6A" />
      </Svg>
    </View>
  );
}

function PhotoPostScreen() {
  return (
    <View style={styles.feed}>
      <Text style={styles.feedTitle}>Log</Text>
      <View style={styles.post}>
        <View style={styles.postHead}>
          <LinearGradient colors={['#FF7A2F', '#B98BFF']} style={styles.avatar}>
            <Text style={styles.avatarLetter}>M</Text>
          </LinearGradient>
          <View>
            <Text style={styles.postName}>Maya</Text>
            <Text style={styles.postMeta}>at Laurier Library · 12m</Text>
          </View>
        </View>
        <DeskPhoto />
        <Text style={styles.caption}>hour 3. the library has no business being this cozy</Text>
        <View style={styles.reactions}>
          <Ionicons name="flame" size={15} color={Colors.ember} />
          <Text style={styles.reactionCount}>14</Text>
          <Ionicons name="chatbubble-outline" size={14} color={Colors.spaceDim} style={styles.reactionGap} />
          <Text style={styles.reactionCount}>3</Text>
        </View>
      </View>
    </View>
  );
}

function AfterglowScreen() {
  return (
    <View style={styles.afterglow}>
      <NightSky width={SCREEN_W} height={SCREEN_H} />
      <Text style={styles.afterglowKicker}>AFTERGLOW</Text>
      <View style={styles.afterglowCard}>
        <Text style={styles.afterglowWhen}>Tonight · 11:40 pm</Text>
        <Text style={styles.afterglowBig}>2h 40m</Text>
        <Text style={styles.afterglowSub}>locked in with 5 friends</Text>
        <View style={styles.faces}>
          {['#FF7A2F', '#B98BFF', '#4ADE80', '#FFD27A', '#6EC1FF'].map((c, i) => (
            <View key={c} style={[styles.face, { backgroundColor: c, marginLeft: i === 0 ? 0 : -8 }]} />
          ))}
        </View>
        <Text style={styles.afterglowCaption}>late one. worth it.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  phone: {
    width: SCREEN_W + 20,
    height: SCREEN_H + 20,
    borderRadius: 48,
    padding: 10,
    backgroundColor: '#05030B',
    borderWidth: 1,
    borderColor: '#2A2140',
    boxShadow: '0 30px 80px rgba(255, 122, 47, 0.16)',
  },
  screen: { flex: 1, borderRadius: 38, backgroundColor: '#120B22', overflow: 'hidden' },
  island: { position: 'absolute', top: 12, alignSelf: 'center', width: 92, height: 26, borderRadius: 13, backgroundColor: '#000' },

  lockin: { flex: 1, alignItems: 'center', paddingHorizontal: Spacing.four, paddingTop: 78 },
  lockedIn: { fontFamily: Fonts.bodyBold, fontSize: 12, letterSpacing: 3, color: Colors.ember },
  flameWrap: { marginTop: Spacing.four, width: 180, height: 180, alignItems: 'center', justifyContent: 'center' },
  flameGlow: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255, 122, 47, 0.26)',
    filter: 'blur(28px)',
  },
  timer: { marginTop: Spacing.three, fontFamily: Fonts.displayHeavy, fontSize: 56, color: Colors.ink, fontVariant: ['tabular-nums'] },
  doing: { marginTop: Spacing.one, fontFamily: Fonts.body, fontSize: 15, color: Colors.spaceDim },
  nudge: { marginTop: Spacing.four, fontFamily: Fonts.bodySemiBold, fontSize: 13, color: '#4ADE80' },
  phoneButtons: { marginTop: Spacing.four, flexDirection: 'row', gap: Spacing.two, width: '100%' },
  pauseBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 210, 122, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pauseLabel: { fontFamily: Fonts.bodyBold, fontSize: 16, color: Colors.ember },
  endBtn: { flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  endLabel: { fontFamily: Fonts.bodyBold, fontSize: 16, color: '#1A0E05' },

  feed: { flex: 1, paddingTop: 56, paddingHorizontal: Spacing.three },
  feedTitle: { fontFamily: Fonts.displayHeavy, fontSize: 24, color: Colors.ink, marginBottom: Spacing.three },
  post: { borderRadius: 18, backgroundColor: '#1A1230', padding: Spacing.three, gap: Spacing.two },
  postHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { fontFamily: Fonts.bodyBold, fontSize: 15, color: '#1A0E05' },
  postName: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  postMeta: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },
  photo: { height: 300, borderRadius: 12, overflow: 'hidden' },
  caption: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 19, color: Colors.ink },
  reactions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  reactionCount: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.spaceDim },
  reactionGap: { marginLeft: Spacing.three },

  afterglow: { flex: 1, backgroundColor: '#0B0718', alignItems: 'center', paddingTop: 84, paddingHorizontal: Spacing.four },
  afterglowKicker: { fontFamily: Fonts.bodyBold, fontSize: 12, letterSpacing: 3, color: '#B98BFF' },
  afterglowCard: {
    marginTop: Spacing.five,
    width: '100%',
    borderRadius: 22,
    paddingVertical: Spacing.five,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
    backgroundColor: 'rgba(42, 26, 80, 0.62)',
    borderWidth: 1,
    borderColor: 'rgba(185, 139, 255, 0.28)',
  },
  afterglowWhen: { fontFamily: Fonts.body, fontSize: 13, color: Colors.spaceDim },
  afterglowBig: { marginTop: Spacing.two, fontFamily: Fonts.displayHeavy, fontSize: 48, color: Colors.ink },
  afterglowSub: { fontFamily: Fonts.body, fontSize: 15, color: '#D8C8FF' },
  faces: { marginTop: Spacing.four, flexDirection: 'row' },
  face: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: '#2A1A50' },
  afterglowCaption: { marginTop: Spacing.four, fontFamily: Fonts.body, fontSize: 14, color: Colors.ink },
});
