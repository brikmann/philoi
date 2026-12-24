import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { NavGlyph } from '@/components/ui/nav-glyph';
import { useNotifications } from '@/hooks/use-notifications';
import { fetchUniversityShortNames } from '@/lib/api/groups';
import type { CampusPulse } from '@/lib/api/live26';

import { LIVE_GREEN, pulseLine, pulseParts, pulseServed } from './liveliness';
import { MAP_CHROME } from './map-style';

// The map's floating header (spec 21 §A.5, mock 2): ＋ (composer) · the campus short name ("Laurier")
// · notifications with an unread dot. It floats over the full-bleed map, under the status bar.
// Built here for now; swap for the SHELL agent's shared top bar once it lands.

let shortNames: Record<string, string> | null = null;

function useCampusShortName(university: string | null): string | null {
  const [names, setNames] = useState<Record<string, string> | null>(shortNames);
  useEffect(() => {
    if (names || !university) return;
    let alive = true;
    fetchUniversityShortNames()
      .then((n) => {
        shortNames = n;
        if (alive) setNames(n);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [names, university]);
  if (!university) return null;
  return names?.[university] ?? university;
}

export function MapHeader({ topInset, university }: { topInset: number; university: string | null }) {
  const router = useRouter();
  const { unread, refreshCount } = useNotifications();
  const campus = useCampusShortName(university);

  // Tabs stay mounted (frozen): refresh the dot on every focus, not just on mount.
  useFocusEffect(
    useCallback(() => {
      refreshCount();
    }, [refreshCount])
  );

  return (
    <View style={[styles.bar, { paddingTop: topInset }]} pointerEvents="box-none">
      <Pressable
        onPress={() => router.push('/compose')}
        style={styles.btn}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel="New post">
        <NavGlyph name="plus" size={20} color={MAP_CHROME.ink} />
      </Pressable>
      <View style={styles.titleWrap} pointerEvents="none">
        <Text style={styles.title} numberOfLines={1}>
          {campus ?? 'Map'}
        </Text>
      </View>
      <Pressable
        onPress={() => router.push('/notifications')}
        style={styles.btn}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}>
        <NavGlyph name="bell" size={19} color={MAP_CHROME.ink} />
        {unread > 0 ? <View style={styles.dot} /> : null}
      </Pressable>
    </View>
  );
}

/**
 * The campus pulse chip (27 §2, get_campus_pulse): "● 214 active · 61 locked in", or "Campus waking
 * up" under the server's 25 floor. Renders nothing when the server has no pulse (the header then
 * looks exactly as it did). Sits under the header row, centred; MapScreenV2 places it.
 */
export function MapPulseChip({ pulse }: { pulse: CampusPulse | null }) {
  if (!pulseServed(pulse)) return null;
  const awake = pulseParts(pulse) != null;
  const line = pulseLine(pulse);
  return (
    <View style={styles.pulseRow} pointerEvents="none">
      <View style={styles.pulseChip} accessible accessibilityRole="text" accessibilityLabel={`Campus right now: ${line}`}>
        <View style={[styles.pulseDot, !awake && styles.pulseDotQuiet]} />
        <Text style={styles.pulseText} numberOfLines={1}>
          {line}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pulseRow: { alignItems: 'center', marginBottom: 8 },
  pulseChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '86%',
    backgroundColor: MAP_CHROME.bg,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MAP_CHROME.border,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  pulseDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: LIVE_GREEN },
  pulseDotQuiet: { backgroundColor: MAP_CHROME.dim },
  pulseText: { color: MAP_CHROME.ink, fontSize: 12, fontWeight: '800', flexShrink: 1, fontVariant: ['tabular-nums'] },
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 6,
    zIndex: 10,
  },
  btn: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MAP_CHROME.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MAP_CHROME.border,
  },
  titleWrap: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: MAP_CHROME.bg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: MAP_CHROME.border,
    maxWidth: '55%',
  },
  title: { color: MAP_CHROME.ink, fontSize: 15, fontWeight: '800' },
  dot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#ff7a3d',
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
});
