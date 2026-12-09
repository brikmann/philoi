import { StyleSheet, Text, View } from 'react-native';

import { IconText, type IconName } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';
import { formatDeltaChip, weekHeadline, type MyWeek } from '@/lib/api/home';
import { formatSessionDuration } from '@/lib/format';

/**
 * Home §1 — YOUR WEEK (mock 318). Ipsative: you against your own last week, never against anyone
 * else. A headline, the time delta, and two tiles (this week · streak). Mock 328 dropped the
 * "vs last" bar — the headline and the ▲ chip already say ahead / not yet.
 *
 * Only good news gets a chip. A slower week shows the number with no "▼" beside it — the headline
 * stays encouraging (weekHeadline), and there's no deficit to stare at.
 *
 * No tier tile: ranks/tiers are retired (B1_DECISIONS §5). "This week" (minutes locked in) sits
 * next to the streak instead.
 */
export function YourWeekCard({ week }: { week: MyWeek }) {
  const headline = weekHeadline(week);
  const timeChip = headline.ahead ? formatDeltaChip(week.thisWeekSeconds - week.lastWeekToDateSeconds) : null;
  const streakBest = week.currentStreak > 0 && week.currentStreak >= week.longestStreak;

  return (
    <View style={styles.card}>
      {headline.ahead ? (
        <IconText icon="flame" trailing style={styles.big} iconColor={Colors.navEmber}>
          {headline.title}
        </IconText>
      ) : (
        <Text style={styles.big}>{headline.title}</Text>
      )}
      <Text style={[styles.sub, headline.ahead && styles.subAhead]}>{headline.sub}</Text>

      <View style={styles.tiles}>
        <Tile value={formatSessionDuration(week.thisWeekSeconds)} chip={timeChip} label="THIS WEEK" />
        <Tile value={String(week.currentStreak)} icon="streak" chip={streakBest ? '▲ best' : null} label="STREAK" />
      </View>
    </View>
  );
}

function Tile({
  value,
  icon,
  chip,
  quiet,
  label,
}: {
  value: string;
  /** A glyph beside the value (the streak's flame). */
  icon?: IconName;
  chip: string | null;
  /** A neutral word in the chip's slot when there's no good news to show. */
  quiet?: string | null;
  label: string;
}) {
  return (
    <View style={styles.tile}>
      {icon ? (
        <IconText icon={icon} style={styles.tileValue} iconColor={Colors.amber} numberOfLines={1}>
          {value}
        </IconText>
      ) : (
        <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
      )}
      <Text style={[styles.tileChip, !chip && styles.tileQuiet]}>{chip ?? quiet ?? ' '}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 16,
    padding: 14,
    overflow: 'hidden',
  },
  big: {
    fontFamily: Fonts.black,
    fontSize: 16,
    color: Colors.ink,
  },
  sub: {
    fontFamily: Fonts.bodyBold,
    fontSize: 11.5,
    color: Colors.muted,
    marginTop: 3,
  },
  subAhead: {
    color: Colors.green,
  },
  tiles: {
    flexDirection: 'row',
    gap: 7,
    marginTop: 12,
  },
  tile: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: 'rgba(10,7,22,0.5)',
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    borderRadius: 11,
    paddingVertical: 9,
    paddingHorizontal: 6,
  },
  tileValue: {
    fontFamily: Fonts.black,
    fontSize: 15,
    color: Colors.ink,
  },
  tileChip: {
    fontFamily: Fonts.bodyBold,
    fontSize: 10,
    color: Colors.green,
    marginTop: 1,
  },
  tileQuiet: {
    color: Colors.spaceDim,
  },
  tileLabel: {
    fontFamily: Fonts.bodyBold,
    fontSize: 9,
    letterSpacing: 0.3,
    color: Colors.muted,
    marginTop: 1,
  },
});
