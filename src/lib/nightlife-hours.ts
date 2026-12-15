// NIGHTLIFE HOURS (21_FIX_map_nav_v4 §G) — the one place the "it's a night out" window lives.
//
//   Thu–Sat  20:00 → 03:00
//   Sun–Wed  21:00 → 02:00
//
// Each night is keyed by the weekday its EVENING starts on: the after-midnight part belongs to the
// previous evening. So Sat 02:30 is Friday night (open), Sun 02:30 is Saturday night (open until
// 03:00), and Mon 02:30 is Sunday night, which already closed at 02:00.
//
// Read in the given IANA timezone (campus time, America/Toronto, by default) with Intl, so the
// answer doesn't depend on the phone's own zone and DST is handled by the platform's tz data.
// Afterglow (theme, toggle, Log section, story entry, composer blocks) renders only inside it.
//
// Pure: no React Native imports, so scripts/check-nightlife-hours.mts runs it under plain node.

/** Minutes after local midnight. */
type Night = { opensAt: number; closesAt: number };

const THU_SAT: Night = { opensAt: 20 * 60, closesAt: 3 * 60 };
const SUN_WED: Night = { opensAt: 21 * 60, closesAt: 2 * 60 };

/**
 * The night that STARTS on each weekday (JS getDay order: 0 Sun … 6 Sat). `closesAt` is on the
 * following calendar day. Tune the hours here; nothing else hard-codes them.
 */
export const NIGHTLIFE_HOURS: readonly Night[] = [
  SUN_WED, // Sun
  SUN_WED, // Mon
  SUN_WED, // Tue
  SUN_WED, // Wed
  THU_SAT, // Thu
  THU_SAT, // Fri
  THU_SAT, // Sat
];

export const NIGHTLIFE_DEFAULT_TZ = 'America/Toronto';

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Weekday (0 Sun … 6 Sat) and minutes after midnight of `now` in `tz`. Device-local if Intl can't. */
function localClock(now: Date, tz: string): { day: number; minutes: number } {
  try {
    let fmt = formatters.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'short',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23',
      });
      formatters.set(tz, fmt);
    }
    let day = -1;
    let hour = -1;
    let minute = -1;
    for (const part of fmt.formatToParts(now)) {
      if (part.type === 'weekday') day = WEEKDAYS[part.value] ?? -1;
      else if (part.type === 'hour') hour = Number(part.value) % 24; // some engines say "24" at midnight
      else if (part.type === 'minute') minute = Number(part.value);
    }
    if (day >= 0 && hour >= 0 && minute >= 0) return { day, minutes: hour * 60 + minute };
  } catch {
    // Unknown zone or no Intl timezone data: fall through to the phone's own clock.
  }
  return { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
}

/** True inside tonight's window, or inside the after-midnight tail of last night's. */
export function isNightlifeHours(now: Date = new Date(), tz: string = NIGHTLIFE_DEFAULT_TZ): boolean {
  return nightlifeClosesAt(now, tz) !== null;
}

/**
 * While open: when the current night closes, in minutes after (the next) local midnight — e.g. 180
 * for 3am. Null outside nightlife hours. For copy like "Open till 3am".
 */
export function nightlifeClosesAt(now: Date = new Date(), tz: string = NIGHTLIFE_DEFAULT_TZ): number | null {
  const { day, minutes } = localClock(now, tz);
  if (minutes >= NIGHTLIFE_HOURS[day].opensAt) return NIGHTLIFE_HOURS[day].closesAt;
  const lastNight = NIGHTLIFE_HOURS[(day + 6) % 7];
  return minutes < lastNight.closesAt ? lastNight.closesAt : null;
}
