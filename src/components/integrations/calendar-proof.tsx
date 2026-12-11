import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { DetailRow, DetailSection, dayTimeLabel } from '@/components/integrations/detail-kit';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { fetchEventsWithFit, type ClubEventWithFit } from '@/lib/api/events';
import { supabase } from '@/lib/supabase';

// "WHAT IT'S DOING FOR YOU" — Google Calendar (CORE-1 §E.21, mock 29). Every row is real data with a
// tap-through: events that fit this week (§A's events-fit-for-me), what's already in the Philoi
// calendar, and one real example of what the coach (Cindy) reads from the window (gcal-window, the
// member's own JWT — their own calendar only, shown only to them).
//
// The two event rows are club events and open /events, so they ride CLUBS_ENABLED: with clubs off
// only the Cindy row is drawn (and the events reads are skipped).

type CalEvent = { title: string; start: string; end: string; allDay: boolean; busy: boolean };

/** One honest example: a busy, timed item that repeats on the same weekday, else the next one. */
function cindyExample(events: CalEvent[]): string | null {
  const timed = events.filter((e) => e.busy && !e.allDay && e.title && e.title !== '(no title)');
  if (timed.length === 0) return null;
  const key = (e: CalEvent) => `${e.title}|${new Date(e.start).getDay()}`;
  const counts = new Map<string, number>();
  for (const e of timed) counts.set(key(e), (counts.get(key(e)) ?? 0) + 1);
  const repeat = timed.find((e) => (counts.get(key(e)) ?? 0) >= 2);
  const pick = repeat ?? timed[0];
  const end = new Date(pick.end);
  const endText = end.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const day = end.toLocaleDateString(undefined, { weekday: 'long' });
  return repeat ? `She knows ${pick.title} ends at ${endText} on ${day}s` : `She knows ${pick.title} ends at ${endText} ${day}`;
}

export function CalendarProof({ showFit }: { showFit: boolean }) {
  const router = useRouter();
  const [fits, setFits] = useState<ClubEventWithFit[] | null>(null);
  const [going, setGoing] = useState<ClubEventWithFit[] | null>(null);
  const [cindy, setCindy] = useState<string | null | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      if (CLUBS_ENABLED) {
        const now = new Date();
        fetchEventsWithFit({ includeFit: showFit })
          .then((r) => live && setFits(r.events.filter((e) => e.fit && e.fit.fit !== 'clash')))
          .catch(() => live && setFits([]));
        fetchEventsWithFit({ includeFit: false, from: now, to: new Date(now.getTime() + 30 * 86_400_000) })
          .then((r) => live && setGoing(r.events.filter((e) => e.i_am_going)))
          .catch(() => live && setGoing([]));
      }
      supabase.functions
        .invoke('gcal-window', { body: {} })
        .then(({ data }) => live && setCindy(data?.connected ? cindyExample((data.events ?? []) as CalEvent[]) : null))
        .catch(() => live && setCindy(null));
      return () => {
        live = false;
      };
    }, [showFit])
  );

  const fitSub = fits?.length
    ? fits
        .slice(0, 3)
        .map((e) => `${e.title} (${new Date(e.starts_at).toLocaleDateString(undefined, { weekday: 'short' })}${e.fit?.fit === 'tight' ? ', tight' : ''})`)
        .join(', ')
    : showFit
      ? 'Nothing fits yet. We’ll show you what fits as clubs post events.'
      : '“Show what fits my week” is off.';
  const next = going?.[0];

  return (
    <>
      <DetailSection>What it’s doing for you</DetailSection>
      {CLUBS_ENABLED ? (
        <>
          <DetailRow
            title={fits === null ? 'Checking this week…' : `${fits.length} club event${fits.length === 1 ? '' : 's'} fit this week`}
            sub={fits === null ? null : fitSub}
            tag={fits?.length ? 'See' : null}
            onPress={() => router.push('/events')}
          />
          <DetailRow
            title={going === null ? 'Checking…' : `Going: ${going.length} event${going.length === 1 ? '' : 's'} in your Philoi calendar`}
            sub={next ? `${next.title} · ${dayTimeLabel(next.starts_at)} · reminder 1h before` : going ? 'Tap Going on an event and it lands here.' : null}
            tag={next ? 'Open' : null}
            onPress={next ? () => router.push({ pathname: '/event/[id]', params: { id: next.id } }) : () => router.push('/events')}
          />
        </>
      ) : null}
      <DetailRow
        title="Cindy plans around your classes"
        sub={cindy === undefined ? 'Reading your week…' : (cindy ?? 'She’ll use your calendar as soon as there’s something on it.')}
        tag={cindy ? 'On' : null}
        onPress={() => router.push('/cindy')}
      />
    </>
  );
}
