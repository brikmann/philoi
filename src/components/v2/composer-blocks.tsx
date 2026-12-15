import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useAfterglowMode } from '@/lib/afterglow-mode';
import { fetchPlaceLiveCounts, type LivePlace } from '@/lib/api/presence';
import type { AgoraVisibility } from '@/types/database';

import { V2, V2_CATEGORY, V2_LABEL } from './tokens';

// Shared building blocks for the v2 composer (07) and the chat (+) attachment picker (10).
// Build once here and import from both. Do not fork a second place picker or audience dial.

// ─────────────────────────── live places ───────────────────────────

/** The caller's campus registry with live levels. Empty on a server without 0308. */
export function useLivePlaces(enabled = true): { places: LivePlace[]; loading: boolean; reload: () => void } {
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{ tick: number; places: LivePlace[] } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchPlaceLiveCounts()
      .catch(() => [] as LivePlace[])
      .then((places) => {
        if (alive) setResult({ tick, places });
      });
    return () => {
      alive = false;
    };
  }, [enabled, tick]);
  return {
    places: result?.places ?? [],
    loading: enabled && result?.tick !== tick,
    reload: () => setTick((t) => t + 1),
  };
}

/** "12 here" above the threshold, "quiet" under it. The only place a count is ever phrased. */
export function placeLiveLabel(p: Pick<LivePlace, 'live_count' | 'level'>): string {
  if (p.live_count == null) return 'quiet';
  return p.level === 'busy' ? `${p.live_count} here · busy` : `${p.live_count} here`;
}

// ─────────────────────────── campus-spot picker ───────────────────────────

/**
 * Horizontal chip row of campus spots (live ones first, as the RPC orders them). Tapping the
 * selected chip clears it. Renders a quiet line, never an empty row, when there are no places.
 */
export function PlacePicker({
  value,
  onChange,
  places,
  loading,
}: {
  value: string | null;
  onChange: (placeId: string | null, place: LivePlace | null) => void;
  places: LivePlace[];
  loading?: boolean;
}) {
  if (loading) return <ActivityIndicator color={V2.dim} style={{ alignSelf: 'flex-start', marginVertical: 8 }} />;
  if (places.length === 0) {
    return <Text style={styles.quiet}>Campus spots appear once your campus email is verified.</Text>;
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
      {places.map((p) => {
        const on = p.place_id === value;
        const tint = V2_CATEGORY[p.category] ?? V2.legend;
        return (
          <Pressable
            key={p.place_id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${p.name}, ${placeLiveLabel(p)}`}
            onPress={() => onChange(on ? null : p.place_id, on ? null : p)}
            style={[styles.placeChip, { borderColor: on ? tint : V2.line }, on && { backgroundColor: `${tint}22` }]}>
            <View style={[styles.dot, { backgroundColor: tint }, p.level !== 'quiet' && styles.dotLive]} />
            <Text style={[styles.chipText, on && { color: V2.ink }]} numberOfLines={1}>
              {p.name}
            </Text>
            {p.live_count != null ? <Text style={[styles.chipCount, { color: tint }]}>{p.live_count}</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ─────────────────────────── audience ───────────────────────────

export type ComposerAudience = AgoraVisibility | 'close_friends';

const AUDIENCES: { key: ComposerAudience; label: string; icon: keyof typeof Ionicons.glyphMap; soon?: boolean }[] = [
  { key: 'friends', label: 'Friends', icon: 'people' },
  // Close friends has no server audience yet (agora_posts.visibility is friends|campus|public).
  // It is shown so the dial reads the way the mock does, but disabled. It never posts.
  { key: 'close_friends', label: 'Close friends', icon: 'star', soon: true },
  { key: 'campus', label: 'Campus', icon: 'school' },
];

export function AudienceSelector({
  value,
  onChange,
  campusAvailable = true,
}: {
  value: AgoraVisibility;
  onChange: (v: AgoraVisibility) => void;
  /** false for an account with no university, since 0128 makes 'campus' reach nobody for them. */
  campusAvailable?: boolean;
}) {
  return (
    <View style={styles.segment}>
      {AUDIENCES.map((a) => {
        const disabled = a.soon || (a.key === 'campus' && !campusAvailable);
        const on = a.key === value;
        return (
          <Pressable
            key={a.key}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected: on, disabled }}
            onPress={() => onChange(a.key as AgoraVisibility)}
            style={[styles.segItem, on && styles.segOn, disabled && { opacity: 0.4 }]}>
            <Ionicons name={a.icon} size={13} color={on ? V2.ctaInk : V2.dim} />
            <Text style={[styles.segText, on && { color: V2.ctaInk }]}>{a.label}</Text>
            {a.soon ? <Text style={styles.soon}>soon</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

// ─────────────────────────── section label ───────────────────────────

export function V2Section({ children, right }: { children: string; right?: React.ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={V2_LABEL}>{children}</Text>
      <View style={styles.hair} />
      {right}
    </View>
  );
}

// ─────────────────────────── attachment tiles (chat + composer) ───────────────────────────

export type AttachOption =
  | 'camera'
  | 'photos'
  | 'video'
  | 'location'
  | 'from_log'
  | 'cheer'
  | 'challenge'
  | 'poll'
  | 'gif'
  | 'voice'
  | 'file'
  | 'afterglow';

export const ATTACH_OPTIONS: { key: AttachOption; label: string; icon: keyof typeof Ionicons.glyphMap; tint: string }[] = [
  { key: 'camera', label: 'Camera', icon: 'camera', tint: V2.ember },
  { key: 'photos', label: 'Photos', icon: 'images', tint: '#4f9bff' },
  { key: 'video', label: 'Video', icon: 'videocam', tint: '#ff5fa2' },
  { key: 'location', label: 'Location', icon: 'location', tint: '#4f9bff' },
  { key: 'from_log', label: 'From Log', icon: 'albums', tint: V2.legend },
  { key: 'cheer', label: 'Cheer', icon: 'flame', tint: V2.ember },
  { key: 'challenge', label: 'Challenge', icon: 'trophy', tint: V2.gold },
  { key: 'poll', label: 'Poll', icon: 'stats-chart', tint: '#7ad0ff' },
  { key: 'gif', label: 'GIF', icon: 'happy', tint: '#ffd166' },
  { key: 'voice', label: 'Voice', icon: 'mic', tint: '#ff8fc4' },
  { key: 'file', label: 'File', icon: 'document', tint: V2.dim },
  { key: 'afterglow', label: 'Afterglow clip', icon: 'moon', tint: '#b98bff' },
];

/**
 * 4-column grid of attachment tiles. `disabled` keys render dimmed with a "soon" tag. The Afterglow
 * tile only exists during nightlife hours (V4 §G): outside them it is left out, not dimmed.
 */
export function AttachGrid({
  onPick,
  options = ATTACH_OPTIONS,
  disabled = [],
}: {
  onPick: (key: AttachOption) => void;
  options?: typeof ATTACH_OPTIONS;
  disabled?: AttachOption[];
}) {
  const nightOpen = useAfterglowMode().status.open;
  const shown = nightOpen ? options : options.filter((o) => o.key !== 'afterglow');
  return (
    <View style={styles.grid}>
      {shown.map((o) => {
        const off = disabled.includes(o.key);
        return (
          <Pressable
            key={o.key}
            disabled={off}
            accessibilityRole="button"
            accessibilityLabel={off ? `${o.label}, coming soon` : o.label}
            onPress={() => onPick(o.key)}
            style={[styles.tile, off && { opacity: 0.38 }]}>
            <View style={[styles.tileIcon, { backgroundColor: `${o.tint}22`, borderColor: `${o.tint}55` }]}>
              <Ionicons name={o.icon} size={20} color={o.tint} />
            </View>
            <Text style={styles.tileText} numberOfLines={1}>
              {o.label}
            </Text>
            {off ? <Text style={styles.tileSoon}>soon</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  quiet: { color: V2.dim, fontSize: 12.5, marginVertical: 6 },
  chipRow: { gap: 8, paddingVertical: 4 },
  placeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: V2.card,
    maxWidth: 220,
  },
  dot: { width: 8, height: 8, borderRadius: 4, opacity: 0.55 },
  dotLive: { opacity: 1 },
  chipText: { color: V2.dim, fontSize: 13, fontWeight: '600' },
  chipCount: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  segment: {
    flexDirection: 'row',
    backgroundColor: V2.card,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 3,
    gap: 3,
  },
  segItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 999,
  },
  segOn: { backgroundColor: V2.ember },
  segText: { color: V2.dim, fontSize: 12.5, fontWeight: '700' },
  soon: { color: V2.dim, fontSize: 9, fontWeight: '800', textTransform: 'uppercase' },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 18, marginBottom: 8 },
  hair: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: V2.line },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  tile: { width: '25%', alignItems: 'center', gap: 6 },
  tileIcon: { width: 52, height: 52, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tileText: { color: V2.ink, fontSize: 11.5, fontWeight: '600' },
  tileSoon: { color: V2.dim, fontSize: 9, fontWeight: '800', textTransform: 'uppercase', marginTop: -4 },
});
