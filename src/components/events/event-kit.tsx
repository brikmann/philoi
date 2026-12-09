import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/identity-v2/tokens';
import { Fonts } from '@/constants/theme';
import { type ClubEventWithFit, type EventFit, eventEnd, eventPlace, fitTag, formatRange } from '@/lib/api/events';

// Shared bits of the CORE-1 §A event screens (mocks 15–17): the fit colours, the event card, the
// faculty labels. v2 dark styling from identity-v2/tokens.

/** The fit card / tag colours: green fits, yellow tight, pink clash (CORE-1 §A.3). */
export const FIT_COLOR: Record<EventFit['fit'], string> = {
  fits: '#5ee0a0',
  tight: V2.gold,
  clash: V2.afterglow,
};

/** 0317's faculty keys, for "Shown to you because you're in Science". */
export const FACULTY_LABEL: Record<string, string> = {
  'business-econ': 'Business & Economics',
  science: 'Science',
  arts: 'Arts',
  music: 'Music',
  'human-social-sci': 'Human & Social Sciences',
  'social-work': 'Social Work',
  education: 'Education',
  'liberal-arts': 'Liberal Arts',
};

export function dayName(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

export function shortDay(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'short' });
}

export function EventCard({ event, onPress }: { event: ClubEventWithFit; onPress: () => void }) {
  const start = new Date(event.starts_at);
  const place = eventPlace(event);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${event.title}, ${event.club_name}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.flex}>
        <Text style={styles.title} numberOfLines={2}>
          {event.title}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {event.club_name} · {shortDay(start)} {formatRange(start, event.ends_at ? eventEnd(event) : null)}
        </Text>
        {place ? (
          <View style={styles.placeRow}>
            <Icon name="pin" size={12} color={V2.dim} />
            <Text style={styles.meta} numberOfLines={1}>
              {place}
            </Text>
          </View>
        ) : null}
        {event.fit ? (
          <View style={styles.tagRow}>
            <View style={[styles.dot, { backgroundColor: FIT_COLOR[event.fit.fit] }]} />
            <Text style={[styles.tag, { color: FIT_COLOR[event.fit.fit] }]} numberOfLines={1}>
              {fitTag(event.fit)}
            </Text>
          </View>
        ) : null}
      </View>
      {event.i_am_going ? (
        <View style={styles.going}>
          <Icon name="check" size={11} color={V2.onEmber} />
          <Text style={styles.goingText}>Going</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  pressed: { opacity: 0.85 },
  title: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink },
  meta: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim, marginTop: 3 },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  tag: { fontFamily: Fonts.bodySemiBold, fontSize: 12, flexShrink: 1 },
  going: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: V2.ember2,
  },
  goingText: { fontFamily: Fonts.bodyBold, fontSize: 11, color: V2.onEmber },
});
