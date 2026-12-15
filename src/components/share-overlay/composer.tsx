import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Pressable, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

import { Icon, type IconName } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { usePhiloiPlus } from '@/hooks/use-philoi-plus';
import { track } from '@/lib/analytics';
import { useFlameRamp } from '@/lib/economy/flame-ramp';
import { useOverlayInkPrefs } from '@/lib/story-sticker/prefs';
import {
  canShareComposedToInstagram,
  captureSticker,
  saveStickerToLibrary,
  shareComposedToInstagram,
  shareStickerSystem,
  shareStickerToInstagram,
  shareStoryToInstagram,
  shareStoryToSnapchat,
  STORY_EXPORT,
} from '@/lib/story-sticker/share';

import { DARK_INK_THRESHOLD, sampleBrightness } from './brightness';
import { INKS, type Ink } from './ink';
import { Overlay, overlaySize, PLACE_TEMPLATES, PLUS_TEMPLATES, type OverlaySpec } from './overlay';

// SHARE-1 §4 · the composer (mocks "Composer 1 / 2" in SHARE_OVERLAYS.html).
//
//   1. Background: a photo or video from the camera roll, or "Sticker only".
//   2. Place it: drag + pinch the sticker over the shot. Light / Dark / Flame ink (auto-picked from
//      the photo's brightness under the sticker until the person taps one), a layout row, and the
//      Location toggle — off by default on EVERY share, never remembered as on, place name only.
//   3. Send: Instagram / Snapchat / Save / More.
//
// Without a native build (Part A): a photo is flattened (view-shot of the stage) for Save / More /
// Snapchat / Instagram-as-background; Sticker only keeps the movable-sticker hand-off; a VIDEO offers
// the sticker alone ("Add it over your video in Instagram") — nothing is burned into a video here.
// With Part B in the build, Instagram gets the photo or video as the background and the sticker as a
// movable sticker in one hand-off (feature-detected in share.ts).

export type ComposerLayout = { key: string; label: string; spec: OverlaySpec };

export type ComposerBackground = { uri: string; isVideo: boolean; width?: number; height?: number };

type Target = 'instagram' | 'snapchat' | 'save' | 'system';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Header line, e.g. "Share your lock-in". */
  title: string;
  /** The layout row. The first one the person may use is the default. */
  layouts: ComposerLayout[];
  /** The place NAME the Location toggle may add. Null = nothing to add (the toggle is disabled). */
  place?: string | null;
  /** A fixed background (the timelapse clip): skips the picker step. */
  background?: ComposerBackground | null;
  /** Share-sheet title. */
  dialogTitle?: string;
  /** Analytics extras. */
  analytics?: Record<string, string | number | boolean | null>;
};

export function ShareComposer(props: Props) {
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={props.onClose}>
      {/* Mounted only while open, so every share starts fresh: Location off, sticker centred. */}
      {props.visible ? (
        <GestureHandlerRootView style={styles.fill}>
          <ComposerBody {...props} />
        </GestureHandlerRootView>
      ) : null}
    </Modal>
  );
}

type Step = { kind: 'pick' } | { kind: 'compose'; bg: ComposerBackground | null };

function ComposerBody({ onClose, title, layouts, place, background, dialogTitle, analytics }: Props) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const ramp = useFlameRamp();
  const { isPlus } = usePhiloiPlus();
  const [inkPrefs, rememberInk] = useOverlayInkPrefs();

  const usable = layouts.filter((l) => isPlus || !PLUS_TEMPLATES.includes(l.spec.template));
  const [step, setStep] = useState<Step>(background ? { kind: 'compose', bg: background } : { kind: 'pick' });
  const [layoutKey, setLayoutKey] = useState<string | null>(null);
  const [manualInk, setManualInk] = useState<Ink | null>(null);
  const [autoInk, setAutoInk] = useState<Ink | null>(null);
  // §4b: per share, off by default, and never written anywhere.
  const [placeOn, setPlaceOn] = useState(false);
  const [busy, setBusy] = useState<Target | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const exportRef = useRef<View>(null);
  const stageRef = useRef<View>(null);
  /** Where the sticker was last left (stage offset from its anchor + pinch), for auto ink. */
  const [placed, setPlaced] = useState({ x: 0, y: 0, s: 1 });

  const layout = usable.find((l) => l.key === layoutKey) ?? usable[0] ?? null;
  const template = layout?.spec.template ?? 'lockin';
  const remembered = inkPrefs[template] ?? null;
  // The person's tap wins; then the photo's brightness (keeping a remembered Flame on a dark shot);
  // then what they chose last time for this template.
  const ink: Ink = manualInk ?? (autoInk === 'light' && remembered === 'flame' ? 'flame' : autoInk) ?? remembered ?? 'light';
  const placeAllowed = PLACE_TEMPLATES.includes(template);
  const shownPlace = placeAllowed && placeOn && place ? place : null;
  const size = layout ? overlaySize(layout.spec, shownPlace) : { width: 360, height: 196 };

  // The stage: a 9:16 frame as large as the screen allows above the tray.
  const trayH = 250;
  const stageW = Math.min(screenW - 32, ((screenH - insets.top - insets.bottom - trayH - 64) * 9) / 16);
  const stageH = (stageW * 16) / 9;
  const base = (stageW * 0.82) / 360;
  const anchorY = stageH * 0.4;

  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const sc = useSharedValue(1);
  const start = useSharedValue({ x: 0, y: 0, s: 1 });

  const bg = step.kind === 'compose' ? step.bg : null;

  /** Auto ink: sample the photo under where the sticker sits now. */
  function sampleUnderSticker(target: ComposerBackground | null, at: { x: number; y: number; s: number }) {
    if (!target || target.isVideo || !target.width || !target.height || manualInk) return;
    const k = Math.max(stageW / target.width, stageH / target.height);
    const offX = (stageW - target.width * k) / 2;
    const offY = (stageH - target.height * k) / 2;
    const halfW = (size.width * base * at.s) / 2;
    const halfH = (size.height * base * at.s) / 2;
    const cx = stageW / 2 + at.x;
    const cy = anchorY + at.y;
    const rect = {
      x: (cx - halfW - offX) / k,
      y: (cy - halfH - offY) / k,
      width: (halfW * 2) / k,
      height: (halfH * 2) / k,
    };
    void sampleBrightness(target.uri, { width: target.width, height: target.height }, rect).then((b) => {
      if (b != null) setAutoInk(b >= DARK_INK_THRESHOLD ? 'dark' : 'light');
    });
  }

  function onPlaced(x: number, y: number, s: number) {
    setPlaced({ x, y, s });
    sampleUnderSticker(bg, { x, y, s });
  }

  const pan = Gesture.Pan()
    .onStart(() => {
      start.value = { x: tx.value, y: ty.value, s: sc.value };
    })
    .onUpdate((e) => {
      tx.value = start.value.x + e.translationX;
      ty.value = start.value.y + e.translationY;
    })
    .onEnd(() => {
      runOnJS(onPlaced)(tx.value, ty.value, sc.value);
    });
  const pinch = Gesture.Pinch()
    .onStart(() => {
      start.value = { x: tx.value, y: ty.value, s: sc.value };
    })
    .onUpdate((e) => {
      sc.value = Math.min(3, Math.max(0.35, start.value.s * e.scale));
    })
    .onEnd(() => {
      runOnJS(onPlaced)(tx.value, ty.value, sc.value);
    });
  const gesture = Gesture.Simultaneous(pan, pinch);
  const stickerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: base * sc.value }],
  }));

  async function pick() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Photo access needed', 'Philoi needs photo access to put your sticker on a photo or video.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 1 });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    const next: ComposerBackground = { uri: asset.uri, isVideo: asset.type === 'video', width: asset.width, height: asset.height };
    // The sticker keeps its place across a background change; auto ink re-samples under it.
    setAutoInk(null);
    setStep({ kind: 'compose', bg: next });
    sampleUnderSticker(next, placed);
  }

  function chooseInk(next: Ink) {
    setManualInk(next);
    rememberInk(template, next);
  }

  /** The photo + sticker as one 1080×1920 image (Part A). */
  async function flatten(): Promise<string | null> {
    if (!stageRef.current) return null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, as in share.ts
      const { captureRef } = require('react-native-view-shot') as typeof import('react-native-view-shot');
      return await captureRef(stageRef, { format: 'png', quality: 1, result: 'tmpfile', ...STORY_EXPORT });
    } catch (e) {
      console.warn('[share-overlay] could not flatten:', e);
      return null;
    }
  }

  async function send(target: Target) {
    if (busy || !layout) return;
    setBusy(target);
    let route = 'sticker';
    try {
      const sticker = await captureSticker(exportRef, size);
      if (!sticker) return;
      const sheetTitle = dialogTitle ?? title;
      if (bg?.isVideo) {
        // Part A never burns the sticker into a video: the sticker goes on its own.
        if (target === 'instagram') {
          let ok = false;
          if (canShareComposedToInstagram()) {
            ok = await shareComposedToInstagram({ stickerUri: sticker, backgroundUri: bg.uri, backgroundIsVideo: true });
            if (ok) route = 'composed-video';
          }
          if (!ok) ok = await shareStickerToInstagram(sticker);
          if (!ok) await shareStickerSystem(sticker, sheetTitle);
        } else if (target === 'save') {
          if (await saveStickerToLibrary(sticker)) setFlash('Sticker saved');
        } else {
          await shareStickerSystem(sticker, sheetTitle);
        }
      } else if (bg) {
        if (target === 'instagram' && canShareComposedToInstagram()) {
          const ok = await shareComposedToInstagram({ stickerUri: sticker, backgroundUri: bg.uri, backgroundIsVideo: false });
          if (ok) {
            route = 'composed-photo';
            return;
          }
        }
        const flat = await flatten();
        if (!flat) return;
        route = 'flattened';
        if (target === 'instagram') {
          if (!(await shareStoryToInstagram(flat))) await shareStickerSystem(flat, sheetTitle);
        } else if (target === 'snapchat') {
          await shareStoryToSnapchat(flat);
        } else if (target === 'save') {
          if (await saveStickerToLibrary(flat)) setFlash('Saved to your camera roll');
        } else {
          await shareStickerSystem(flat, sheetTitle);
        }
      } else {
        if (target === 'instagram') {
          if (!(await shareStickerToInstagram(sticker))) await shareStickerSystem(sticker, sheetTitle);
        } else if (target === 'snapchat') {
          await shareStoryToSnapchat(sticker);
        } else if (target === 'save') {
          if (await saveStickerToLibrary(sticker)) setFlash('Sticker saved');
        } else {
          await shareStickerSystem(sticker, sheetTitle);
        }
      }
    } catch (e) {
      console.warn('[share-overlay] share failed:', e);
    } finally {
      void track('story_sticker_shared', {
        ...analytics,
        target,
        template: layout.spec.template,
        ink,
        background: bg ? (bg.isVideo ? 'video' : 'photo') : 'none',
        route,
        location: shownPlace != null,
      });
      setBusy(null);
    }
  }

  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.round}>
        <Icon name="close" size={18} color="#FFFFFF" />
      </Pressable>
      <Text style={styles.title} numberOfLines={1}>
        {step.kind === 'pick' ? 'Pick a background' : title}
      </Text>
      {step.kind === 'compose' && !background ? (
        <Pressable onPress={() => setStep({ kind: 'pick' })} hitSlop={10} accessibilityRole="button" style={styles.change}>
          <Text style={styles.changeText}>Background</Text>
        </Pressable>
      ) : (
        <View style={styles.round} />
      )}
    </View>
  );

  if (!layout) {
    return (
      <View style={[styles.root, styles.centred]}>
        {header}
        <Text style={styles.note}>This share is part of Philoi+.</Text>
      </View>
    );
  }

  if (step.kind === 'pick') {
    return (
      <View style={styles.root}>
        {header}
        <View style={styles.pickBody}>
          <PickButton icon="photo" label="Photo or video" detail="From your camera roll" primary onPress={() => void pick()} />
          <PickButton
            icon="share"
            label="Sticker only"
            detail="Add your own background in Instagram"
            onPress={() => setStep({ kind: 'compose', bg: null })}
          />
        </View>
      </View>
    );
  }

  const partB = canShareComposedToInstagram();
  const videoHint = bg?.isVideo && !partB ? 'Add it over your video in Instagram' : null;

  return (
    <View style={styles.root}>
      {header}
      <View style={styles.stageWrap}>
        <GestureDetector gesture={gesture}>
          <View ref={stageRef} collapsable={false} style={[styles.stage, { width: stageW, height: stageH }]}>
            {bg ? (
              bg.isVideo ? (
                <VideoBackground uri={bg.uri} />
              ) : (
                <Image source={{ uri: bg.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
              )
            ) : (
              <Checker w={stageW} h={stageH} />
            )}
            <Animated.View
              pointerEvents="none"
              style={[
                { position: 'absolute', left: stageW / 2 - size.width / 2, top: anchorY - size.height / 2, width: size.width, height: size.height },
                stickerStyle,
              ]}>
              <Overlay {...layout.spec} ink={ink} ramp={ramp} place={shownPlace} />
            </Animated.View>
          </View>
        </GestureDetector>
      </View>

      <View style={[styles.tray, { paddingBottom: insets.bottom + 14 }]}>
        {videoHint ? <Text style={styles.hint}>{videoHint}</Text> : null}
        {flash ? <Text style={styles.hint}>{flash}</Text> : null}

        {placeAllowed ? (
          <View style={styles.row}>
            <Icon name="pin" size={14} color={Colors.ink} />
            <Text style={styles.rowTitle}>Location</Text>
            <Switch
              value={placeOn && Boolean(place)}
              onValueChange={setPlaceOn}
              disabled={!place}
              trackColor={{ true: Colors.navEmber, false: 'rgba(255,255,255,0.22)' }}
              accessibilityLabel="Add your place to the sticker"
            />
            <Text style={styles.small} numberOfLines={1}>
              {!place ? 'No place to add' : placeOn ? place : `Off · ${place} hidden`}
            </Text>
          </View>
        ) : null}

        <View style={styles.row}>
          {INKS.map((o) => (
            <Chip key={o.key} label={o.label} on={o.key === ink} onPress={() => chooseInk(o.key)} />
          ))}
        </View>

        {usable.length > 1 ? (
          <View style={styles.row}>
            {usable.map((l) => (
              <Chip key={l.key} label={l.label} on={l.key === layout.key} onPress={() => setLayoutKey(l.key)} />
            ))}
          </View>
        ) : null}

        <View style={styles.dests}>
          <Dest label="Instagram" primary busy={busy === 'instagram'} disabled={!!busy} onPress={() => void send('instagram')} />
          {bg?.isVideo ? null : <Dest label="Snapchat" busy={busy === 'snapchat'} disabled={!!busy} onPress={() => void send('snapchat')} />}
          <Dest label={bg?.isVideo ? 'Save sticker' : 'Save'} busy={busy === 'save'} disabled={!!busy} onPress={() => void send('save')} />
          <Dest label="More" busy={busy === 'system'} disabled={!!busy} onPress={() => void send('system')} />
        </View>
      </View>

      {/* The export instance: fixed layout size, never visible, photographed at 1080 wide. */}
      <View style={styles.offscreen} pointerEvents="none">
        <Overlay ref={exportRef} {...layout.spec} ink={ink} ramp={ramp} place={shownPlace} />
      </View>
    </View>
  );
}

function VideoBackground({ uri }: { uri: string }) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, like every expo-video consumer
  const { VideoView, useVideoPlayer } = require('expo-video') as typeof import('expo-video');
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

function Checker({ w, h }: { w: number; h: number }) {
  return (
    <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
      <Defs>
        <Pattern id="overlayChecker" width={24} height={24} patternUnits="userSpaceOnUse">
          <Rect width={24} height={24} fill="#1A1626" />
          <Rect width={12} height={12} fill="#2A2438" />
          <Rect x={12} y={12} width={12} height={12} fill="#2A2438" />
        </Pattern>
      </Defs>
      <Rect width={w} height={h} fill="url(#overlayChecker)" />
    </Svg>
  );
}

function PickButton(p: { icon: IconName; label: string; detail: string; primary?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={p.onPress} style={[styles.pick, p.primary && styles.pickPrimary]} accessibilityRole="button" accessibilityLabel={p.label}>
      <Icon name={p.icon} size={22} color={p.primary ? '#2A1206' : Colors.ink} />
      <View style={styles.fill}>
        <Text style={[styles.pickLabel, p.primary && styles.pickLabelPrimary]}>{p.label}</Text>
        <Text style={[styles.pickDetail, p.primary && styles.pickDetailPrimary]}>{p.detail}</Text>
      </View>
    </Pressable>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Dest(p: { label: string; primary?: boolean; busy: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={p.onPress}
      disabled={p.disabled}
      style={[styles.dest, p.primary ? styles.destPrimary : styles.destGhost, p.disabled && !p.busy && styles.dim]}
      accessibilityRole="button"
      accessibilityLabel={p.label}>
      {p.busy ? (
        <ActivityIndicator size="small" color={p.primary ? '#2A1206' : Colors.ink} />
      ) : (
        <Text style={p.primary ? styles.destPrimaryText : styles.destText} numberOfLines={1}>
          {p.label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  root: { flex: 1, backgroundColor: '#0B0812' },
  centred: { alignItems: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 10, alignSelf: 'stretch' },
  round: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  title: { flex: 1, textAlign: 'center', fontFamily: Fonts.black, fontSize: 16, color: Colors.ink, marginHorizontal: 8 },
  change: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)' },
  changeText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: Colors.ink },
  note: { marginTop: 40, fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.muted },
  pickBody: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 12 },
  pick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 18,
    paddingVertical: 18,
    paddingHorizontal: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  pickPrimary: { backgroundColor: Colors.navEmber, borderColor: Colors.navEmber },
  pickLabel: { fontFamily: Fonts.black, fontSize: 16, color: Colors.ink },
  pickLabelPrimary: { color: '#2A1206' },
  pickDetail: { marginTop: 2, fontFamily: Fonts.body, fontSize: 12.5, color: Colors.muted },
  pickDetailPrimary: { color: 'rgba(42,18,6,0.75)' },
  stageWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stage: { borderRadius: 18, overflow: 'hidden', backgroundColor: '#000' },
  tray: { paddingHorizontal: 14, paddingTop: 10, gap: 10, backgroundColor: 'rgba(5,3,12,0.92)' },
  hint: { textAlign: 'center', fontFamily: Fonts.bodyBold, fontSize: 12, color: '#FFB05A' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  rowTitle: { fontFamily: Fonts.black, fontSize: 12, color: Colors.ink, marginRight: 2 },
  small: { flexShrink: 1, fontFamily: Fonts.body, fontSize: 11.5, color: Colors.muted },
  chip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)' },
  chipOn: { backgroundColor: Colors.ink },
  chipText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: '#C9BFE6' },
  chipTextOn: { color: '#160F2A' },
  dests: { flexDirection: 'row', gap: 7, marginTop: 2 },
  dest: { flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  destPrimary: { backgroundColor: Colors.navEmber, flex: 1.3 },
  destGhost: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.04)' },
  destPrimaryText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#2A1206' },
  destText: { fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.ink },
  dim: { opacity: 0.55 },
  offscreen: { position: 'absolute', left: -10000, top: 0 },
});
