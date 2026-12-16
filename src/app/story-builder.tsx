import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CanvasLayer, TRASH, type LayerPlacement } from '@/components/souvenirs/canvas-layer';
import { DataStickerView } from '@/components/souvenirs/data-sticker';
import { StoryStarfield, StoryWatermark } from '@/components/souvenirs/story-frame';
import { StoryShareBar } from '@/components/souvenirs/story-share-bar';
import { Icon, type IconName } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { useAfterglowRouteGate } from '@/lib/afterglow-mode';
import { useAuth } from '@/lib/auth/auth-context';
import { lastClosedWeek, storyWatermark, thisWeekendWindow, useMyMoments } from '@/lib/souvenirs/data';
import { buildDataStickers, type DataSticker } from '@/lib/souvenirs/stickers';

// ── FREEFORM STORY BUILDER (SOUVENIRS §4) ──────────────────────────────────────────────────────────
//
// The differentiator: a stats card cannot carry a weekend, a canvas can. Start from the person's
// own photos, scattered like prints; drag / pinch / rotate anything; drop data stickers that could
// only come from Philoi ("Library · 2am", "4 lock-ins"); type over it; share.
//
// THE CONTROLS ARE INSTAGRAM'S on purpose (§4: "the muscle memory is the feature"): a translucent
// icon column down the RIGHT edge, close top-left, drag-to-trash at the bottom centre, double-tap
// text to edit it. They live in an overlay that is a SIBLING of the canvas, never inside it, so the
// exported PNG is the canvas alone: the photos, the stickers, and the fixed philoi.app/username
// footer, which is part of the canvas and cannot be dragged off or deleted (the funnel, §2).
//
// Seeds (?seed=):  afterglow → this weekend's Afterglow posts · souvenir&back=N → that closed week ·
//                  photo&photo=…&at=… → one moment.

type Layer =
  | { id: string; kind: 'photo'; uri: string; initial: LayerPlacement }
  | { id: string; kind: 'sticker'; sticker: DataSticker; initial: LayerPlacement }
  | { id: string; kind: 'text'; text: string; color: string; initial: LayerPlacement };

type Background = 'night' | 'dusk' | 'ember' | 'photo';
const BACKGROUNDS: Background[] = ['night', 'dusk', 'ember', 'photo'];
const GRADIENTS: Record<Exclude<Background, 'photo'>, [string, string, string]> = {
  night: ['#0a0620', '#2a1150', '#0b0720'],
  dusk: ['#2a1150', '#b23c8a', '#ff8fc4'],
  ember: ['#140a06', '#6E2A12', '#E0612C'],
};
const TEXT_COLORS = ['#F4F0FF', '#FFD27A', '#ff8fc4', '#b98bff', '#7ad0ff', '#160826'];
const MAX_SEED_PHOTOS = 5;

/** Where seeded prints land: a loose scatter, like photos dropped on a table. Fractions of the canvas. */
const SCATTER: { x: number; y: number; r: number }[] = [
  { x: 0.36, y: 0.27, r: -0.12 },
  { x: 0.66, y: 0.42, r: 0.1 },
  { x: 0.34, y: 0.58, r: 0.07 },
  { x: 0.68, y: 0.72, r: -0.09 },
  { x: 0.5, y: 0.45, r: 0.03 },
];

let layerSeq = 0;
const nextId = (p: string) => `${p}-${Date.now().toString(36)}-${(layerSeq++).toString(36)}`;

export default function StoryBuilderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const params = useLocalSearchParams<{ seed?: string; back?: string; photo?: string; at?: string }>();
  const { profile } = useAuth();
  const canvasRef = useRef<View>(null);

  // 9:16 canvas, as large as fits above the share bar.
  const canvasW = Math.min(screenW, ((screenH - insets.top - insets.bottom - 110) * 9) / 16);
  const canvasH = (canvasW * 16) / 9;
  const canvas = useMemo(() => ({ width: canvasW, height: canvasH }), [canvasW, canvasH]);

  const seed = params.seed === 'souvenir' || params.seed === 'photo' ? params.seed : 'afterglow';
  // V4 §G: the Afterglow-seeded builder only exists during nightlife hours.
  const allowed = useAfterglowRouteGate(seed === 'afterglow');
  const [win] = useState(() => (seed === 'souvenir' ? lastClosedWeek(Date.now(), Math.max(0, Number(params.back ?? 0) || 0)) : thisWeekendWindow()));
  const { moments } = useMyMoments(win);

  const seedPhotos = useMemo(() => {
    if (seed === 'photo') return params.photo ? [params.photo] : [];
    const pool = (moments ?? []).filter((m) => m.photoUrl && (seed === 'souvenir' || m.afterglow));
    return pool.map((m) => m.photoUrl as string).slice(0, MAX_SEED_PHOTOS);
  }, [seed, params.photo, moments]);

  const name = (profile?.display_name ?? profile?.handle ?? 'me').split(' ')[0];
  const stickers = useMemo(
    () => buildDataStickers({ moments: moments ?? [], name, university: profile?.university ?? null }),
    [moments, name, profile?.university]
  );

  // Layers are DERIVED from the seed until the person first touches the canvas; from then on they
  // are theirs (`edited`), so a late refetch can never re-scatter what they arranged. Same for the
  // background: one seed photo becomes the full-bleed background, several become prints.
  const ready = seed === 'photo' || moments !== null;
  const seedLayers = useMemo<Layer[]>(() => {
    if (!ready || seedPhotos.length === 1) return [];
    return seedPhotos.map((uri, i) => {
      const s = SCATTER[i % SCATTER.length];
      return { id: `seed-${i}`, kind: 'photo', uri, initial: { x: s.x * canvasW, y: s.y * canvasH, scale: 1, rotation: s.r } };
    });
  }, [ready, seedPhotos, canvasW, canvasH]);
  const [edited, setEdited] = useState<Layer[] | null>(null);
  const layers = edited ?? seedLayers;
  const setLayers = useCallback((fn: (prev: Layer[]) => Layer[]) => setEdited((prev) => fn(prev ?? seedLayers)), [seedLayers]);
  const [bgChoice, setBgChoice] = useState<Background | null>(null);
  const background: Background = bgChoice ?? (seedPhotos.length === 1 ? 'photo' : 'night');
  const [tray, setTray] = useState(false);
  const [editor, setEditor] = useState<{ id: string | null; text: string; color: string } | null>(null);

  const dragging = useSharedValue(0);
  const overTrash = useSharedValue(0);
  const trashStyle = useAnimatedStyle(() => ({
    opacity: withTiming(dragging.value, { duration: 120 }),
    transform: [{ scale: withTiming(overTrash.value === 1 ? 1.25 : 1, { duration: 120 }) }],
    backgroundColor: overTrash.value === 1 ? 'rgba(224,70,70,0.85)' : 'rgba(0,0,0,0.35)',
  }));

  const centre = useCallback((): LayerPlacement => ({ x: canvasW / 2, y: canvasH * 0.42, scale: 1, rotation: (Math.random() - 0.5) * 0.16 }), [canvasW, canvasH]);

  const onFront = useCallback(
    (id: string) =>
      setLayers((prev) => {
        const i = prev.findIndex((l) => l.id === id);
        if (i < 0 || i === prev.length - 1) return prev;
        return [...prev.slice(0, i), ...prev.slice(i + 1), prev[i]];
      }),
    [setLayers]
  );
  const onRemove = useCallback((id: string) => setLayers((prev) => prev.filter((l) => l.id !== id)), [setLayers]);
  const onDoubleTap = useCallback(
    (id: string) => {
      const l = layers.find((x) => x.id === id);
      if (l?.kind === 'text') setEditor({ id, text: l.text, color: l.color });
    },
    [layers]
  );

  async function addPhoto() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Photo access needed', 'Turn it on in Settings to add a photo.');
      return;
    }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setLayers((prev) => [...prev, { id: nextId('photo'), kind: 'photo', uri: a.uri, initial: centre() }]);
  }

  function addSticker(sticker: DataSticker) {
    setTray(false);
    setLayers((prev) => [...prev, { id: nextId('sticker'), kind: 'sticker', sticker, initial: centre() }]);
  }

  function commitText() {
    if (!editor) return;
    const text = editor.text.trim();
    setLayers((prev) => {
      if (editor.id) {
        return text ? prev.map((l) => (l.id === editor.id && l.kind === 'text' ? { ...l, text, color: editor.color } : l)) : prev.filter((l) => l.id !== editor.id);
      }
      return text ? [...prev, { id: nextId('text'), kind: 'text', text, color: editor.color, initial: centre() }] : prev;
    });
    setEditor(null);
  }

  const cycleBackground = () => {
    const options = BACKGROUNDS.filter((b) => b !== 'photo' || seedPhotos.length > 0);
    setBgChoice(options[(options.indexOf(background) + 1) % options.length]);
  };

  const close = () => {
    const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
    if (layers.length === 0) return leave();
    Alert.alert('Discard this story?', 'Your edits will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: leave },
    ]);
  };

  const controls: { key: string; icon: IconName | 'Aa'; label: string; onPress: () => void }[] = [
    { key: 'text', icon: 'Aa', label: 'Add text', onPress: () => setEditor({ id: null, text: '', color: TEXT_COLORS[0] }) },
    { key: 'sticker', icon: 'sparkle', label: 'Add sticker', onPress: () => setTray(true) },
    { key: 'photo', icon: 'photo', label: 'Add photo', onPress: addPhoto },
    { key: 'bg', icon: 'palette', label: 'Change background', onPress: cycleBackground },
  ];

  if (!allowed) return null;
  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + 10 }]}>
      <Stack.Screen options={{ headerShown: false, animation: 'slide_from_bottom', gestureEnabled: false }} />

      <View style={{ width: canvasW, height: canvasH, alignSelf: 'center', borderRadius: 14, overflow: 'hidden' }}>
        {/* ── THE CANVAS: everything inside this View is the exported story. ── */}
        <View ref={canvasRef} collapsable={false} style={[styles.canvas, { width: canvasW, height: canvasH }]}>
          {background === 'photo' && seedPhotos[0] ? (
            <Image source={{ uri: seedPhotos[0] }} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} />
          ) : (
            <LinearGradient colors={GRADIENTS[background === 'photo' ? 'night' : background]} style={StyleSheet.absoluteFill} />
          )}
          <StoryStarfield width={canvasW} height={canvasH} intensity={background === 'photo' ? 0.5 : 1} />

          {layers.map((l) => (
            <CanvasLayer
              key={l.id}
              id={l.id}
              initial={l.initial}
              canvas={canvas}
              dragging={dragging}
              overTrash={overTrash}
              onFront={onFront}
              onRemove={onRemove}
              onDoubleTap={l.kind === 'text' ? onDoubleTap : undefined}>
              {l.kind === 'photo' ? (
                <View style={[styles.print, { width: canvasW * 0.5, height: canvasW * 0.625 }]}>
                  <Image source={{ uri: l.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} />
                </View>
              ) : l.kind === 'sticker' ? (
                <DataStickerView sticker={l.sticker} />
              ) : (
                <Text style={[styles.layerText, { color: l.color, maxWidth: canvasW * 0.86 }]}>{l.text}</Text>
              )}
            </CanvasLayer>
          ))}

          <StoryWatermark url={storyWatermark(profile?.handle)} style={styles.watermark} />
        </View>

        {/* ── THE CONTROLS: a sibling overlay, so they never reach the PNG. ── */}
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Pressable onPress={close} hitSlop={10} style={[styles.ctl, styles.closeBtn]} accessibilityRole="button" accessibilityLabel="Close">
            <Icon name="close" size={20} color="#fff" />
          </Pressable>
          <View style={styles.rail} pointerEvents="box-none">
            {controls.map((c) => (
              <Pressable key={c.key} onPress={c.onPress} hitSlop={6} style={styles.ctl} accessibilityRole="button" accessibilityLabel={c.label}>
                {c.icon === 'Aa' ? <Text style={styles.aa}>Aa</Text> : <Icon name={c.icon} size={20} color="#fff" />}
              </Pressable>
            ))}
          </View>
          <Animated.View pointerEvents="none" style={[styles.trash, { left: canvasW / 2 - 26, bottom: TRASH.fromBottom - 26 }, trashStyle]}>
            <Icon name="trash" size={22} color="#fff" />
          </Animated.View>
        </View>
      </View>

      <View style={styles.shareRow}>
        <StoryShareBar exportRef={canvasRef} surface="builder" dialogTitle="Share your story" />
      </View>

      {/* Sticker tray — the data stickers, IG-style bottom sheet. */}
      <Modal visible={tray} transparent animationType="slide" onRequestClose={() => setTray(false)}>
        <Pressable style={styles.trayScrim} onPress={() => setTray(false)} accessibilityLabel="Close stickers" />
        <View style={[styles.tray, { paddingBottom: insets.bottom + 16 }]}>
          <View style={styles.trayHandle} />
          <Text style={styles.trayTitle}>Stickers</Text>
          <ScrollView contentContainerStyle={styles.trayGrid}>
            {stickers.map((s) => (
              <Pressable key={s.key} onPress={() => addSticker(s)} style={styles.trayItem} accessibilityRole="button" accessibilityLabel={`Add sticker ${s.text}`}>
                <DataStickerView sticker={s} />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* Text editor — full-screen dim, type over the story, colours along the bottom. */}
      <Modal visible={editor !== null} transparent animationType="fade" onRequestClose={commitText}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.editor, { paddingTop: insets.top + 8 }]}>
          <View style={styles.editorTop}>
            <Pressable onPress={commitText} hitSlop={10} accessibilityRole="button">
              <Text style={styles.done}>Done</Text>
            </Pressable>
          </View>
          <View style={styles.editorBody}>
            <TextInput
              value={editor?.text ?? ''}
              onChangeText={(text) => setEditor((e) => (e ? { ...e, text } : e))}
              autoFocus
              multiline
              placeholder="Say something"
              placeholderTextColor="rgba(255,255,255,0.45)"
              style={[styles.editorInput, { color: editor?.color ?? '#fff' }]}
              maxLength={120}
            />
          </View>
          <View style={styles.swatches}>
            {TEXT_COLORS.map((c) => (
              <Pressable
                key={c}
                onPress={() => setEditor((e) => (e ? { ...e, color: c } : e))}
                style={[styles.swatch, { backgroundColor: c }, editor?.color === c && styles.swatchOn]}
                accessibilityLabel={`Text colour ${c}`}
              />
            ))}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const SHADOW = { textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 } as const;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', justifyContent: 'space-between' },
  // Square corners: the PNG is exactly this View. The rounding is the wrapper's, on screen only.
  canvas: { overflow: 'hidden', backgroundColor: '#0a0620' },
  print: {
    borderRadius: 4,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: '#F4F0FF',
    backgroundColor: '#1b0e32',
  },
  layerText: { fontFamily: Fonts.black, fontSize: 30, textAlign: 'center', ...SHADOW },
  watermark: { position: 'absolute', bottom: 18, left: 0, right: 0 },
  // The IG rail: translucent, right-aligned, stacked from the top.
  closeBtn: { position: 'absolute', top: 12, left: 12 },
  rail: { position: 'absolute', top: 12, right: 12, gap: 14, alignItems: 'center' },
  ctl: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.28)' },
  aa: { fontFamily: Fonts.black, fontSize: 17, color: '#fff' },
  trash: { position: 'absolute', width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.7)' },
  shareRow: { paddingHorizontal: 12, paddingTop: 10 },
  trayScrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  tray: { backgroundColor: 'rgba(20,14,36,0.97)', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 10, paddingHorizontal: 16, maxHeight: '60%' },
  trayHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)', marginBottom: 10 },
  trayTitle: { fontFamily: Fonts.bodyBold, fontSize: 14, color: '#F4F0FF', marginBottom: 12, textAlign: 'center' },
  trayGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', paddingBottom: 8 },
  trayItem: { padding: 4 },
  editor: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  editorTop: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 18 },
  done: { fontFamily: Fonts.bodyBold, fontSize: 16, color: '#fff', ...SHADOW },
  editorBody: { flex: 1, justifyContent: 'center', paddingHorizontal: 24 },
  editorInput: { fontFamily: Fonts.black, fontSize: 30, textAlign: 'center', ...SHADOW },
  swatches: { flexDirection: 'row', justifyContent: 'center', gap: 14, paddingBottom: 20 },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'rgba(255,255,255,0.35)' },
  swatchOn: { borderColor: '#fff', transform: [{ scale: 1.15 }] },
});
