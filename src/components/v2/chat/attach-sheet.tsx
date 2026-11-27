import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AttachGrid,
  PlacePicker,
  placeLiveLabel,
  useLivePlaces,
  V2Section,
  type AttachOption,
} from '@/components/v2/composer-blocks';
import { V2, V2_CATEGORY } from '@/components/v2/tokens';
import type { LivePlace } from '@/lib/api/presence';

// THE CHAT (+) ATTACHMENT PICKER (10 · direction §6 "(+) attachment picker"). Every option the mock
// lists: Camera · Photos · Video · Location · From Log · Cheer · Challenge · Poll · GIF · Voice · File ·
// Afterglow clip. The grid and the place picker are 07's blocks (composer-blocks.tsx), not copies.
//
// The caller decides which options it can actually send, and passes the rest as `disabled`. They
// stay drawn, dimmed with a "soon" tag. Nothing here ever pretends to send.
//
// "Location" is the one option this sheet finishes itself: it swaps to the live-place picker, and
// "Share this spot" hands the chosen place back. It is venue-level: a registered campus place, never
// coordinates.

export function ChatAttachSheet({
  visible,
  onClose,
  onPick,
  onShareLocation,
  disabled,
  extras,
}: {
  visible: boolean;
  onClose: () => void;
  /** Every option except 'location'. The sheet closes first, then this fires. */
  onPick: (key: Exclude<AttachOption, 'location'>) => void;
  /** Absent = Location is disabled. */
  onShareLocation?: (place: LivePlace) => Promise<void> | void;
  disabled: AttachOption[];
  /** Extra caller-specific shares (e.g. Reward / Anthem) drawn under the grid. */
  extras?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<'grid' | 'location'>('grid');
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [place, setPlace] = useState<LivePlace | null>(null);
  const [sharing, setSharing] = useState(false);
  const { places, loading } = useLivePlaces(visible && step === 'location');

  const locationOff = !onShareLocation;
  const allDisabled: AttachOption[] = locationOff ? [...disabled, 'location'] : disabled;

  function close() {
    setStep('grid');
    setPlaceId(null);
    setPlace(null);
    onClose();
  }

  function pick(key: AttachOption) {
    if (key === 'location') {
      setStep('location');
      return;
    }
    close();
    onPick(key);
  }

  async function share() {
    if (!place || !onShareLocation) return;
    setSharing(true);
    try {
      await onShareLocation(place);
      close();
    } finally {
      setSharing(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={styles.scrim} onPress={close} accessibilityLabel="Close attachments" />
      <View style={[styles.sheet, { paddingBottom: 18 + insets.bottom }]}>
        <View style={styles.grabber} />
        {step === 'grid' ? (
          <>
            <View style={styles.headRow}>
              <Text style={styles.title}>Share</Text>
              <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={20} color={V2.dim} />
              </Pressable>
            </View>
            <AttachGrid onPick={pick} disabled={allDisabled} />
            {extras ? (
              <>
                <V2Section>Also from you</V2Section>
                <View style={styles.extras}>{extras}</View>
              </>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.headRow}>
              <Pressable onPress={() => setStep('grid')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
                <Ionicons name="chevron-back" size={20} color={V2.ink} />
              </Pressable>
              <Text style={[styles.title, styles.titleCenter]}>Share a live spot</Text>
              <View style={{ width: 20 }} />
            </View>
            <Text style={styles.sub}>Venue only. They see the place, never your exact location.</Text>
            <V2Section>Campus spots</V2Section>
            <PlacePicker
              value={placeId}
              loading={loading}
              places={places}
              onChange={(id, p) => {
                setPlaceId(id);
                setPlace(p);
              }}
            />
            {place ? (
              <View style={styles.preview}>
                <View style={[styles.previewDot, { backgroundColor: V2_CATEGORY[place.category] ?? V2.ember }]} />
                <Text style={styles.previewText} numberOfLines={1}>
                  {place.name} · {placeLiveLabel(place)}
                </Text>
              </View>
            ) : null}
            <Pressable
              onPress={() => void share()}
              disabled={!place || sharing}
              accessibilityRole="button"
              accessibilityLabel="Share this spot"
              style={[styles.cta, (!place || sharing) && styles.ctaOff]}>
              {sharing ? (
                <ActivityIndicator color={V2.ctaInk} />
              ) : (
                <Text style={styles.ctaText}>Share this spot</Text>
              )}
            </Pressable>
          </>
        )}
      </View>
    </Modal>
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
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginBottom: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { color: V2.ink, fontSize: 17, fontWeight: '800' },
  titleCenter: { flex: 1, textAlign: 'center' },
  sub: { color: V2.dim, fontSize: 12.5, marginTop: -6 },
  extras: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  preview: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  previewDot: { width: 8, height: 8, borderRadius: 4 },
  previewText: { color: V2.ink, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  cta: {
    marginTop: 16,
    height: 48,
    borderRadius: 999,
    backgroundColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaOff: { opacity: 0.4 },
  ctaText: { color: V2.ctaInk, fontSize: 15, fontWeight: '800' },
});
