import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

import { AFTERGLOW, useAfterglowStatus } from '@/components/log/afterglow-toggle';
import { feedCardImage } from '@/components/home/home-feed';
import { Fonts } from '@/constants/theme';
import { AFTERGLOW_WINDOW_LABEL } from '@/lib/afterglow';
import type { AgoraItem } from '@/types/database';

// AFTERGLOW, the section inside the Log (PHILOI_v2_DIRECTION §4/§6). The weekend-night strand of the
// feed in its own night palette (purple/pink/cyan — never the warm daytime ember). Tap → the reveal.
//
// It only ever shows posts their author put into Afterglow (`afterglow === true`) — consented faces
// only, so a night photo posted to the plain Log never ends up here by inference. Empty, it's a
// teaser with the window: never a fake count.

export function AfterglowSection({ items }: { items: AgoraItem[] }) {
  const router = useRouter();
  const status = useAfterglowStatus();
  const moments = items.filter((i) => i.afterglow === true);
  const thumbs = moments.map(feedCardImage).filter((u): u is string => Boolean(u)).slice(0, 4);

  const line =
    moments.length > 0
      ? `${moments.length} nightlife moment${moments.length === 1 ? '' : 's'}`
      : status.open
        ? 'Open now — post your night'
        : 'The weekend, after dark';

  return (
    <Pressable
      style={styles.card}
      onPress={() => router.push('/afterglow' as never)}
      accessibilityRole="button"
      accessibilityLabel={`Afterglow. ${line}. ${status.label}`}>
      {/* A native gradient, not an absolutely-filled <Svg width="100%">: the SVG measured 0×0 on the
          first layout pass inside the FlatList header and flashed the bare card (then a square,
          unclipped fill on Android) before it settled, which was the Afterglow glitch. */}
      <LinearGradient
        colors={['#160a34', '#2a1150', '#3a1a56']}
        locations={[0, 0.6, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={styles.moon}>
        <Ionicons name="moon" size={17} color={AFTERGLOW.purple} />
      </View>
      <View style={styles.text}>
        <Text style={styles.kicker}>Afterglow</Text>
        <Text style={styles.value} numberOfLines={1}>
          {line}
        </Text>
      </View>
      {thumbs.length > 0 ? (
        <View style={styles.thumbs}>
          {thumbs.map((uri, i) => (
            // Index-keyed: two moments can share a photo URL, and a duplicate key drops a thumb.
            <Image key={`${i}:${uri}`} source={{ uri }} style={[styles.thumb, { marginLeft: i === 0 ? 0 : -12, transform: [{ rotate: `${i % 2 ? 6 : -6}deg` }] }]} contentFit="cover" />
          ))}
        </View>
      ) : (
        <View style={[styles.lock, status.open && styles.lockOpen]}>
          <Text style={[styles.lockText, status.open && styles.lockTextOpen]}>
            {status.open ? status.label : AFTERGLOW_WINDOW_LABEL.replace(' · ', '\n')}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 14,
    marginBottom: 12,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,.35)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    backgroundColor: '#160a34',
  },
  moon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(185,139,255,.16)',
  },
  text: { flex: 1, gap: 1 },
  kicker: { fontFamily: Fonts.bodyExtraBold, fontSize: 10.5, letterSpacing: 1.2, textTransform: 'uppercase', color: AFTERGLOW.pink },
  value: { fontFamily: Fonts.bodyBold, fontSize: 14.5, color: '#f4f0ff' },
  thumbs: { flexDirection: 'row' },
  thumb: { width: 34, height: 42, borderRadius: 6, borderWidth: 1.5, borderColor: 'rgba(255,255,255,.5)' },
  lock: { borderRadius: 9, borderWidth: 1, borderColor: 'rgba(185,139,255,.35)', paddingVertical: 4, paddingHorizontal: 8 },
  lockOpen: { borderColor: AFTERGLOW.pink, backgroundColor: 'rgba(255,143,196,.12)' },
  lockText: { fontFamily: Fonts.bodyBold, fontSize: 10, lineHeight: 13, color: AFTERGLOW.dim, textAlign: 'right' },
  lockTextOpen: { color: AFTERGLOW.pink },
});
