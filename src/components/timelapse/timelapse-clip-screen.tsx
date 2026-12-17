import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { STICKER_INKS, TimelapseStorySticker, type StickerInk, type TimelapseStickerData } from '@/components/timelapse/timelapse-sticker';
import { XpCard } from '@/components/timelapse/timelapse-xp-card';
import { Icon } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { fetchMyPresence, fetchPlaceLiveCounts } from '@/lib/api/presence';
import { useFlameRamp } from '@/lib/economy/flame-ramp';
import { Sentry } from '@/lib/sentry';
import { captureSticker } from '@/lib/story-sticker/share';
import { encodeClip } from '@/lib/timelapse/encode';
import { availableLengths, clipFramePlan, defaultLength, formatClipDuration, lengthHelperCopy, overlayAt } from '@/lib/timelapse/frames';
import { postClip, saveClipToLibrary, shareClipToStory } from '@/lib/timelapse/share';
import { clipFile, deleteKeptClip, deleteSessionFrames, writeClipMeta } from '@/lib/timelapse/storage';

// TL-1 T5 + 22_FIX · the Done screen becomes the clip (TIMELAPSE_XP_MOCK.html, phones 1–2).
//
// PREVIEW. The clean clip for the chosen length plays full-bleed, looping, muted, with the lock-in
// card drawn over it in RN at 52% down — time and XP counting up with the clip, the pill's pop and
// the rays on the end hold — all read from frames.ts overlayAt at the player's current frame, the
// same function that feeds the encoders, so the preview is the export.
//
// EXPORT. One encode per length × ink (× place on/off), with the card burned into every frame by
// the native encoder. It runs in the background as soon as an ink is picked; Story, Post and Save
// all use that one file (no second "baked" encode). Encodes run one at a time; a length or ink
// the person has moved off before its turn is skipped. A thin bar shows encode progress.
//
// Stills stay on disk until this screen is left; then they're deleted, and only clips the person
// shared (or, if none, the clean clip) are kept on the phone (Settings → Timelapse → Manage).
//
// Nothing leaves the phone from here unless someone taps Story, Post or Save.

type Props = {
  sessionId: string;
  seqs: number[];
  /** Capture time (ms) of each still in `seqs` (storage.ts readCaptureTimes). */
  times: number[];
  sessionSeconds: number;
  label: string;
  checkInId: string | null;
  userId: string;
  handle: string | null;
  /** The check-in's xp_earned, from the server. Null/0 hides the pill. Never computed here. */
  xpEarned?: number | null;
  onDone: () => void;
};

type Status = { text: string; error?: boolean; retry?: () => void };
type InkKey = StickerInk | 'none';

/** A queued encode the person moved off before it started. Not an error. */
class Skipped extends Error {}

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

export function TimelapseClipScreen(props: Props) {
  const insets = useSafeAreaInsets();
  const { sessionId, seqs, times, sessionSeconds, label, checkInId, userId, handle, onDone } = props;
  // useFlameRamp builds a new object every render; pin it by value so the encode effect (which
  // depends on it through `variant`) runs only when the colours really change.
  const liveRamp = useFlameRamp();
  const { outer, mid, core } = liveRamp;
  const ramp = useMemo(() => ({ outer, mid, core }), [outer, mid, core]);
  const chips = useMemo(() => availableLengths(seqs.length), [seqs.length]);
  const helper = useMemo(() => lengthHelperCopy(seqs.length), [seqs.length]);
  const [length, setLength] = useState<number>(() => defaultLength(seqs.length) ?? 10);
  const [ink, setInk] = useState<InkKey>('light');
  const [showPlace, setShowPlace] = useState(false);
  const [place, setPlace] = useState<string | null>(null);
  const [clean, setClean] = useState<{ uri: string; length: number } | null>(null);
  const [frame, setFrame] = useState(0);
  const [progress, setProgress] = useState<{ key: string; p: number } | null>(null);
  const [busy, setBusy] = useState<null | 'story' | 'post' | 'save'>(null);
  const [leaving, setLeaving] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  // Bumped by Retry after a failed encode, to run it again.
  const [encodeTry, setEncodeTry] = useState(0);
  const [posted, setPosted] = useState(false);
  // Noah, 2026-12-16: a story also goes to your Log, and posting is the default. Off = story only.
  const [alsoPost, setAlsoPost] = useState(true);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [stickerSize, setStickerSize] = useState({ width: 0, height: 0 });
  const stickerRef = useRef<View>(null);

  // Finished (or running) encodes by variant key, the one-at-a-time queue, the keys still wanted,
  // and the keys the person actually shared (kept on leave).
  const files = useRef(new Map<string, Promise<string>>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const wanted = useRef(new Set<string>());
  const shared = useRef(new Set<string>());

  const xp = props.xpEarned != null && props.xpEarned > 0 ? Math.round(props.xpEarned) : null;
  const duration = formatClipDuration(sessionSeconds);
  const placeOn = showPlace && Boolean(place);
  const shownPlace = placeOn ? place : null;

  const keyFor = useCallback(
    (len: number, k: InkKey, withPlace: boolean) => `${sessionId}-${len}-${k}${k !== 'none' && withPlace ? '-place' : ''}`,
    [sessionId]
  );

  // The place the person is checked in at, for the (off by default) place toggle.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const me = await fetchMyPresence(userId);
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
  }, [userId]);

  /** The file for one variant: the cached encode, or a new one queued behind the others. */
  const variant = useCallback(
    (len: number, k: InkKey, withPlace: boolean): Promise<string> => {
      const key = keyFor(len, k, withPlace);
      const hit = files.current.get(key);
      if (hit) return hit;
      const job = queue.current.then(async () => {
        if (!wanted.current.has(key)) throw new Skipped(key);
        setProgress({ key, p: 0 });
        const res = await encodeClip({
          sessionId,
          seqs,
          times,
          lengthS: len,
          outputUri: clipFile(key).uri,
          overlay:
            k === 'none'
              ? null
              : { ink: k, label, place: withPlace ? place : null, handle, sessionSeconds, xpEarned: xp, ramp },
          onProgress: (p) => setProgress({ key, p }),
        });
        return res.uri;
      });
      queue.current = job.catch(() => undefined);
      files.current.set(key, job);
      job
        .catch(() => {
          // A failed or skipped encode can be asked for again.
          files.current.delete(key);
        })
        .finally(() => setProgress((cur) => (cur?.key === key ? null : cur)));
      return job;
    },
    [keyFor, sessionId, seqs, times, label, place, handle, sessionSeconds, xp, ramp]
  );

  // The clean clip for the preview first, then the burned-in variant for the chosen ink.
  useEffect(() => {
    const cleanKey = keyFor(length, 'none', false);
    wanted.current = new Set([cleanKey, keyFor(length, ink, placeOn)]);
    let alive = true;
    variant(length, 'none', false)
      .then((uri) => {
        if (!alive) return;
        setClean({ uri, length });
        setStatus(null);
      })
      .catch((e) => {
        if (alive && !(e instanceof Skipped)) setStatus(failed('encode', e, 'Couldn’t make the clip.', () => setEncodeTry((n) => n + 1)));
      });
    // Errors here surface when Story / Post / Save asks for the file.
    if (ink !== 'none') variant(length, ink, placeOn).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [length, ink, placeOn, encodeTry, keyFor, variant]);

  // Leaving (or unmounting) cancels everything still queued.
  useEffect(() => {
    const w = wanted;
    return () => {
      w.current = new Set();
    };
  }, []);

  /** The file Story / Post / Save use: the current length × ink, waiting for it if it's running. */
  const exportFile = useCallback(async (): Promise<{ key: string; uri: string }> => {
    const key = keyFor(length, ink, placeOn);
    wanted.current.add(key);
    return { key, uri: await variant(length, ink, placeOn) };
  }, [keyFor, length, ink, placeOn, variant]);

  const sticker: TimelapseStickerData = { duration, label, place: shownPlace, handle, xp };

  async function onSave() {
    if (busy) return;
    setBusy('save');
    setStatus({ text: 'Saving…' });
    try {
      const file = await exportFile();
      const ok = await saveClipToLibrary(file.uri);
      if (ok) shared.current.add(file.key);
      setStatus(ok ? { text: 'Saved to your camera roll' } : null);
    } catch (e) {
      setStatus(failed('save', e, 'Couldn’t save the clip.', () => void onSave()));
    } finally {
      setBusy(null);
    }
  }

  async function onStory() {
    if (busy) return;
    setBusy('story');
    setStatus(null);
    try {
      const file = await exportFile();
      // Into the Log first: the upload would stall while Instagram has the foreground. A failed post
      // says so and the story still goes.
      let postErr: unknown = null;
      if (alsoPost && !posted) {
        try {
          await postToLog(file);
        } catch (e) {
          postErr = e ?? new Error('post failed');
        }
      }
      const route = await shareClipToStory({
        clipUri: file.uri,
        // SHARE-1: the card with its final values as a 1080-wide transparent PNG, at its own aspect.
        stickerUri: async () => (ink === 'none' ? null : captureSticker(stickerRef, stickerSize)),
      });
      shared.current.add(file.key);
      // No Part B in this build: Instagram got the card alone; the clip comes from the camera roll.
      if (route === 'sticker') setStatus({ text: 'Add it over your video in Instagram — Save puts the clip in your camera roll.' });
      else if (postErr) setStatus(failed('post', postErr, 'Couldn’t post it to your Log. Your story still went.', () => void onPost()));
    } catch (e) {
      setStatus(failed('story', e, 'Couldn’t share the clip.', () => void onStory()));
    } finally {
      setBusy(null);
    }
  }

  /** The Log post itself, shared by Post and by Story (which posts first while alsoPost is on). */
  async function postToLog(file: { uri: string; key: string }) {
    setStatus({ text: 'Posting…' });
    await postClip({
      uri: file.uri,
      userId,
      checkInId,
      body: `Locked in ${duration} · ${label}`,
      onProgress: (p) => setStatus({ text: `Posting… ${Math.round(p * 100)}%` }),
    });
    shared.current.add(file.key);
    setPosted(true);
    setStatus({ text: 'Posted to your friends' });
  }

  async function onPost() {
    if (busy || posted) return;
    setBusy('post');
    setStatus({ text: 'Posting…' });
    try {
      const file = await exportFile();
      await postToLog(file);
    } catch (e) {
      setStatus(failed('post', e, 'Couldn’t post the clip. Check your connection.', () => void onPost()));
    } finally {
      setBusy(null);
    }
  }

  async function leave() {
    if (busy || leaving) return;
    setLeaving(true);
    // Nothing new starts; the encode already running has to finish before its stills go.
    wanted.current = new Set();
    await queue.current;
    // Keep what was shared; if nothing was, keep the clean clip of the length on screen. Every
    // other variant this screen made is deleted (22_FIX §D). The stills aren't needed any more.
    const keep = new Set(shared.current);
    if (keep.size === 0 && clean) keep.add(keyFor(clean.length, 'none', false));
    for (const key of files.current.keys()) {
      if (keep.has(key)) {
        const len = Number(key.slice(sessionId.length + 1).split('-')[0]);
        writeClipMeta({ id: key, label, sessionSeconds, lengthS: len, createdAt: new Date().toISOString(), checkInId });
      } else deleteKeptClip(key);
    }
    if (keep.size > 0) deleteSessionFrames(sessionId);
    onDone();
  }

  // ── preview geometry: the clip is drawn "cover" over the screen; the card sits where the
  // encoder puts it, 52% down the video, at the video's scale.
  const onBox = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox((b) => (b.width === width && b.height === height ? b : { width, height }));
  };
  const dispW = Math.max(box.width, (box.height * 9) / 16);
  const dispH = (dispW * 16) / 9;
  const cardTop = (box.height - dispH) / 2 + dispH * 0.52;
  const s = dispW / 300;

  const plan = useMemo(() => (clean ? clipFramePlan(times, clean.length) : null), [times, clean]);
  const f = plan ? Math.min(Math.max(0, frame), plan.total - 1) : 0;
  const ov = plan ? overlayAt(f, plan, sessionSeconds, xp) : null;
  const playback = plan && plan.total > 1 ? f / (plan.total - 1) : 0;

  const onTime = useCallback(
    (seconds: number) => {
      if (!plan) return;
      setFrame(Math.floor(seconds * plan.fps));
    },
    [plan]
  );

  const working = progress != null;
  const exportReady = !working || progress.key !== keyFor(length, ink, placeOn);
  const barTop = insets.top + 50;

  return (
    <View style={styles.root} onLayout={onBox}>
      {clean ? <ClipPlayer key={clean.uri} uri={clean.uri} onTime={onTime} /> : <View style={[StyleSheet.absoluteFill, styles.blank]} />}

      {ink !== 'none' && ov && box.width > 0 ? (
        <View style={[styles.cardSlot, { top: cardTop }]} pointerEvents="none">
          <XpCard
            s={s}
            ink={ink}
            ramp={ramp}
            label={label}
            time={ov.time}
            xp={ov.xp}
            place={shownPlace}
            handle={handle}
            pop={ov.pop}
            rays={ov.rays}
          />
        </View>
      ) : null}

      {!clean && (
        <View style={styles.making}>
          <ActivityIndicator color="#FFFFFF" />
          <Text style={styles.makingText}>Making your clip…{working ? ` ${Math.round(progress.p * 100)}%` : ''}</Text>
        </View>
      )}

      {/* Top: close, the length chips, the playback line, the helper note. */}
      <View style={[styles.top, { top: insets.top + 8 }]}>
        <Pressable
          onPress={() => void leave()}
          style={styles.round}
          accessibilityRole="button"
          accessibilityLabel="Done with this clip"
          hitSlop={8}>
          {leaving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="close" size={16} color="#FFFFFF" />}
        </Pressable>
        <View style={styles.chips}>
          {chips.map((c) => (
            <Pressable
              key={`${c.length}-${c.auto ? 'a' : 'f'}`}
              disabled={!c.enabled || Boolean(busy)}
              onPress={() => setLength(c.length)}
              style={[styles.chip, length === c.length && styles.chipOn, c.auto && length !== c.length && styles.chipAuto, !c.enabled && styles.chipOff]}
              accessibilityRole="button"
              accessibilityState={{ selected: length === c.length, disabled: !c.enabled }}
              accessibilityLabel={c.enabled ? `${c.length} second clip` : `${c.length} second clip, needs a longer lock-in`}>
              <Text style={[styles.chipText, length === c.length && styles.chipTextOn, !c.enabled && styles.chipTextOff]}>{c.length}s</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={[styles.track, { top: barTop }]} pointerEvents="none">
        <View style={[styles.trackFill, { width: `${Math.round(playback * 1000) / 10}%` }]} />
      </View>
      {helper ? (
        <View style={[styles.note, { top: barTop + 12 }]} pointerEvents="none">
          <Text style={styles.noteText}>{helper}</Text>
        </View>
      ) : null}

      {/* Bottom: ink + place, encode progress / status, Story · Post · Save. */}
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.inkRow}>
          {STICKER_INKS.map((i) => (
            <Pressable
              key={i.key}
              onPress={() => setInk(i.key)}
              disabled={Boolean(busy)}
              style={[styles.inkChip, ink === i.key && styles.chipOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: ink === i.key }}>
              <Text style={[styles.chipText, ink === i.key && styles.chipTextOn]}>{i.label}</Text>
            </Pressable>
          ))}
          <Pressable
            onPress={() => setShowPlace((v) => !v)}
            disabled={!place || ink === 'none' || Boolean(busy)}
            style={[styles.inkChip, styles.placeChip, placeOn && styles.chipOn, (!place || ink === 'none') && styles.chipOff]}
            accessibilityRole="switch"
            accessibilityState={{ checked: placeOn, disabled: !place }}
            accessibilityLabel={place ? `Show ${place} on the card` : 'No place to show'}>
            <Icon name="pin" size={11} color={placeOn ? '#111111' : '#FFFFFF'} />
            <Text style={[styles.chipText, placeOn && styles.chipTextOn]}>Place</Text>
          </Pressable>
        </View>

        {working && clean ? (
          <View style={styles.encodeTrack} accessibilityLabel={`Making your clip, ${Math.round(progress.p * 100)} percent`}>
            <View style={[styles.encodeFill, { width: `${Math.round(progress.p * 1000) / 10}%` }]} />
          </View>
        ) : null}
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
        ) : busy && !exportReady ? (
          <View style={styles.statusRow}>
            <Text style={styles.status}>Finishing your clip…</Text>
          </View>
        ) : null}

        <View style={styles.alsoRow} collapsable={false}>
          <Text style={styles.alsoText}>{posted ? 'Posted to your Log' : 'Story also posts to your Log'}</Text>
          <Switch
            value={alsoPost || posted}
            onValueChange={setAlsoPost}
            disabled={posted || Boolean(busy)}
            trackColor={{ false: 'rgba(255,255,255,0.25)', true: Colors.navEmber }}
            thumbColor="#FFFFFF"
            accessibilityLabel="Story also posts to your Log"
          />
        </View>
        <View style={styles.actions}>
          <ActionButton icon="share" label="Story" primary busy={busy === 'story'} disabled={!clean || leaving} onPress={onStory} />
          <ActionButton
            icon="plus"
            label={posted ? 'Posted' : 'Post'}
            busy={busy === 'post'}
            disabled={!clean || posted || leaving}
            onPress={onPost}
          />
          <ActionButton icon="download" label="Save" busy={busy === 'save'} disabled={!clean || leaving} onPress={onSave} />
        </View>
      </View>

      {/* Off-screen, laid out and ready to photograph to PNG (the sticker-only Story fallback). */}
      <View style={styles.offscreen} pointerEvents="none">
        {ink !== 'none' && <TimelapseStorySticker ref={stickerRef} data={sticker} ink={ink} onSize={setStickerSize} />}
      </View>
    </View>
  );
}

function ClipPlayer({ uri, onTime }: { uri: string; onTime: (seconds: number) => void }) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, like every expo-video consumer
  const { VideoView, useVideoPlayer } = require('expo-video') as typeof import('expo-video');
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    // One update per output frame, so the card's numbers move with the picture.
    p.timeUpdateEventInterval = 1 / 30;
    p.play();
  });
  useEffect(() => {
    const sub = player.addListener('timeUpdate', ({ currentTime }) => onTime(currentTime));
    return () => sub.remove();
  }, [player, onTime]);
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

function ActionButton(p: {
  icon: 'share' | 'plus' | 'download';
  label: string;
  primary?: boolean;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const off = p.disabled || p.busy;
  return (
    <Pressable
      onPress={p.onPress}
      disabled={off}
      style={[styles.action, p.primary ? styles.actionPrimary : styles.actionGhost, p.disabled && styles.actionDim]}
      accessibilityRole="button"
      accessibilityLabel={p.label}>
      {p.busy ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : (
        <>
          <Icon name={p.icon} size={16} color="#FFFFFF" />
          <Text style={styles.actionText}>{p.label}</Text>
        </>
      )}
    </Pressable>
  );
}

const ACCENT = '#FF7A3D';

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  blank: { backgroundColor: '#0E0A1C' },
  cardSlot: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  making: { position: 'absolute', top: '40%', left: 0, right: 0, alignItems: 'center', gap: 8 },
  makingText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#FFFFFF' },
  top: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 6, zIndex: 2, elevation: 2 },
  round: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.42)', alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', gap: 5, marginLeft: 'auto' },
  chip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.42)' },
  chipOn: { backgroundColor: '#FFFFFF' },
  chipAuto: { backgroundColor: ACCENT },
  chipOff: { opacity: 0.35 },
  chipText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
  chipTextOn: { color: '#111111' },
  chipTextOff: { textDecorationLine: 'line-through' },
  track: { position: 'absolute', left: 14, right: 14, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)', overflow: 'hidden' },
  trackFill: { height: 3, borderRadius: 2, backgroundColor: '#FFFFFF' },
  note: { position: 'absolute', left: 14, right: 14, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.5)' },
  noteText: { fontFamily: Fonts.body, fontSize: 12, color: '#FFFFFF', textAlign: 'center' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 14 },
  inkRow: { flexDirection: 'row', justifyContent: 'center', gap: 6, flexWrap: 'wrap' },
  inkChip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.42)' },
  placeChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  encodeTrack: { height: 2, borderRadius: 1, marginTop: 12, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' },
  encodeFill: { height: 2, borderRadius: 1, backgroundColor: ACCENT },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 10,
    alignSelf: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  status: { flexShrink: 1, fontFamily: Fonts.bodyBold, fontSize: 12, color: '#FFFFFF', textAlign: 'center' },
  statusError: { color: '#FFB4A8' },
  retry: { fontFamily: Fonts.black, fontSize: 12, color: '#FFB05A' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  alsoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12 },
  alsoText: { flexShrink: 1, fontFamily: Fonts.bodyBold, fontSize: 12, color: '#FFFFFF' },
  action: { flex: 1, height: 50, borderRadius: 25, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  actionPrimary: { backgroundColor: Colors.navEmber },
  actionGhost: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', backgroundColor: 'rgba(255,255,255,0.14)' },
  actionDim: { opacity: 0.55 },
  actionText: { fontFamily: Fonts.bodyExtraBold, fontSize: 13.5, color: '#FFFFFF' },
  offscreen: { position: 'absolute', left: -10000, top: 0 },
});
