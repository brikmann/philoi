import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { FACULTY_LABEL, FIT_COLOR, dayName } from '@/components/events/event-kit';
import { EmberCta, GhostButton } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import {
  type ClubEventWithFit,
  type EventFit,
  type JoinResult,
  eventEnd,
  eventPlace,
  fetchEventWithFit,
  formatRange,
  formatTime,
  freeLabel,
  joinAndAddToCalendar,
  leaveEvent,
  markEventSeen,
  openCalendarHandoff,
  setGoing,
  syncEventCalendar,
} from '@/lib/api/events';
import { getShowFit } from '@/lib/calendar-prefs';
import { getErrorMessage } from '@/lib/errors';

// EVENT DETAIL (CORE-1 §A.3 + §A.6, mocks 16–17). Also the target of the 'club_event_moved' push
// (0318 routes it to /event/[id]).
//
//   not going → fit card + "Going + add to calendar" (primary) / "Just going" (secondary)
//   just joined → the confirmation (mock 17): "Added to Google Calendar" with Open in calendar + Undo,
//                 or "Opened in Calendar" for the hand-off, which has no undo and no auto-update
//   going → "You're going", how the calendar side stands, and "Not going"
//
// Nothing RSVPs without one of those taps. The fit card is built from the member's OWN calendar and
// is never shown to anyone else; clubs only ever get a rounded going count.

type Confirm = { result: JoinResult } | null;

// Behind CLUBS_ENABLED, like /events: no clubs, no club events to open.
export default function EventDetailRoute() {
  if (!CLUBS_ENABLED) return <Redirect href="/" />;
  return <EventDetailScreen />;
}

function EventDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [event, setEvent] = useState<ClubEventWithFit | null | undefined>(undefined);
  const [busy, setBusy] = useState<'add' | 'just' | 'leave' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  /** Whether Philoi is keeping a Google copy of this event up to date for them. */
  const [linked, setLinked] = useState<boolean | null>(null);

  useEffect(() => {
    if (!id) return;
    let live = true;
    markEventSeen(id, 'tap');
    (async () => {
      try {
        const { event: e } = await fetchEventWithFit(id, await getShowFit());
        if (!live) return;
        setEvent(e);
        if (e?.i_am_going) {
          // The moved-push lands here: bring their Philoi-calendar copy up to date first.
          const s = await syncEventCalendar(id);
          if (live) setLinked(s.linked);
        }
      } catch (err) {
        if (live) {
          setEvent(null);
          setError(getErrorMessage(err, 'Couldn’t load this event.'));
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [id]);

  if (event === undefined) {
    return (
      <Screen padded={false} edges={['top']}>
        <SpaceHeader title="Event" />
        <ActivityIndicator color={V2.ember} style={styles.loader} />
      </Screen>
    );
  }
  if (event === null) {
    return (
      <Screen padded={false} edges={['top']}>
        <SpaceHeader title="Event" />
        <View style={styles.gone}>
          <Text style={styles.goneTitle}>This event isn’t available</Text>
          <Text style={styles.goneText}>{error ?? 'It may have ended, been cancelled, or be for a different campus.'}</Text>
          <GhostButton label="See this week’s events" onPress={() => router.replace('/events')} />
        </View>
      </Screen>
    );
  }

  const start = new Date(event.starts_at);
  const end = eventEnd(event);
  const place = eventPlace(event);

  async function addToCalendar() {
    if (!event) return;
    setBusy('add');
    setError(null);
    try {
      const result = await joinAndAddToCalendar(event);
      setEvent({ ...event, i_am_going: true, going_count: result.goingCount });
      setLinked(result.mode === 'google');
      setConfirm({ result });
    } catch (e) {
      setError(getErrorMessage(e, 'Couldn’t RSVP. Try again in a moment.'));
    } finally {
      setBusy(null);
    }
  }

  async function justGoing() {
    if (!event) return;
    setBusy('just');
    setError(null);
    try {
      const goingCount = await setGoing(event.id, true);
      setEvent({ ...event, i_am_going: true, going_count: goingCount });
      setLinked(false);
    } catch (e) {
      setError(getErrorMessage(e, 'Couldn’t RSVP. Try again in a moment.'));
    } finally {
      setBusy(null);
    }
  }

  async function notGoing() {
    if (!event) return;
    setBusy('leave');
    setError(null);
    try {
      const { goingCount } = await leaveEvent(event.id);
      setEvent({ ...event, i_am_going: false, going_count: goingCount });
      setConfirm(null);
      setLinked(null);
    } catch (e) {
      setError(getErrorMessage(e, 'Couldn’t undo. Try again in a moment.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title={event.club_name} subtitle={event.club_verified ? 'Verified club' : undefined} />
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title}>{event.title}</Text>
        <Text style={styles.when}>
          {start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · {formatRange(start, end)}
          {place ? ` · ${place}` : ''}
        </Text>

        {event.fit ? <FitCard event={event} fit={event.fit} /> : null}

        {event.blurb ? <Text style={styles.blurb}>{event.blurb}</Text> : null}

        <Text style={styles.count}>
          {event.going_count} going{event.friends_going > 0 ? ` · ${event.friends_going} friend${event.friends_going === 1 ? '' : 's'}` : ''}
        </Text>
        {event.shown_for_faculty ? (
          <Text style={styles.faculty}>
            Shown to you because you’re in {FACULTY_LABEL[event.shown_for_faculty] ?? event.shown_for_faculty}.
          </Text>
        ) : null}

        {confirm ? (
          <Confirmation
            event={event}
            result={confirm.result}
            busy={busy === 'leave'}
            onUndo={() => void notGoing()}
            onOpen={() => {
              if (confirm.result.mode === 'google') void Linking.openURL(confirm.result.htmlLink ?? 'https://calendar.google.com/calendar/r');
              else void openCalendarHandoff(event);
            }}
            onDone={() => setConfirm(null)}
          />
        ) : event.i_am_going ? (
          <View style={styles.goingPanel}>
            <View style={styles.goingHead}>
              <Icon name="check" size={16} color={V2.ember2} />
              <Text style={styles.goingTitle}>You’re going</Text>
            </View>
            {linked ? (
              <Text style={styles.sub}>In your “Philoi” Google calendar. Philoi keeps it up to date if the time changes.</Text>
            ) : (
              <>
                <Text style={styles.sub}>If you added it to a calendar yourself and the club moves it, update it here.</Text>
                <GhostButton label="Update my calendar" onPress={() => void openCalendarHandoff(event)} disabled={busy !== null} />
              </>
            )}
            <GhostButton label={busy === 'leave' ? 'Leaving…' : 'Not going'} onPress={() => void notGoing()} disabled={busy !== null} />
          </View>
        ) : (
          <View style={styles.actions}>
            <EmberCta label="Going + add to calendar" onPress={() => void addToCalendar()} loading={busy === 'add'} disabled={busy !== null} />
            <GhostButton label={busy === 'just' ? 'Saving…' : 'Just going'} onPress={() => void justGoing()} disabled={busy !== null} />
          </View>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>
    </Screen>
  );
}

/** Mock 16's fit card: green fits / yellow tight / pink clash, explained from their own schedule. */
function FitCard({ event, fit }: { event: ClubEventWithFit; fit: EventFit }) {
  const color = FIT_COLOR[fit.fit];
  const day = dayName(new Date(event.starts_at));
  const head = fit.fit === 'fits' ? `Fits your ${day}` : fit.fit === 'tight' ? `Tight on ${day}` : `Clashes on ${day}`;
  const lines: string[] = [];
  if (fit.fit === 'clash') {
    lines.push(fit.clash_title ? `Overlaps your ${fit.clash_title}.` : 'Overlaps something in your calendar.');
  } else {
    lines.push(`${freeLabel(event, fit)}.`);
    if (fit.prev_title && fit.prev_end) lines.push(`Your ${fit.prev_title} ends at ${clock(fit.prev_end)}.`);
    if (fit.next_title && fit.next_start && fit.fit === 'tight' && (fit.gap_after_min ?? 99) < 15) {
      lines.push(`Your ${fit.next_title} starts at ${clock(fit.next_start)}.`);
    }
  }
  return (
    <View style={[styles.fitCard, { borderColor: `${color}66`, backgroundColor: `${color}14` }]}>
      <Text style={[styles.fitHead, { color }]}>{head}</Text>
      <Text style={styles.fitBody}>{lines.join(' ')}</Text>
      <Text style={styles.fitNote}>Only you can see this.</Text>
    </View>
  );
}

function clock(iso: string): string {
  const d = new Date(iso);
  return `${formatTime(d)}${d.getHours() < 12 ? 'am' : 'pm'}`;
}

/** Mock 17. Undo only when Philoi wrote the event itself (connected mode). */
function Confirmation({
  event,
  result,
  busy,
  onUndo,
  onOpen,
  onDone,
}: {
  event: ClubEventWithFit;
  result: JoinResult;
  busy: boolean;
  onUndo: () => void;
  onOpen: () => void;
  onDone: () => void;
}) {
  const start = new Date(event.starts_at);
  const place = eventPlace(event);
  const google = result.mode === 'google';
  return (
    <View style={styles.confirm} accessibilityLiveRegion="polite">
      <Text style={styles.confirmTitle}>You’re going</Text>
      <Text style={styles.sub}>
        {event.title} · {start.toLocaleDateString(undefined, { weekday: 'short' })} {clock(event.starts_at)}
      </Text>
      <View style={styles.confirmRow}>
        <Icon name="calendar" size={16} color="#4f9bff" />
        <Text style={styles.confirmLine}>{google ? 'Added to Google Calendar' : 'Opened in Calendar'}</Text>
      </View>
      <Text style={styles.sub}>
        {google
          ? `Reminder 1 hour before · includes ${place ? `the ${place} location` : 'the details'} and a link back to the event.`
          : 'Philoi can’t undo or update this copy. If the club changes the time, you’ll get a push to update it.'}
      </Text>
      <View style={styles.confirmActions}>
        <Pressable onPress={onOpen} accessibilityRole="button" style={styles.confirmBtn}>
          <Text style={styles.confirmBtnText}>{google ? 'Open in calendar' : 'Open again'}</Text>
        </Pressable>
        {google ? (
          <Pressable onPress={onUndo} disabled={busy} accessibilityRole="button" style={styles.confirmBtn}>
            {busy ? <ActivityIndicator color={V2.ink} size="small" /> : <Text style={styles.confirmBtnText}>Undo</Text>}
          </Pressable>
        ) : (
          <Pressable onPress={onDone} accessibilityRole="button" style={styles.confirmBtn}>
            <Text style={styles.confirmBtnText}>Done</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 40 },
  body: { paddingHorizontal: SPACE_GUTTER, paddingBottom: 48, paddingTop: 6 },
  title: { fontFamily: Fonts.bodyBold, fontSize: 24, lineHeight: 30, color: V2.ink },
  when: { fontFamily: Fonts.body, fontSize: 13.5, color: V2.dim, marginTop: 6 },
  fitCard: { marginTop: 16, padding: 14, borderRadius: 18, borderWidth: 1, gap: 4 },
  fitHead: { fontFamily: Fonts.bodyBold, fontSize: 14.5 },
  fitBody: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 18, color: V2.ink },
  fitNote: { fontFamily: Fonts.body, fontSize: 11, color: V2.dim, marginTop: 2 },
  blurb: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, color: V2.ink, marginTop: 16 },
  count: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ink, marginTop: 16 },
  faculty: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim, marginTop: 4 },
  actions: { marginTop: 22, gap: 4 },
  goingPanel: { marginTop: 22, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card, gap: 6 },
  goingHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  goingTitle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink },
  sub: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 17, color: V2.dim },
  confirm: { marginTop: 22, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: `${V2.ember2}55`, backgroundColor: V2.card, gap: 6 },
  confirmTitle: { fontFamily: Fonts.bodyBold, fontSize: 18, color: V2.ink },
  confirmRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  confirmLine: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: V2.ink },
  confirmActions: { flexDirection: 'row', gap: 10, marginTop: 10 },
  confirmBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 11,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
  },
  confirmBtnText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  error: { fontFamily: Fonts.body, fontSize: 12.5, color: V2.afterglow, textAlign: 'center', marginTop: 14 },
  gone: { alignItems: 'center', gap: 8, marginTop: 48, paddingHorizontal: SPACE_GUTTER },
  goneTitle: { fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink },
  goneText: { fontFamily: Fonts.body, fontSize: 13, color: V2.dim, textAlign: 'center' },
});
