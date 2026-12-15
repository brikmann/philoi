import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/icon';
import { TextInput } from '@/components/ui/text-input';
import { POLL_MAX_OPTIONS, POLL_MIN_OPTIONS } from '@/components/v2/chat/dm-cards';
import { V2 } from '@/components/v2/tokens';
import { agoraPhotoUrl, fetchAgoraFeed } from '@/lib/api/agora';
import { formatClipLength } from '@/lib/api/agora-video';
import { SHARING_MINUTES, sharingMinutesLabel, type SharingMinutes } from '@/lib/api/live-location';
import { withPostMeta } from '@/lib/log-meta';
import { getRewardPreferencesSync } from '@/lib/reward-settings';
import { applyAudioInterruptionMode } from '@/lib/sound';
import type { AgoraItem } from '@/types/database';

// The DM attach tray's small follow-up sheets (21_FIX_map_nav_v4 §C.2 / §D): how long to share
// live location for, a poll's question + options, which of your Afterglow moments to send, and a
// recorded voice message. Each one only gathers the choice; the composer does the send.

function Sheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: 18 + insets.bottom }]}>
        <View style={styles.grabber} />
        <View style={styles.headRow}>
          <Text style={styles.title}>{title}</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
            <Icon name="close" size={18} color={V2.dim} />
          </Pressable>
        </View>
        {children}
      </View>
    </Modal>
  );
}

// ───────────────────────── live location ─────────────────────────

export function LiveLocationSheet({
  visible,
  friendName,
  onClose,
  onShare,
}: {
  visible: boolean;
  friendName: string;
  onClose: () => void;
  /** Resolves when the share + its message landed (or the caller already said why not). */
  onShare: (minutes: SharingMinutes) => Promise<void>;
}) {
  const [busy, setBusy] = useState<SharingMinutes | 'none'>('none');

  async function choose(m: SharingMinutes) {
    setBusy(m);
    try {
      await onShare(m);
    } finally {
      setBusy('none');
    }
  }

  return (
    <Sheet visible={visible} title="Share live location" onClose={onClose}>
      <Text style={styles.sub}>
        {friendName} sees you move on their map until the time runs out. Ghost mode or Stop sharing ends it early.
      </Text>
      <View style={styles.list}>
        {SHARING_MINUTES.map((m) => (
          <Pressable
            key={String(m)}
            onPress={() => void choose(m)}
            disabled={busy !== 'none'}
            accessibilityRole="button"
            accessibilityLabel={`Share for ${sharingMinutesLabel(m)}`}
            style={[styles.row, busy !== 'none' && busy !== m && styles.rowDim]}>
            <View style={[styles.rowIcon, styles.rowIconLive]}>
              <Icon name={m === null ? 'pin' : 'timer'} size={17} color="#35d07f" />
            </View>
            <Text style={styles.rowText}>{sharingMinutesLabel(m)}</Text>
            {busy === m ? <ActivityIndicator color={V2.ember} /> : <Icon name="forward" size={14} color={V2.dim} />}
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}

// ───────────────────────── poll ─────────────────────────

export function PollSheet({
  visible,
  onClose,
  onSend,
}: {
  visible: boolean;
  onClose: () => void;
  onSend: (question: string, options: string[]) => Promise<void>;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [sending, setSending] = useState(false);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  const ready = question.trim().length > 0 && filled.length >= POLL_MIN_OPTIONS && !sending;

  function close() {
    if (sending) return;
    onClose();
  }

  async function send() {
    if (!ready) return;
    setSending(true);
    try {
      await onSend(question.trim(), filled);
      setQuestion('');
      setOptions(['', '']);
    } catch {
      // The composer already said why; keep what they typed.
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} title="Ask a poll" onClose={close}>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.pollScroll}>
        <TextInput
          style={styles.input}
          placeholder="Question"
          value={question}
          onChangeText={setQuestion}
          maxLength={140}
        />
        {options.map((o, i) => (
          <View key={i} style={styles.optionRow}>
            <TextInput
              style={[styles.input, styles.optionInput]}
              placeholder={`Option ${i + 1}`}
              value={o}
              onChangeText={(t) => setOptions((prev) => prev.map((p, j) => (j === i ? t : p)))}
              maxLength={80}
            />
            {options.length > POLL_MIN_OPTIONS ? (
              <Pressable
                onPress={() => setOptions((prev) => prev.filter((_, j) => j !== i))}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Remove option ${i + 1}`}>
                <Icon name="close" size={16} color={V2.dim} />
              </Pressable>
            ) : null}
          </View>
        ))}
        {options.length < POLL_MAX_OPTIONS ? (
          <Pressable
            onPress={() => setOptions((prev) => [...prev, ''])}
            accessibilityRole="button"
            accessibilityLabel="Add an option"
            style={styles.addOption}>
            <Icon name="plus" size={14} color={V2.ember2} />
            <Text style={styles.addOptionText}>Add an option</Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <Pressable
        onPress={() => void send()}
        disabled={!ready}
        accessibilityRole="button"
        accessibilityLabel="Send poll"
        style={[styles.cta, !ready && styles.ctaOff]}>
        {sending ? <ActivityIndicator color={V2.ctaInk} /> : <Text style={styles.ctaText}>Send poll</Text>}
      </Pressable>
    </Sheet>
  );
}

// ───────────────────────── voice ─────────────────────────

/** A voice message is up to two minutes; anything under VOICE_MIN_MS is a mis-tap, not a message. */
const VOICE_MAX_MS = 2 * 60 * 1000;
const VOICE_MIN_MS = 700;

export function VoiceSheet({
  visible,
  onClose,
  onSend,
}: {
  visible: boolean;
  onClose: () => void;
  /** Uploads + sends the recording. Throws (after saying why) to keep the take in the sheet. */
  onSend: (uri: string, durationMs: number) => Promise<void>;
}) {
  const [sending, setSending] = useState(false);
  return (
    <Sheet visible={visible} title="Voice message" onClose={() => !sending && onClose()}>
      {/* Mounted only while open: the recorder (and the mic) exist only while you can see them. */}
      {visible ? <VoiceRecorder onSend={onSend} sending={sending} setSending={setSending} /> : null}
    </Sheet>
  );
}

function VoiceRecorder({
  onSend,
  sending,
  setSending,
}: {
  onSend: (uri: string, durationMs: number) => Promise<void>;
  sending: boolean;
  setSending: (v: boolean) => void;
}) {
  // Deferred, like sound.ts: expo-audio binds its native module at import time.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const audio = require('expo-audio') as typeof import('expo-audio');
  // AAC in an .m4a (what chat-media's audio/mp4 and the freeze's `.m4a` expect), mono, 64 kbps:
  // two minutes is about a megabyte.
  const recorder = audio.useAudioRecorder({ ...audio.RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000 });
  const state = audio.useAudioRecorderState(recorder, 250);
  const [take, setTake] = useState<{ uri: string; ms: number } | null>(null);
  const [starting, setStarting] = useState(false);
  // The take's own clock, and the two-minute cap — which ends it the same way the Stop button does.
  // `cap` is also the "a take is running" bit, so the cap and the button can't both stop it.
  const startedAt = useRef(0);
  const cap = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hand the audio session back to playback when the sheet goes, recording or not.
  useEffect(
    () => () => {
      if (cap.current) clearTimeout(cap.current);
      void applyAudioInterruptionMode(getRewardPreferencesSync().duck_to_music);
    },
    []
  );

  async function start() {
    setStarting(true);
    try {
      const permission = await audio.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Microphone access needed', 'Philoi needs the microphone to record a voice message.');
        return;
      }
      await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      cap.current = setTimeout(() => void stop(), VOICE_MAX_MS);
      setTake(null);
    } catch {
      Alert.alert('Could not record', 'Something else may be using the microphone. Try again.');
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (!cap.current) return;
    clearTimeout(cap.current);
    cap.current = null;
    const ms = Math.min(Date.now() - startedAt.current, VOICE_MAX_MS);
    try {
      await recorder.stop();
    } catch {
      // Already stopped; recorder.uri still says what was kept.
    }
    void applyAudioInterruptionMode(getRewardPreferencesSync().duck_to_music);
    const uri = recorder.uri;
    setTake(uri && ms >= VOICE_MIN_MS ? { uri, ms } : null);
  }

  async function send() {
    if (!take) return;
    setSending(true);
    try {
      await onSend(take.uri, take.ms);
    } catch {
      // The composer already said why; the take stays for a retry.
    } finally {
      setSending(false);
    }
  }

  const recording = state.isRecording;
  const shown = recording ? state.durationMillis : (take?.ms ?? 0);
  return (
    <View style={styles.voice}>
      <Text style={styles.voiceTime}>{formatClipLength(shown / 1000)}</Text>
      <Text style={styles.sub}>
        {recording
          ? 'Recording. Tap stop when you’re done.'
          : take
            ? 'Send it, or record again.'
            : `Tap to record, up to ${formatClipLength(VOICE_MAX_MS / 1000)}.`}
      </Text>
      <Pressable
        onPress={() => void (recording ? stop() : start())}
        disabled={starting || sending}
        accessibilityRole="button"
        accessibilityLabel={recording ? 'Stop recording' : take ? 'Record again' : 'Start recording'}
        style={[styles.voiceBtn, recording && styles.voiceBtnOn]}>
        {starting ? (
          <ActivityIndicator color={V2.ink} />
        ) : (
          <Icon name={recording ? 'stop' : 'megaphone'} size={26} color={V2.ink} />
        )}
      </Pressable>
      <Pressable
        onPress={() => void send()}
        disabled={!take || recording || sending}
        accessibilityRole="button"
        accessibilityLabel="Send voice message"
        style={[styles.cta, styles.voiceCta, (!take || recording) && styles.ctaOff]}>
        {sending ? <ActivityIndicator color={V2.ctaInk} /> : <Text style={styles.ctaText}>Send voice message</Text>}
      </Pressable>
    </View>
  );
}

// ───────────────────────── afterglow ─────────────────────────

export function AfterglowPickerSheet({
  visible,
  userId,
  onClose,
  onPick,
}: {
  visible: boolean;
  userId: string | null | undefined;
  onClose: () => void;
  onPick: (item: AgoraItem) => Promise<void>;
}) {
  const [rows, setRows] = useState<AgoraItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !userId) return;
    let live = true;
    // The Afterglow reveal's own read (afterglow.tsx): the feed + 0308 post meta, kept to posts YOU
    // put into Afterglow. Nobody else's moment is yours to forward.
    fetchAgoraFeed('all', null, 60)
      .then(withPostMeta)
      .then((items) => {
        if (live) setRows(items.filter((i) => i.item_type === 'post' && i.user_id === userId && i.afterglow === true));
      })
      .catch(() => {
        if (live) setRows([]);
      });
    return () => {
      live = false;
    };
  }, [visible, userId]);

  async function pick(item: AgoraItem) {
    setBusy(item.id);
    try {
      await onPick(item);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet visible={visible} title="Send an Afterglow clip" onClose={onClose}>
      {rows === null ? (
        <ActivityIndicator color={V2.ember} style={styles.loader} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.id}
          style={styles.pickList}
          ListEmptyComponent={
            <Text style={styles.empty}>
              Nothing in Afterglow from you yet. Post a moment tonight, then send it from here.
            </Text>
          }
          renderItem={({ item }) => {
            const photo = agoraPhotoUrl(item.photo_path);
            return (
              <Pressable
                onPress={() => void pick(item)}
                disabled={busy !== null}
                accessibilityRole="button"
                accessibilityLabel={`Send ${item.place_label ?? 'Afterglow moment'}`}
                style={styles.row}>
                <View style={[styles.rowIcon, styles.rowIconAfterglow]}>
                  {photo ? (
                    <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" />
                  ) : (
                    <Icon name="moon" size={17} color="#b98bff" />
                  )}
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowText} numberOfLines={1}>
                    {item.place_label ?? 'Afterglow moment'}
                  </Text>
                  {item.body ? (
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {item.body}
                    </Text>
                  ) : null}
                </View>
                {busy === item.id ? <ActivityIndicator color={V2.ember} /> : <Icon name="send" size={15} color={V2.dim} />}
              </Pressable>
            );
          }}
        />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(5,3,12,0.55)' },
  sheet: {
    backgroundColor: V2.bg,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 16,
    paddingTop: 8,
    maxHeight: '80%',
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginBottom: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  title: { color: V2.ink, fontSize: 17, fontWeight: '800' },
  sub: { color: V2.dim, fontSize: 12.5, lineHeight: 17 },
  list: { marginTop: 12, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    marginBottom: 8,
  },
  rowDim: { opacity: 0.5 },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  rowIconLive: { backgroundColor: '#123d2a' },
  rowIconAfterglow: { backgroundColor: '#2a1750' },
  rowBody: { flex: 1 },
  rowText: { flex: 1, color: V2.ink, fontSize: 14.5, fontWeight: '700' },
  rowSub: { color: V2.dim, fontSize: 12, marginTop: 1 },
  pollScroll: { maxHeight: 340 },
  input: {
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    fontSize: 14,
    marginBottom: 8,
  },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  optionInput: { flex: 1 },
  addOption: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8 },
  addOptionText: { color: V2.ember2, fontSize: 13, fontWeight: '700' },
  cta: {
    marginTop: 12,
    height: 48,
    borderRadius: 999,
    backgroundColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaOff: { opacity: 0.4 },
  ctaText: { color: V2.ctaInk, fontSize: 15, fontWeight: '800' },
  loader: { marginVertical: 30 },
  pickList: { maxHeight: 420 },
  empty: { color: V2.dim, fontSize: 13, textAlign: 'center', marginVertical: 24, lineHeight: 18 },
  voice: { alignItems: 'center', gap: 10, paddingTop: 4 },
  voiceTime: { color: V2.ink, fontSize: 32, fontWeight: '800', fontVariant: ['tabular-nums'] },
  voiceBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    marginTop: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
  },
  voiceBtnOn: { backgroundColor: V2.ember, borderColor: V2.ember },
  voiceCta: { alignSelf: 'stretch' },
});
