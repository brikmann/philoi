import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { EventCard, dayName } from '@/components/events/event-kit';
import { EmberCta } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { type ClubEventWithFit, fetchEventsWithFit, freeLabel, markEventSeen, syncEventCalendar } from '@/lib/api/events';
import { getShowFit } from '@/lib/calendar-prefs';
import { getErrorMessage } from '@/lib/errors';

// EVENTS · THIS WEEK (CORE-1 §A.2, mock 15). Tabs: Fits you / All / Going.
//
// "Fits you" groups the week by day under the free-time header ("THURSDAY · YOU'RE FREE 6:30–10PM")
// and drops events that clash. The fit comes from events-fit-for-me, matched against the member's
// OWN Google Calendar and returned only to them. No calendar (or "Show what fits" off) → the tab is
// the "Connect your calendar to see what fits" state; All and Going still work.
//
// Free. No Philoi+ anywhere on this screen.

type Tab = 'fits' | 'all' | 'going';
const TABS: { key: Tab; label: string }[] = [
  { key: 'fits', label: 'Fits you' },
  { key: 'all', label: 'All' },
  { key: 'going', label: 'Going' },
];

const FIT_ORDER = { fits: 0, tight: 1, clash: 2 } as const;

// Club events only exist with clubs on (CLUBS_ENABLED). With them off the drawer hides the row and
// any stray link or deep link lands on Home instead of an always-empty week.
export default function EventsRoute() {
  if (!CLUBS_ENABLED) return <Redirect href="/" />;
  return <EventsScreen />;
}

function EventsScreen() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('fits');
  const [events, setEvents] = useState<ClubEventWithFit[] | null>(null);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [showFit, setShowFitState] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const fitOn = await getShowFit();
      const result = await fetchEventsWithFit({ includeFit: fitOn });
      setShowFitState(fitOn);
      setCalendarConnected(result.calendarConnected);
      setEvents(result.events);
      setError(null);
      // Reach (0318: one row per viewer per event, rounded club-side). First 30 is plenty for a week.
      result.events.slice(0, 30).forEach((e) => markEventSeen(e.id, 'view'));
    } catch (e) {
      setError(getErrorMessage(e, 'Couldn’t load events.'));
      setEvents((prev) => prev ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      // A club may have moved something the member added to their Philoi calendar.
      void syncEventCalendar();
    }, [load])
  );

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const visible = useMemo(() => {
    const list = events ?? [];
    if (tab === 'going') return list.filter((e) => e.i_am_going);
    if (tab === 'fits') {
      return list
        .filter((e) => e.fit && e.fit.fit !== 'clash')
        .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || FIT_ORDER[a.fit!.fit] - FIT_ORDER[b.fit!.fit]);
    }
    return list;
  }, [events, tab]);

  const groups = useMemo(() => groupByDay(visible), [visible]);
  const open = (id: string) => router.push({ pathname: '/event/[id]', params: { id } });
  const fitUnavailable = tab === 'fits' && (!showFit || !calendarConnected);

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Events" subtitle="This week" />
      <View style={styles.tabs} accessibilityRole="tablist">
        {TABS.map((t) => {
          const on = t.key === tab;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={[styles.tab, on && styles.tabOn]}>
              <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={V2.ember} />}>
        {events === null ? (
          <ActivityIndicator color={V2.ember} style={styles.loader} />
        ) : fitUnavailable ? (
          <View style={styles.empty}>
            <Icon name="calendar" size={22} color="#4f9bff" />
            <Text style={styles.emptyTitle}>Connect your calendar to see what fits</Text>
            <Text style={styles.emptyText}>
              {showFit
                ? 'Philoi checks club events against your Google Calendar, only for you. Clubs never see it.'
                : '“Show what fits my week” is off. Turn it on in Google Calendar settings.'}
            </Text>
            <EmberCta label={showFit ? 'Connect Google Calendar' : 'Open settings'} onPress={() => router.push('/google-calendar')} style={styles.emptyCta} />
            <Pressable onPress={() => setTab('all')} accessibilityRole="button" hitSlop={6}>
              <Text style={styles.link}>See all events</Text>
            </Pressable>
          </View>
        ) : groups.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{tab === 'going' ? 'Nothing yet' : tab === 'fits' ? 'Nothing fits this week' : 'No events this week'}</Text>
            <Text style={styles.emptyText}>
              {tab === 'going'
                ? 'Events you’re going to show up here.'
                : tab === 'fits'
                  ? 'Everything this week clashes with your calendar. Check All for the full list.'
                  : 'We’ll show you what’s on as clubs post events.'}
            </Text>
          </View>
        ) : (
          groups.map((g) => (
            <View key={g.key} style={styles.group}>
              <Text style={styles.dayHeader}>{dayHeader(g.events, tab)}</Text>
              <View style={styles.list}>
                {g.events.map((e) => (
                  <EventCard key={e.id} event={e} onPress={() => open(e.id)} />
                ))}
              </View>
            </View>
          ))
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {calendarConnected && showFit && (events?.length ?? 0) > 0 ? (
          <View style={styles.privacy}>
            <Icon name="lock" size={13} color={V2.dim} />
            <Text style={styles.privacyText}>Matched against your Google Calendar, only for you. Clubs never see your calendar.</Text>
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

function groupByDay(list: ClubEventWithFit[]): { key: string; events: ClubEventWithFit[] }[] {
  const out: { key: string; events: ClubEventWithFit[] }[] = [];
  for (const e of list) {
    const d = new Date(e.starts_at);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const last = out[out.length - 1];
    if (last && last.key === key) last.events.push(e);
    else out.push({ key, events: [e] });
  }
  return out;
}

/** "THURSDAY · YOU'RE FREE 6:30–10PM" on Fits you; just the day elsewhere. */
function dayHeader(events: ClubEventWithFit[], tab: Tab): string {
  const day = dayName(new Date(events[0].starts_at)).toUpperCase();
  if (tab !== 'fits') return day;
  const first = events.find((e) => e.fit && e.fit.fit === 'fits') ?? events[0];
  if (!first.fit) return day;
  const free = freeLabel(first, first.fit);
  return `${day} · ${free.replace(/^Free/, 'YOU’RE FREE').toUpperCase()}`;
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: SPACE_GUTTER, paddingBottom: 10 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card },
  tabOn: { backgroundColor: V2.ember2, borderColor: V2.ember2 },
  tabText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ink },
  tabTextOn: { color: V2.onEmber },
  body: { paddingHorizontal: SPACE_GUTTER, paddingBottom: 40 },
  loader: { marginTop: 40 },
  group: { marginTop: 14 },
  dayHeader: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, marginBottom: 8 },
  list: { gap: 10 },
  empty: { alignItems: 'center', gap: 8, marginTop: 40, paddingHorizontal: 12 },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink, textAlign: 'center' },
  emptyText: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 18, color: V2.dim, textAlign: 'center' },
  emptyCta: { marginTop: 10, alignSelf: 'stretch' },
  link: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ember2, marginTop: 8 },
  error: { fontFamily: Fonts.body, fontSize: 12.5, color: V2.afterglow, textAlign: 'center', marginTop: 16 },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 20 },
  privacyText: { flex: 1, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, color: V2.dim },
});
