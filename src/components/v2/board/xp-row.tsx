import { Pressable, StyleSheet, Text, View } from 'react-native';

import { WornRing } from '@/components/identity-v2/renderers';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import type { Loadout } from '@/lib/economy/loadout';
import type { PresenceRow } from '@/types/database';
import type { MetricLeaderboardRow } from '@/types/house';

import { PersonAvatar } from './person-avatar';

// One Board v2 row (LAUNCH_REDESIGN.html §3). The big tabular number on the right IS the row: XP,
// hours, or a fitness stat. The position on the left is only the place on this list. No tier, no
// division, no ladder. Who is in the middle (program · @handle underneath), with a live ember ring
// while they're locked in. The whole row opens their profile.

const PODIUM = [V2.gold, '#d9d4ea', '#e0a26b'];

export function XpRow({
  row,
  value,
  unitLabel,
  presence,
  loadout,
  onPress,
}: {
  row: MetricLeaderboardRow;
  /** Pre-formatted big number ("12,480" / "14h 20m"). */
  value: string;
  /** Small caption under the number ("XP", "LAST 30 DAYS"). */
  unitLabel?: string | null;
  presence?: PresenceRow;
  /** Their public loadout — board rows are a repeated surface, so the flare is REDUCED (FIX-J). */
  loadout?: Loadout;
  onPress: (row: MetricLeaderboardRow) => void;
}) {
  const podium = row.rank != null && row.rank <= 3 ? PODIUM[row.rank - 1] : null;
  const live = Boolean(presence?.locked_in);
  const sub = [row.program_abbrev, row.handle ? `@${row.handle}` : null].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={() => onPress(row)}
      accessibilityRole="button"
      accessibilityLabel={`${row.rank != null ? `Number ${row.rank}, ` : ''}${row.display_name}, ${value}${unitLabel ? ` ${unitLabel}` : ''}. Open profile`}
      style={({ pressed }) => [styles.row, row.is_me && styles.me, pressed && styles.pressed]}>
      <Text style={[styles.rank, podium ? { color: podium } : null]}>{row.rank ?? '–'}</Text>
      <WornRing loadout={loadout} size={40}>
        <PersonAvatar uri={row.avatar_url} name={row.display_name} size={40} ring={live ? V2.ember : podium} />
      </WornRing>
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
    marginBottom: 8,
    borderRadius: 16,
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
  },
  me: { borderColor: V2.ember, backgroundColor: 'rgba(255,122,47,0.10)' },
  pressed: { opacity: 0.8 },
  rank: { width: 28, textAlign: 'center', color: V2.dim, fontSize: 16, fontFamily: Fonts.black, fontVariant: ['tabular-nums'] },
  who: { flex: 1, minWidth: 0 },
  name: { color: V2.ink, fontSize: 14.5, fontFamily: Fonts.bodyBold },
  liveTag: { color: V2.ember2, fontSize: 11.5, fontFamily: Fonts.bodyBold },
  sub: { color: V2.dim, fontSize: 11.5, marginTop: 1, fontFamily: Fonts.body },
  valueCol: { alignItems: 'flex-end' },
  value: { color: V2.gold, fontSize: 20, fontFamily: Fonts.black, fontVariant: ['tabular-nums'] },
  unit: { color: V2.dim, fontSize: 9.5, fontFamily: Fonts.bodyBold, letterSpacing: 1, textTransform: 'uppercase' },
});
