import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import { V2, V2_CATEGORY, type PlaceCategory } from '@/components/v2/tokens';

// A shared live spot in a chat (10 · the (+) picker's "Location").
//
// Sent as PLAIN TEXT — "📍 At the Library" — on purpose. No chat table has a place column, and a
// text body is what every installed build (and every server, with or without 0284) already stores
// and renders. A v2 bubble recognises the exact prefix and draws a card; an old build shows the
// sentence, which reads fine on its own. Venue-level only: the body never carries coordinates.

const PREFIX = '📍 At ';
const LOCATION_RE = /^📍 At (.{1,60})$/u;

export function sharedLocationBody(placeName: string): string {
  return `${PREFIX}${placeName.trim().slice(0, 60)}`;
}

/** The place name when `body` is a shared-location message, else null. */
export function parseSharedLocation(body: string | null | undefined): string | null {
  const m = LOCATION_RE.exec((body ?? '').trim());
  return m ? m[1] : null;
}

export function SharedLocationCard({
  placeName,
  category,
  own,
}: {
  placeName: string;
  category?: PlaceCategory | null;
  own?: boolean;
}) {
  const tint = category ? V2_CATEGORY[category] : V2.ember2;
  return (
    <View
      style={[styles.card, own && styles.cardOwn]}
      accessibilityRole="text"
      accessibilityLabel={`Shared a location: ${placeName}`}>
      <View style={[styles.pin, { backgroundColor: `${tint}26`, borderColor: `${tint}66` }]}>
        <Ionicons name="location" size={18} color={tint} />
      </View>
      <View style={styles.text}>
        <Text style={styles.kicker}>Live spot</Text>
        <Text style={styles.name} numberOfLines={1}>
          {placeName}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    paddingRight: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
    minWidth: 180,
    maxWidth: 260,
  },
  cardOwn: { borderColor: 'rgba(255,122,47,0.45)' },
  pin: { width: 38, height: 38, borderRadius: 11, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  text: { flexShrink: 1 },
  kicker: { color: V2.dim, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase' },
  name: { color: V2.ink, fontSize: 14.5, fontWeight: '700', marginTop: 1 },
});
