import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  SAVE_FRAME,
  STICKER_INKS,
  StickerCard,
  TimelapseSaveOverlay,
  TimelapseStorySticker,
  timelapseStickerSize,
  type StickerInk,
  type TimelapseStickerData,
} from '@/components/timelapse/timelapse-sticker';
import { Icon } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { fetchMyPresence, fetchPlaceLiveCounts } from '@/lib/api/presence';
import { Sentry } from '@/lib/sentry';
import { captureSticker } from '@/lib/story-sticker/share';
import { encodeClip } from '@/lib/timelapse/encode';
import { CLIP_LENGTHS, formatClipDuration, type ClipLength } from '@/lib/timelapse/frames';
import { postClip, saveClipToLibrary, shareClipToStory } from '@/lib/timelapse/share';
import { clipFile, deleteKeptClip, deleteSessionFrames, scratchClipFile, writeClipMeta } from '@/lib/timelapse/storage';

// TL-1 T5 · the Done screen becomes the clip. The session, condensed to 10 / 15 / 30 seconds,
// looping, muted, with the overlay sticker on top. Length re-encodes from the stills, which is why
// they stay on disk until this screen is left — then they're deleted and the chosen clip (clean,
// no sticker) is kept on the phone until the person deletes it (Settings → Timelapse → Manage).
//
// Nothing leaves the phone from here unless someone taps Share, Save or Post.

type Props = {
  sessionId: string;
  seqs: number[];
  sessionSeconds: number;
  label: string;
  checkInId: string | null;
  userId: string;
  handle: string | null;
  onDone: () => void;
};

type Status = { text: string; error?: boolean; retry?: () => void };

/**
 * A failed step, said briefly. The raw error (on Android, a whole native stack trace) goes to the
 * console and Sentry, never onto the screen: it used to fill the panel until it covered the back
 * button and trapped the person here (device audit C).
 */
function failed(action: 'encode' | 'save' | 'story' | 'post', e: unknown, text: string, retry: () => void): Status {
  console.warn(`[timelapse] ${action} failed:`, e);
  Sentry.captureException(e, { tags: { area: 'timelapse-clip', action } });
  return { text, error: true, retry };
}

async function captureOverlay(ref: React.RefObject<View | null>, size: { width: number; height: number }): Promise<string | null> {
  if (!ref.current) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const { captureRef } = require('react-native-view-shot') as typeof import('react-native-view-shot');
    return await captureRef(ref, { format: 'png', quality: 1, result: 'tmpfile', width: size.width, height: size.height });
  } catch {
    return null;
  }
}

export function TimelapseClipScreen(props: Props) {
  const insets = useSafeAreaInsets();
  const { sessionId, seqs, sessionSeconds, label, checkInId, onDone } = props;
  const [length, setLength] = useState<ClipLength>(10);
  const [ink, setInk] = useState<StickerInk | 'none'>('light');
  const [showPlace, setShowPlace] = useState(false);
  const [place, setPlace] = useState<string | null>(null);
  const [clip, setClip] = useState<{ uri: string; length: ClipLength } | null>(null);
  const [encoding, setEncoding] = useState(true);
  const [busy, setBusy] = useState<null | 'story' | 'post' | 'save'>(null);
  const [status, setStatus] = useState<Status | null>(null);
  // Bumped by Retry after a failed encode, to run it again.
  const [encodeTry, setEncodeTry] = useState(0);
  const [posted, setPosted] = useState(false);
  const saveRef = useRef<View>(null);
  const stickerRef = useRef<View>(null);
  const encodeSeq = useRef(0);

  const duration = formatClipDuration(sessionSeconds);
  // T5's progress line sits just under the top bar's pills.
  const barTop = insets.top + 46;
  const sticker: TimelapseStickerData = { duration, label, place: showPlace ? place : null, handle: props.handle };

  // The place the person is checked in at, for the (off by default) Location toggle.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const me = await fetchMyPresence(props.userId);
        if (!me?.place_id) return;
        const places = await fetchPlaceLiveCounts();
        const name = places.find((p) => p.place_id === me.place_id)?.name ?? null;
        if (alive) setPlace(name);
      } catch {
        // No place → the toggle stays disabled.
      }
    })();
    return () => {
      alive = false;
    };
  }, [props.userId]);

  // Encode the clean clip for the chosen length into the kept clip file.
  useEffect(() => {
    const run = ++encodeSeq.current;
    let alive = true;
    (async () => {
      setEncoding(true);
      try {
        // One kept file per length, so the player never reads a file being rewritten under it.
        const id = `${sessionId}-${length}`;
        const out = clipFile(id);
        const res = await encodeClip({ sessionId, seqs, lengthS: length, outputUri: out.uri });
        if (!alive || run !== encodeSeq.current) return;
        writeClipMeta({
          id,
          label,
          sessionSeconds,
          lengthS: length,
          createdAt: new Date().toISOString(),
          checkInId,
        });
        setClip({ uri: res.uri, length });
        setStatus(null);
      } catch (e) {
        if (alive) setStatus(failed('encode', e, 'Couldn’t make the clip.', () => setEncodeTry((n) => n + 1)));
      } finally {
        if (alive && run === encodeSeq.current) setEncoding(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [sessionId, seqs, length, label, sessionSeconds, checkInId, encodeTry]);

  const bake = useCallback(async (): Promise<string> => {
    const overlay = ink === 'none' ? null : await captureOverlay(saveRef, { width: 1080, height: 1920 });
    if (!overlay) return clip!.uri;
    const out = scratchClipFile('save');
    const res = await encodeClip({ sessionId, seqs, lengthS: length, outputUri: out.uri, overlayUri: overlay });
    return res.uri;
  }, [ink, clip, sessionId, seqs, length]);

  async function onSave() {
    if (!clip || busy) return;
    setBusy('save');
    setStatus({ text: 'Saving…' });
    try {
      const ok = await saveClipToLibrary(await bake());
      setStatus(ok ? { text: 'Saved to your camera roll' } : null);
    } catch (e) {
      setStatus(failed('save', e, 'Couldn’t save the clip.', () => void onSave()));
    } finally {
      setBusy(null);
    }
  }

  async function onStory() {
    if (!clip || busy) return;
    setBusy('story');
    setStatus(null);
    try {
      // SHARE-1: the lockin overlay as a 1080-wide transparent PNG, at its own aspect.
      const stickerUri = ink === 'none' ? null : await captureSticker(stickerRef, timelapseStickerSize(sticker));
      const route = await shareClipToStory({ cleanUri: clip.uri, stickerUri, bakedUri: bake });
      // No Part B in this build: Instagram got the sticker alone; the clip comes from the camera roll.
      if (route === 'sticker') setStatus({ text: 'Add it over your video in Instagram — Save puts the clip in your camera roll.' });
    } catch (e) {
      setStatus(failed('story', e, 'Couldn’t share the clip.', () => void onStory()));
    } finally {
      setBusy(null);
    }
  }

  async function onPost() {
    if (!clip || busy || posted) return;
    setBusy('post');
    setStatus({ text: 'Posting…' });
    try {
      await postClip({
        uri: clip.uri,
        userId: props.userId,
        checkInId,
        body: `Locked in ${duration} · ${label}`,
        onProgress: (p) => setStatus({ text: `Posting… ${Math.round(p * 100)}%` }),
      });
      setPosted(true);
      setStatus({ text: 'Posted to your friends' });
    } catch (e) {
      setStatus(failed('post', e, 'Couldn’t post the clip. Check your connection.', () => void onPost()));
    } finally {
      setBusy(null);
    }
  }

  function leave() {
    if (encoding || busy) return;
    // The chosen clip is kept; the stills aren't needed any more (TL-1 §4).
    if (clip) {
      deleteSessionFrames(sessionId);
      for (const l of CLIP_LENGTHS) if (l !== clip.length) deleteKeptClip(`${sessionId}-${l}`);
    }
    onDone();
  }

  return (
    <View style={styles.root}>
      {clip ? (
        <ClipPlayer key={clip.uri} uri={clip.uri} barTop={barTop} />
      ) : (
        <>
          <View style={[StyleSheet.absoluteFill, styles.blank]} />
          <ProgressLine top={barTop} progress={0} />
        </>
      )}
      {ink !== 'none' && (
        <View style={styles.previewSticker} pointerEvents="none">
          <View style={styles.previewScale}>
            <StickerCard data={sticker} ink={ink} />
          </View>
        </View>
      )}

      {encoding && (
        <View style={styles.encoding}>
          <ActivityIndicator color="#FFFFFF" />
          <Text style={styles.encodingText}>Making your clip…</Text>
        </View>
      )}

      <View style={[styles.panel, { paddingBottom: insets.bottom + 20 }]}>
        <ChipRow title="Length">
          {CLIP_LENGTHS.map((l) => (
            <Chip key={l} label={`${l}s`} on={length === l} onPress={() => !busy && setLength(l)} />
          ))}
        </ChipRow>
        <ChipRow title="Sticker">
          {STICKER_INKS.map((i) => (
            <Chip key={i.key} label={i.label} on={ink === i.key} onPress={() => setInk(i.key)} />
          ))}
        </ChipRow>
        <ChipRow title="Location">
          <Switch
            value={showPlace && Boolean(place)}
            onValueChange={setShowPlace}
            disabled={!place}
            trackColor={{ true: Colors.navEmber, false: 'rgba(255,255,255,0.22)' }}
            accessibilityLabel="Show your location on the sticker"
          />
          <Text style={styles.small}>{place ? (showPlace ? place : 'Off') : 'No place'}</Text>
        </ChipRow>
        {status ? (
          <View style={styles.statusRow}>
            <Text style={[styles.status, status.error && styles.statusError]} numberOfLines={2}>
              {status.text}
            </Text>
            {status.retry && !busy ? (
              <Pressable onPress={status.retry} hitSlop={8} accessibilityRole="button" accessibilityLabel="Try again">
                <Text style={styles.retry}>Retry</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View style={styles.actions}>
          <ActionButton label="Share to story" primary flex={1.3} busy={busy === 'story'} disabled={!clip || encoding} onPress={onStory} />
          <ActionButton label={posted ? 'Posted' : 'Post'} flex={1} busy={busy === 'post'} disabled={!clip || encoding || posted} onPress={onPost} />
          <ActionButton label="Save" flex={0.8} busy={busy === 'save'} disabled={!clip || encoding} onPress={onSave} />
        </View>
      </View>

      {/* The top bar is drawn AFTER the panel and above it, so nothing in the panel can ever cover
          the way back. */}
      <View style={[styles.top, { top: insets.top + 8 }]}>
        <Pressable onPress={leave} style={styles.pill} accessibilityRole="button" accessibilityLabel="Done with this clip" hitSlop={8}>
          <Icon name="back" size={18} color="#FFFFFF" />
        </Pressable>
        <View style={styles.pill}>
          <Icon name="play" size={11} color="#FFFFFF" />
          <Text style={styles.pillText}>0:{String(length).padStart(2, '0')}</Text>
        </View>
      </View>

      {/* Off-screen, laid out and ready to photograph to PNG. */}
      <View style={styles.offscreen} pointerEvents="none">
        {ink !== 'none' && <TimelapseSaveOverlay ref={saveRef} data={sticker} ink={ink} />}
        {ink !== 'none' && <TimelapseStorySticker ref={stickerRef} data={sticker} ink={ink} />}
      </View>
    </View>
  );
}

function ClipPlayer({ uri, barTop }: { uri: string; barTop: number }) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, like every expo-video consumer
  const { VideoView, useVideoPlayer } = require('expo-video') as typeof import('expo-video');
  const [progress, setProgress] = useState(0);
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.timeUpdateEventInterval = 0.1;
    p.play();
  });
  useEffect(() => {
    const sub = player.addListener('timeUpdate', ({ currentTime }) => {
      const d = player.duration;
      setProgress(d > 0 ? Math.min(1, Math.max(0, currentTime / d)) : 0);
    });
    return () => sub.remove();
  }, [player]);
  return (
    <>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
      <ProgressLine top={barTop} progress={progress} />
    </>
  );
}

/** T5's thin playback line under the top bar: where the loop is. */
function ProgressLine({ top, progress }: { top: number; progress: number }) {
  return (
    <View style={[styles.track, { top }]} pointerEvents="none">
      <View style={[styles.trackFill, { width: `${Math.round(progress * 1000) / 10}%` }]} />
    </View>
  );
}

function ChipRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.chipRow}>
      <Text style={styles.chipTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function ActionButton(p: { label: string; primary?: boolean; flex: number; busy: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={p.onPress}
      disabled={p.disabled || p.busy}
      style={[styles.action, { flex: p.flex }, p.primary ? styles.actionPrimary : styles.actionGhost, (p.disabled || p.busy) && styles.actionDim]}
      accessibilityRole="button"
      accessibilityLabel={p.label}>
      {p.busy ? (
        <ActivityIndicator size="small" color={p.primary ? '#2A1206' : Colors.ink} />
      ) : (
        <Text style={p.primary ? styles.actionPrimaryText : styles.actionGhostText}>{p.label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  blank: { backgroundColor: '#0E0A1C' },
  previewSticker: { position: 'absolute', top: '30%', left: 0, right: 0, alignItems: 'center' },
  previewScale: { transform: [{ scale: 0.85 }] },
  top: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', zIndex: 2, elevation: 2 },
  track: { position: 'absolute', left: 16, right: 16, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', overflow: 'hidden' },
  trackFill: { height: 3, borderRadius: 2, backgroundColor: '#FFFFFF' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pillText: { fontFamily: Fonts.bodyExtraBold, fontSize: 11, color: '#FFFFFF' },
  encoding: { position: 'absolute', top: '45%', left: 0, right: 0, alignItems: 'center', gap: 8 },
  encodingText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 14,
    paddingTop: 40,
    backgroundColor: 'rgba(5,3,12,0.88)',
  },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  chipTitle: { width: 66, fontFamily: Fonts.black, fontSize: 11, color: Colors.muted },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)' },
  chipOn: { backgroundColor: Colors.ink },
  chipText: { fontFamily: Fonts.bodyExtraBold, fontSize: 11, color: '#C9BFE6' },
  chipTextOn: { color: '#160F2A' },
  small: { fontFamily: Fonts.body, fontSize: 11, color: Colors.muted },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 10 },
  status: { flexShrink: 1, fontFamily: Fonts.bodyBold, fontSize: 12, color: Colors.muted, textAlign: 'center' },
  statusError: { color: '#FFB4A8' },
  retry: { fontFamily: Fonts.black, fontSize: 12, color: '#FFB05A' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  action: { borderRadius: 14, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  actionPrimary: { backgroundColor: Colors.navEmber },
  actionGhost: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.04)' },
  actionDim: { opacity: 0.55 },
  actionPrimaryText: { fontFamily: Fonts.bodyExtraBold, fontSize: 13, color: '#2A1206' },
  actionGhostText: { fontFamily: Fonts.bodyExtraBold, fontSize: 13, color: Colors.ink },
  offscreen: { position: 'absolute', left: -10000, top: 0, width: SAVE_FRAME.width },
});
