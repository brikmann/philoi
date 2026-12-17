import { useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/ui/icon';
import { PlacePicker, placeLiveLabel, useLivePlaces, V2Section } from '@/components/v2/composer-blocks';
import { V2, V2_CATEGORY } from '@/components/v2/tokens';
import { Colors } from '@/constants/theme';
import type { LivePlace } from '@/lib/api/presence';

// THE CHAT (+) ATTACHMENT PICKER — the DM attach tray (21_FIX_map_nav_v4 §D, MAP_NAV_V4_MOCKS
// "DMs"), and since spec 24 §9 the campfire's too. ChatAttachButton is the (+) inside the message
// bar; it opens ChatAttachSheet, a grid of tiles. DMs and campfires render these SAME two
// components, so the two can't drift apart, and the campfire has no floating (+) any more.
// Grid order: Camera · Photos · GIF · Poll · Voice · Video · Live location · Log · Cheer · File ·
// Afterglow clip · Spot · Challenge. The place picker is 07's block (composer-blocks.tsx); the grid
// is drawn here so its glyphs come from icon.tsx. Anthem is not an option anywhere; it lives on the
// identity card.
//
// The caller decides which options it can actually send:
//   · `hidden` — not drawn at all: this chat can't send it (a campfire has no Video / File / Voice;
//     GIF without EXPO_PUBLIC_GIPHY_KEY). Never faked.
//   · `disabled` — drawn dimmed: not right now (ten photos already staged, a send in flight).
//   · also not drawn: Live location unless `onLiveLocation` is given (a DM), Afterglow clip unless
//     `night` is true (§G: "they don't render at all; they aren't just disabled" — the caller
//     samples isNightlifeHours() when it opens the sheet), and Spot unless `onShareLocation` is given.
//
// "Spot" is the one option this sheet finishes itself: it swaps to the live-place picker, and
// "Share this spot" hands the chosen place back. It is venue-level: a registered campus place, never
// coordinates. Live location is the coordinates one, and it is the caller's (a duration sheet).
//
// Every other tile closes the sheet and THEN fires. On iOS a second Modal (or the native image /
// document picker) presented while this one is still animating out is silently dropped, so the
// follow-up waits for the dismiss there. Android doesn't need it.

export type ChatAttachOption =
  | 'camera'
  | 'photos'
  | 'video'
  | 'live_location'
  | 'from_log'
  | 'cheer'
  | 'poll'
  | 'gif'
  | 'voice'
  | 'file'
  | 'afterglow'
  | 'location'
  | 'challenge';

type Tile = { key: ChatAttachOption; label: string; icon: IconName | null; tint: string; bg?: string };

// Mock F's order (spec 24 §9): Camera · Photos · GIF · Poll · Voice, then the rest.
const TILES: Tile[] = [
  { key: 'camera', label: 'Camera', icon: 'camera', tint: V2.ember },
  { key: 'photos', label: 'Photos', icon: 'photo', tint: '#4f9bff' },
  // No GIF glyph in icon.tsx: the mock draws the word itself.
  { key: 'gif', label: 'GIF', icon: null, tint: V2.gold },
  { key: 'poll', label: 'Poll', icon: 'chart', tint: '#7ad0ff' },
  // No microphone glyph in icon.tsx yet; megaphone is the nearest "your voice" mark.
  { key: 'voice', label: 'Voice', icon: 'megaphone', tint: '#ff8fc4' },
  { key: 'video', label: 'Video', icon: 'video', tint: '#ff5fa2' },
  { key: 'live_location', label: 'Live location', icon: 'pin', tint: '#35d07f', bg: '#123d2a' },
  { key: 'from_log', label: 'Log', icon: 'session', tint: V2.legend },
  { key: 'cheer', label: 'Cheer', icon: 'cheer', tint: V2.ember },
  { key: 'file', label: 'File', icon: 'notes', tint: V2.dim },
  { key: 'afterglow', label: 'Afterglow clip', icon: 'moon', tint: '#f4f0ff', bg: '#7a3fd0' },
  { key: 'location', label: 'Spot', icon: 'campus', tint: '#4f9bff' },
  { key: 'challenge', label: 'Challenge', icon: 'challenge', tint: V2.gold },
];

/** A caller-specific share under the grid (the campfire's Ping, the forest room's Reward). */
export type ChatAttachExtra = { key: string; label: string; icon?: IconName; on?: boolean; onPress: () => void };

/**
 * THE (+) IN THE MESSAGE BAR — left of the field, opens ChatAttachSheet. One component for DMs and
 * campfires. `anchorRef` lets the campfire's first-visit coach mark ("Tap ＋ …") point at it.
 */
export function ChatAttachButton({
  onPress,
  disabled,
  anchorRef,
}: {
  onPress: () => void;
  disabled?: boolean;
  anchorRef?: React.Ref<View>;
}) {
  return (
    <Pressable
      ref={anchorRef}
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel="Attach"
      style={styles.plus}>
      <Icon name="plus" size={18} color={Colors.ink} />
    </Pressable>
  );
}

export function ChatAttachSheet({
  visible,
  onClose,
  onPick,
  onShareLocation,
  onLiveLocation,
  night = false,
  disabled = [],
  hidden = [],
  extras = [],
}: {
  visible: boolean;
  onClose: () => void;
  /** Every option except 'location' / 'live_location'. The sheet closes first, then this fires. */
  onPick: (key: Exclude<ChatAttachOption, 'location' | 'live_location'>) => void;
  /** A DM: Live location shares with that friend. Absent = the tile isn't drawn. */
  onLiveLocation?: () => void;
  /** Inside nightlife hours (isNightlifeHours) — the only time Afterglow clip is drawn. */
  night?: boolean;
  /** Absent = Spot isn't drawn. */
  onShareLocation?: (place: LivePlace) => Promise<void> | void;
  /** Dimmed: not right now. */
  disabled?: ChatAttachOption[];
  /** Not rendered at all: this chat can't send it. */
  hidden?: ChatAttachOption[];
  /** Caller-specific shares drawn under the grid ("Also from you"). Close first, then fire. */
  extras?: ChatAttachExtra[];
}) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<'grid' | 'location'>('grid');
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [place, setPlace] = useState<LivePlace | null>(null);
  const [sharing, setSharing] = useState(false);
  const { places, loading } = useLivePlaces(visible && step === 'location');

  const allHidden: ChatAttachOption[] = [
    ...hidden,
    ...(onLiveLocation ? [] : (['live_location'] as const)),
    ...(night ? [] : (['afterglow'] as const)),
    ...(onShareLocation ? [] : (['location'] as const)),
  ];

  function close() {
    setStep('grid');
    setPlaceId(null);
    setPlace(null);
    onClose();
  }

  /** Close, then run the follow-up once the sheet is out of the way (see the header). */
  function closeThen(run: () => void) {
    close();
    if (Platform.OS === 'ios') setTimeout(run, 450);
    else run();
  }

  function pick(key: ChatAttachOption) {
    if (key === 'location') {
      setStep('location');
      return;
    }
    if (key === 'live_location') {
      if (onLiveLocation) closeThen(onLiveLocation);
      return;
    }
    closeThen(() => onPick(key));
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
                <Icon name="close" size={18} color={V2.dim} />
              </Pressable>
            </View>
            <View style={styles.grid}>
              {TILES.filter((t) => !allHidden.includes(t.key)).map((t) => {
                const off = disabled.includes(t.key);
                return (
                  <Pressable
                    key={t.key}
                    disabled={off}
                    accessibilityRole="button"
                    accessibilityLabel={t.label}
                    accessibilityState={{ disabled: off }}
                    onPress={() => pick(t.key)}
                    style={[styles.tile, off && styles.tileOff]}>
                    <View
                      style={[
                        styles.tileIcon,
                        { backgroundColor: t.bg ?? `${t.tint}22`, borderColor: t.bg ?? `${t.tint}55` },
                      ]}>
                      {t.icon ? (
                        <Icon name={t.icon} size={20} color={t.tint} />
                      ) : (
                        <Text style={[styles.tileWord, { color: t.tint }]}>{t.label}</Text>
                      )}
                    </View>
                    <Text style={styles.tileText} numberOfLines={1}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {extras.length > 0 ? (
              <>
                <V2Section>Also from you</V2Section>
                <View style={styles.extras}>
                  {extras.map((x) => (
                    <Pressable
                      key={x.key}
                      onPress={() => closeThen(x.onPress)}
                      accessibilityRole="button"
                      accessibilityLabel={x.label}
                      accessibilityState={{ selected: Boolean(x.on) }}
                      style={[styles.extra, x.on && styles.extraOn]}>
                      {x.icon ? <Icon name={x.icon} size={14} color={V2.ember2} /> : null}
                      <Text style={styles.extraText}>{x.label}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.headRow}>
              <Pressable onPress={() => setStep('grid')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
                <Icon name="back" size={18} color={V2.ink} />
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
  // The message bar's (+): the DM composer's 40pt round, quiet ground.
  plus: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.spacePanel2,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  extra: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
  },
  extraOn: { borderColor: V2.ember },
  extraText: { color: V2.ink, fontSize: 13, fontWeight: '700' },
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
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  tile: { width: '25%', alignItems: 'center', gap: 6 },
  tileOff: { opacity: 0.38 },
  tileIcon: { width: 52, height: 52, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tileWord: { fontSize: 13, fontWeight: '900', letterSpacing: 0.5 },
  tileText: { color: V2.ink, fontSize: 11.5, fontWeight: '600' },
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
