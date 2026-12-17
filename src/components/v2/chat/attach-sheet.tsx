import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/ui/icon';
import { PlacePicker, placeLiveLabel, useLivePlaces, V2Section } from '@/components/v2/composer-blocks';
import { V2, V2_CATEGORY } from '@/components/v2/tokens';
import type { LivePlace } from '@/lib/api/presence';

// THE CHAT (+) ATTACHMENT PICKER — the DM attach tray (21_FIX_map_nav_v4 §D, MAP_NAV_V4_MOCKS
// "DMs"): Camera · Photos · Video · Live location · Log · Cheer · Poll · GIF · Voice · File ·
// Afterglow clip, then the older Spot (venue share) and Challenge. The place picker is 07's block
// (composer-blocks.tsx); the grid is drawn here so its glyphs come from icon.tsx.
//
// The caller decides which options it can actually send:
//   · `disabled` — drawn dimmed with a "soon" tag (the server can't take it yet). Never faked.
//   · not drawn at all: Live location unless `onLiveLocation` is given (a DM), and Afterglow clip
//     unless `night` is true (§G: "they don't render at all; they aren't just disabled"). The
//     caller samples isNightlifeHours() when it opens the sheet; a caller that doesn't pass `night`
//     never shows the tile. `hidden` hides anything else.
//
// "Spot" is the one option this sheet finishes itself: it swaps to the live-place picker, and
// "Share this spot" hands the chosen place back. It is venue-level: a registered campus place, never
// coordinates. Live location is the coordinates one, and it is the caller's (a duration sheet).
//
// spec 24 §9 (mock F): DMs and campfires now draw ChatAttachTray below, the SAME tiles as a row of
// pills above the message field, with no (+) at all. Both chats render this one component, so the
// two trays can't drift apart. The sheet survives as the Spot step (`startAt="location"`). Anthem is
// not a tray option anywhere; it lives on the identity card.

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

export function ChatAttachSheet({
  visible,
  onClose,
  onPick,
  onShareLocation,
  onLiveLocation,
  night = false,
  disabled,
  hidden = [],
  extras,
  startAt = 'grid',
}: {
  /** 'location' opens straight on the Spot picker (the tray's Spot pill); Back then closes. */
  startAt?: 'grid' | 'location';
  visible: boolean;
  onClose: () => void;
  /** Every option except 'location' / 'live_location'. The sheet closes first, then this fires. */
  onPick: (key: Exclude<ChatAttachOption, 'location' | 'live_location'>) => void;
  /** A DM: Live location shares with that friend. Absent = the tile isn't drawn. */
  onLiveLocation?: () => void;
  /** Inside nightlife hours (isNightlifeHours) — the only time Afterglow clip is drawn. */
  night?: boolean;
  /** Absent = Spot is disabled. */
  onShareLocation?: (place: LivePlace) => Promise<void> | void;
  disabled: ChatAttachOption[];
  /** Not rendered at all. */
  hidden?: ChatAttachOption[];
  /** Extra caller-specific shares (e.g. Reward / Anthem) drawn under the grid. */
  extras?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<'grid' | 'location'>(startAt);
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [place, setPlace] = useState<LivePlace | null>(null);
  const [sharing, setSharing] = useState(false);
  const { places, loading } = useLivePlaces(visible && step === 'location');

  const locationOff = !onShareLocation;
  const allDisabled: ChatAttachOption[] = locationOff ? [...disabled, 'location'] : disabled;
  const allHidden: ChatAttachOption[] = [
    ...hidden,
    ...(onLiveLocation ? [] : (['live_location'] as const)),
    ...(night ? [] : (['afterglow'] as const)),
  ];

  function close() {
    setStep(startAt);
    setPlaceId(null);
    setPlace(null);
    onClose();
  }

  function pick(key: ChatAttachOption) {
    if (key === 'location') {
      setStep('location');
      return;
    }
    if (key === 'live_location') {
      close();
      onLiveLocation?.();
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
                <Icon name="close" size={18} color={V2.dim} />
              </Pressable>
            </View>
            <View style={styles.grid}>
              {TILES.filter((t) => !allHidden.includes(t.key)).map((t) => {
                const off = allDisabled.includes(t.key);
                return (
                  <Pressable
                    key={t.key}
                    disabled={off}
                    accessibilityRole="button"
                    accessibilityLabel={off ? `${t.label}, coming soon` : t.label}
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
                    {off ? <Text style={styles.tileSoon}>soon</Text> : null}
                  </Pressable>
                );
              })}
            </View>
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
              <Pressable
                onPress={() => (startAt === 'location' ? close() : setStep('grid'))}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Back">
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

/** A caller-specific pill after the shared ones (the campfire's Ping, the forest's Reward). */
export type ChatTrayExtra = { key: string; label: string; icon?: IconName; on?: boolean; onPress: () => void };

/**
 * THE CHAT ATTACH TRAY (spec 24 §9, mock F) — one row of pills above the message field, the same
 * component in DMs and campfires. Same tiles and rules as the sheet above: `hidden` options aren't
 * drawn (the chat can't send them), `disabled` ones are dimmed (not right now, e.g. ten photos
 * already staged). Live location needs `onLiveLocation`, Afterglow clip needs `night`, Spot needs
 * `onSpot` (the caller opens ChatAttachSheet on its Spot step).
 */
export function ChatAttachTray({
  onPick,
  onLiveLocation,
  onSpot,
  night = false,
  disabled = [],
  hidden = [],
  extras = [],
}: {
  onPick: (key: Exclude<ChatAttachOption, 'location' | 'live_location'>) => void;
  onLiveLocation?: () => void;
  onSpot?: () => void;
  night?: boolean;
  disabled?: ChatAttachOption[];
  hidden?: ChatAttachOption[];
  extras?: ChatTrayExtra[];
}) {
  const allHidden: ChatAttachOption[] = [
    ...hidden,
    ...(onLiveLocation ? [] : (['live_location'] as const)),
    ...(night ? [] : (['afterglow'] as const)),
    ...(onSpot ? [] : (['location'] as const)),
  ];

  function pick(key: ChatAttachOption) {
    if (key === 'location') onSpot?.();
    else if (key === 'live_location') onLiveLocation?.();
    else onPick(key);
  }

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.trayRow}>
      {TILES.filter((t) => !allHidden.includes(t.key)).map((t) => {
        const off = disabled.includes(t.key);
        return (
          <Pressable
            key={t.key}
            disabled={off}
            onPress={() => pick(t.key)}
            accessibilityRole="button"
            accessibilityLabel={t.label}
            accessibilityState={{ disabled: off }}
            style={[styles.pill, off && styles.pillOff]}>
            {t.icon ? (
              <Icon name={t.icon} size={13} color={t.tint} />
            ) : null}
            <Text style={[styles.pillText, !t.icon && { color: t.tint }]}>{t.label}</Text>
          </Pressable>
        );
      })}
      {extras.map((x) => (
        <Pressable
          key={x.key}
          onPress={x.onPress}
          accessibilityRole="button"
          accessibilityLabel={x.label}
          accessibilityState={{ selected: Boolean(x.on) }}
          style={[styles.pill, x.on && styles.pillOn]}>
          {x.icon ? <Icon name={x.icon} size={13} color={V2.ember2} /> : null}
          <Text style={styles.pillText}>{x.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  trayRow: { gap: 8, paddingVertical: 2, paddingRight: 4 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
  },
  pillOn: { borderColor: V2.ember },
  pillOff: { opacity: 0.4 },
  pillText: { color: V2.ink, fontSize: 12, fontWeight: '700' },
  scrim:{ flex: 1, backgroundColor: 'rgba(5,3,12,0.55)' },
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
  tileSoon: { color: V2.dim, fontSize: 9, fontWeight: '800', textTransform: 'uppercase', marginTop: -4 },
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
