import { Image, StyleSheet, Text, View } from 'react-native';

import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';

// A round photo avatar with an initial fallback, plus an optional live ring (ember while locked in).
export function PersonAvatar({
  uri,
  name,
  size = 40,
  ring,
}: {
  uri: string | null | undefined;
  name: string;
  size?: number;
  /** Ring colour, e.g. V2.ember for "locked in now". */
  ring?: string | null;
}) {
  const initial = (name.trim()[0] ?? '?').toUpperCase();
  const inner = ring ? size - 6 : size;
  return (
    <View
      style={[
        styles.wrap,
        { width: size, height: size, borderRadius: size / 2 },
        ring ? { borderWidth: 2, borderColor: ring, padding: 1 } : null,
      ]}>
      {uri ? (
        <Image source={{ uri }} style={{ width: inner, height: inner, borderRadius: inner / 2 }} />
      ) : (
        <View style={[styles.fallback, { width: inner, height: inner, borderRadius: inner / 2 }]}>
          <Text style={[styles.initial, { fontSize: inner * 0.42 }]}>{initial}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  fallback: { backgroundColor: V2.cardSolid, borderWidth: 1, borderColor: V2.line, alignItems: 'center', justifyContent: 'center' },
  initial: { color: V2.ink, fontFamily: Fonts.black },
});
