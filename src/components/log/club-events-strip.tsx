import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ClubLogo } from '@/components/clubs/club-kit';
import { FacultyWhyLine } from '@/components/faculty/faculty-why';
import { V2 } from '@/components/identity-v2/tokens';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { fetchUpcomingClubEvents, markClubEventSeen, type FeedClubEvent } from '@/lib/api/places-faculty';

// CLUB EVENTS IN THE LOG (CORE-1 §C mock 11, over 0318's club_events_upcoming). The Log itself stays
// chronological with nothing injected into it (0280); club events sit ABOVE it as their own labelled
// row, "From clubs this week", so they never pose as a friend's post. A faculty-targeted event carries
// "Shown to you because you're in {Faculty} ›" (FacultyWhyLine), which explains itself and offers the
// one-tap opt-out. Which events show is decided on the server (can_see_club_event: campus, verified
// club, faculty match and the viewer's opt-out) — this only draws them.
//
// Behind CLUBS_ENABLED (no clubs, no club events). Renders nothing when there are none.

const MAX = 8;

function whenLabel(startsAt: string): string {
  const d = new Date(startsAt);
  const day = d.toLocaleDateString(undefined, { weekday: 'short' });
  const h = d.getHours();
  const m = d.getMinutes();
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${day} ${twelve}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

export function ClubEventsStrip() {
  const [events, setEvents] = useState<FeedClubEvent[]>([]);

  const load = useCallback(() => {
    if (!CLUBS_ENABLED) return;
    fetchUpcomingClubEvents()
      .then((rows) => setEvents(rows.slice(0, MAX)))
      .catch(() => {});
  }, []);

  useFocusEffect(load);

  if (!CLUBS_ENABLED || events.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>FROM CLUBS THIS WEEK</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {events.map((e) => (
          // Opting out drops every faculty-targeted card at once, without waiting for a refetch.
          <ClubEventCard
            key={e.id}
            event={e}
            onFacultyHidden={() => setEvents((prev) => prev.filter((x) => !x.shown_for_faculty))}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function ClubEventCard({ event: e, onFacultyHidden }: { event: FeedClubEvent; onFacultyHidden: () => void }) {
  const router = useRouter();
  useEffect(() => {
    markClubEventSeen(e.id, 'view');
  }, [e.id]);

  const where = e.place_name ?? e.location_text;
  return (
    <Pressable
      onPress={() => {
        markClubEventSeen(e.id, 'tap');
        router.push(`/event/${e.id}` as Href);
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${e.title}, ${e.club_name}, ${whenLabel(e.starts_at)}${where ? `, ${where}` : ''}`}>
      <View style={styles.head}>
        <ClubLogo name={e.club_name} uri={e.club_logo_url} size={30} />
        <View style={styles.flex}>
          <Text style={styles.club} numberOfLines={1}>
            {e.club_name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            Event · {whenLabel(e.starts_at)}
            {where ? ` · ${where}` : ''}
          </Text>
        </View>
      </View>
      <Text style={styles.title} numberOfLines={2}>
        {e.title}
      </Text>
      {e.going_count > 0 ? (
        <Text style={styles.going}>
          {e.going_count} going{e.friends_going > 0 ? ` · ${e.friends_going} ${e.friends_going === 1 ? 'friend' : 'friends'}` : ''}
        </Text>
      ) : null}
      <FacultyWhyLine facultyKey={e.shown_for_faculty} onHidden={onFacultyHidden} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 4, paddingBottom: 14 },
  label: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, paddingHorizontal: 16, marginBottom: 8 },
  row: { gap: 10, paddingHorizontal: 16 },
  card: {
    width: 264,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: 16,
    padding: 12,
  },
  pressed: { opacity: 0.85 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  club: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  meta: { fontFamily: Fonts.body, fontSize: 11.5, color: V2.dim, marginTop: 1 },
  title: { fontFamily: Fonts.black, fontSize: 14.5, color: V2.ink, marginTop: 9 },
  going: { fontFamily: Fonts.body, fontSize: 11.5, color: V2.dim, marginTop: 4 },
});
