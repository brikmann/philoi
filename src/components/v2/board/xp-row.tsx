import { Pressable, StyleSheet, Text, View } from 'react-native';

import { V2 } from '@/components/v2/tokens';
import type { PresenceRow } from '@/types/database';
import type { MetricLeaderboardRow } from '@/types/house';

import { PersonAvatar } from './person-avatar';

// One Board v2 row. XP-FIRST: the big tabular number on the right IS the row. Rank on the left,
// who in the middle (program · patron underneath), a live ember ring while they're locked in.

const PODIUM = [V2.gold, '#d9d4ea', '#e0a26b'];

export function XpRow({
  row,
  value,
  unitLabel,
  presence,
  onPressRow,
  onPressAvatar,
}: {
  row: MetricLeaderboardRow;
  /** Pre-formatted big number ("12,480" / "14h 20m"). */
  value: string;
  /** Small unit under the number ("XP"). */
  unitLabel?: string | null;
  presence?: PresenceRow;
  onPressRow: (row: MetricLeaderboardRow) => void;
  onPressAvatar: (row: MetricLeaderboardRow) => void;
}) {
  const podium = row.rank != null && row.rank <= 3 ? PODIUM[row.rank - 1] : null;
  const live = Boolean(presence?.locked_in);
  const sub = [row.program_abbrev, row.handle ? `@${row.handle}` : null].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={() => onPressRow(row)}
      accessibilityRole="button"
      accessibilityLabel={`${row.rank != null ? `Rank ${row.rank}, ` : 'Not ranked yet, '}${row.display_name}, ${value}${unitLabel ? ` ${unitLabel}` : ''}`}
      style={[styles.row, row.is_me && styles.me]}>
      <Text style={[styles.rank, podium ? { color: podium } : null]}>{row.rank ?? '—'}</Text>
      <Pressable onPress={() => onPressAvatar(row)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${row.display_name}'s profile`}>
        <PersonAvatar uri={row.avatar_url} name={row.display_name} size={40} ring={live ? V2.ember : podium} />
      </Pressable>
      <View style={styles.who}>
        <Text style={styles.name} numberOfLines={1}>
          {row.is_me ? 'You' : row.display_name}
          {live ? <Text style={styles.liveTag}>  · locked in</Text> : null}
        </Text>
        {sub ? (
          <Text style={styles.sub} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      <View style={styles.valueCol}>
        <Text style={[styles.value, row.rank == null && { color: V2.dim }]} numberOfLines={1}>
          {value}
        </Text>
        {unitLabel ? <Text style={styles.unit}>{unitLabel}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginHorizontal: 16,
    marginBottom: 6,
    borderRadius: 16,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
  },
  me: { borderColor: V2.ember, backgroundColor: 'rgba(255,122,47,0.10)' },
  rank: { width: 28, textAlign: 'center', color: V2.dim, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  who: { flex: 1, minWidth: 0 },
  name: { color: V2.ink, fontSize: 14.5, fontWeight: '700' },
  liveTag: { color: V2.ember2, fontSize: 11.5, fontWeight: '700' },
  sub: { color: V2.dim, fontSize: 11.5, marginTop: 1 },
  valueCol: { alignItems: 'flex-end' },
  value: { color: V2.gold, fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  unit: { color: V2.dim, fontSize: 9.5, fontWeight: '800', letterSpacing: 1 },
});
