import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { V2, V2_LABEL } from '@/components/v2/tokens';
import { useAppActive } from '@/hooks/use-motion-active';
import { fetchPeopleActiveNow, type PeopleActiveNow } from '@/lib/api/home';

import { PersonAvatar } from './person-avatar';

// "LOCKED IN RIGHT NOW" — the Board's live strip. It reads the SAME signal the Log's live rail and
// home strip read (get_people_active_now, 0290: friends who are locked in, honouring each person's
// hide-what-I'm-doing setting). No second liveness source. Polled while focused + foregrounded.
// With nobody out it draws one quiet line, never an empty row of circles.

const POLL_MS = 45_000;

export function LiveStrip({ onPressPerson }: { onPressPerson: (userId: string) => void }) {
  const [active, setActive] = useState<PeopleActiveNow | null>(null);
  const appActive = useAppActive();

  useFocusEffect(
    useCallback(() => {
      if (!appActive) return;
      let alive = true;
      const load = () =>
        fetchPeopleActiveNow()
          .then((a) => {
            if (alive) setActive(a);
          })
          .catch(() => {});
      load();
      const t = setInterval(load, POLL_MS);
      return () => {
        alive = false;
        clearInterval(t);
      };
    }, [appActive])
  );

  const people = active?.sample ?? [];
  const extra = Math.max(0, (active?.count ?? 0) - people.length);

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <View style={[styles.pulse, people.length > 0 && styles.pulseOn]} />
        <Text style={V2_LABEL}>Locked in right now</Text>
        {active && active.count > 0 ? <Text style={styles.count}>{active.count}</Text> : null}
      </View>
      {people.length === 0 ? (
        <Text style={styles.quiet}>Quiet right now. Be the first to light it.</Text>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          {people.map((p) => (
            <Pressable
              key={p.userId}
              onPress={() => onPressPerson(p.userId)}
              accessibilityRole="button"
              accessibilityLabel={`${p.name}${p.what ? `, ${p.what}` : ''}, locked in`}
              style={styles.person}>
              <PersonAvatar uri={p.avatarUrl} name={p.name} size={46} ring={V2.ember} />
              <Text style={styles.name} numberOfLines={1}>
                {p.name.split(' ')[0]}
              </Text>
              {p.what ? (
                <Text style={styles.what} numberOfLines={1}>
                  {p.what}
                </Text>
              ) : null}
            </Pressable>
          ))}
          {extra > 0 ? (
            <View style={styles.person}>
              <View style={styles.more}>
                <Text style={styles.moreText}>+{extra}</Text>
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  pulse: { width: 8, height: 8, borderRadius: 4, backgroundColor: V2.dim },
  pulseOn: { backgroundColor: V2.ember, shadowColor: V2.ember, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } },
  count: { color: V2.ember2, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  quiet: { color: V2.dim, fontSize: 13 },
  row: { gap: 12 },
  person: { width: 58, alignItems: 'center', gap: 3 },
  name: { color: V2.ink, fontSize: 11.5, fontWeight: '700' },
  what: { color: V2.dim, fontSize: 10 },
  more: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: { color: V2.dim, fontSize: 13, fontWeight: '800' },
});
