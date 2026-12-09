import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { onboardingStyles as os } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { fetchClubEventReach, fetchClubEvents, type ClubEventReach, type ClubEventRow } from '@/lib/api/club-event-admin';
import type { MyClub } from '@/lib/api/clubs';
import { facultyLabel } from '@/lib/api/places-faculty';

import { CLUB, ClubCta } from './club-kit';

// The club dashboard's Events section (CORE-1 §C mock 14, "After it runs"). Each of the club's events
// with its audience and its reach from club_post_reach: views / taps / going, each ROUNDED to the
// nearest 5 and blank below 20. There is no list of who, anywhere — the server has none to give.

const SHOWN = 10;

function whenLabel(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const m = d.getMinutes();
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${twelve}${
    m ? `:${String(m).padStart(2, '0')}` : ''
  }${h < 12 ? 'am' : 'pm'}`;
}

function audienceLabel(f: string[] | null): string {
  if (!f || f.length === 0) return 'Everyone';
  return f.map((k) => facultyLabel(k) ?? k).join(', ');
}

export function ClubEventsPanel({ club }: { club: MyClub }) {
  const router = useRouter();
  const [rows, setRows] = useState<{ event: ClubEventRow; reach: ClubEventReach | null; ran: boolean }[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      (async () => {
        const events = (await fetchClubEvents(club.id, SHOWN).catch(() => [])).filter((e) => e.status === 'published');
        const reach = await Promise.all(events.map((e) => fetchClubEventReach(e.id)));
        const at = Date.now();
        if (live) {
          setRows(events.map((event, i) => ({ event, reach: reach[i], ran: new Date(event.ends_at ?? event.starts_at).getTime() < at })));
        }
      })();
      return () => {
        live = false;
      };
    }, [club.id])
  );

  const compose = () => router.push('/club/broadcast' as never);

  if (rows && rows.length > 0) {
    return (
      <View style={styles.list}>
        {rows.map(({ event: e, reach, ran }) => {
          const anyReach = reach && (reach.views != null || reach.taps != null || reach.going != null);
          return (
            <View key={e.id} style={os.card}>
              <Text style={styles.title} numberOfLines={2}>
                {e.title}
              </Text>
              <Text style={os.note}>
                {whenLabel(e.starts_at)} · {audienceLabel(e.audience_faculties)}
              </Text>
              <Text style={styles.reachLabel}>{ran ? 'AFTER IT RAN' : 'SO FAR'}</Text>
              {anyReach ? (
                <View style={styles.reach}>
                  <Stat value={reach.views} label="saw it" />
                  <Stat value={reach.taps} label="tapped" />
                  <Stat value={reach.going} label="going" />
                </View>
              ) : (
                <Text style={os.note}>Numbers show once 20 or more students have seen it, rounded to the nearest 5.</Text>
              )}
            </View>
          );
        })}
        <ClubCta label="Broadcast an event" onPress={compose} />
      </View>
    );
  }

  return (
    <View style={[os.card, styles.empty]}>
      <Icon name="megaphone" size={22} color={CLUB.accent} />
      <Text style={styles.emptyTitle}>No events yet</Text>
      <Text style={[os.note, styles.center]}>
        {club.status === 'verified'
          ? 'Broadcast an event and it lights up its place on the campus map.'
          : 'Draft your first event now. It goes out to campus once the club is confirmed.'}
      </Text>
      <ClubCta label="Broadcast an event" onPress={compose} style={styles.emptyCta} />
    </View>
  );
}

function Stat({ value, label }: { value: number | null; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value != null ? `~${value.toLocaleString()}` : '<20'}</Text>
      <Text style={os.note}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  title: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink, marginBottom: 2 },
  reachLabel: { fontFamily: Fonts.black, fontSize: 10, letterSpacing: 1, color: V2.dim, marginTop: 12, marginBottom: 6 },
  reach: { flexDirection: 'row' },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontFamily: Fonts.black, fontSize: 18, color: CLUB.accent },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 22 },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink },
  center: { textAlign: 'center' },
  emptyCta: { alignSelf: 'stretch', marginTop: 12 },
});
