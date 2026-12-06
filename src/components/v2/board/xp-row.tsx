import { Pressable, StyleSheet, Text, View } from 'react-native';

import { WornRing } from '@/components/identity-v2/renderers';
import { V2 } from '@/components/v2/tokens';
import { Colors, Fonts } from '@/constants/theme';
import type { Loadout } from '@/lib/economy/loadout';
import type { PresenceRow } from '@/types/database';
import type { MetricLeaderboardRow } from '@/types/house';

import { PersonAvatar } from './person-avatar';

// One Board row (LAUNCH_REDESIGN_v2.html "2 BOARD", mock .r): place · avatar · name over program ·
// the number ("1,240 XP" / "14h 20m"). PURE XP: the place is only where you sit on this list, so
// it is one flat colour (no podium), and there is no tier, division or rank name anywhere. A live
// ember ring while they're locked in. The whole row opens their profile.

const AVATAR = 32;

export function XpRow({
  row,
  value,
  presence,
  loadout,
  onPress,
}: {
  row: MetricLeaderboardRow;
  /** Pre-formatted number with its unit ("1,240 XP" / "14h 20m"). */
  value: string;
  presence?: PresenceRow;
  /** Their public loadout — board rows are a repeated surface, so the flare is REDUCED (FIX-J). */
  loadout?: Loadout;
  onPress: (row: MetricLeaderboardRow) => void;
}) {
  const live = Boolean(presence?.locked_in);

  return (
    <Pressable
      onPress={() => onPress(row)}
      accessibilityRole="button"
      accessibilityLabel={`${row.rank != null ? `Number ${row.rank}, ` : ''}${row.display_name}, ${value}. Open profile`}
      style={({ pressed }) => [styles.row, row.is_me && styles.me, pressed && styles.pressed]}>
      <Text style={styles.rank}>{row.rank ?? '–'}</Text>
      <WornRing loadout={loadout} size={AVATAR}>
        <PersonAvatar uri={row.avatar_url} name={row.display_name} size={AVATAR} ring={live ? V2.ember : null} />
      </WornRing>
      <View style={styles.who}>
        <Text style={styles.name} numberOfLines={1}>
          {row.is_me ? 'You' : row.display_name}
          {live ? <Text style={styles.liveTag}>  · locked in</Text> : null}
        </Text>
        {row.program_abbrev ? (
          <Text style={styles.sub} numberOfLines={1}>
            {row.program_abbrev}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.value, row.rank == null && styles.valueDim]} numberOfLines={1}>
        {value}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    marginHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  me: { backgroundColor: 'rgba(255,176,90,0.10)', borderColor: 'rgba(255,176,90,0.25)' },
  pressed: { opacity: 0.8 },
  rank: { minWidth: 18, color: Colors.textTertiary, fontSize: 13, fontFamily: Fonts.black, fontVariant: ['tabular-nums'] },
  who: { flex: 1, minWidth: 0 },
  name: { color: V2.ink, fontSize: 13.5, fontFamily: Fonts.bodyBold },
  liveTag: { color: V2.ember2, fontSize: 11, fontFamily: Fonts.bodyBold },
  sub: { color: Colors.textTertiary, fontSize: 11, marginTop: 1, fontFamily: Fonts.bodySemiBold },
  value: { color: V2.gold, fontSize: 13, fontFamily: Fonts.black, fontVariant: ['tabular-nums'] },
  valueDim: { color: Colors.textTertiary },
});
