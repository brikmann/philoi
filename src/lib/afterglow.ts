import { isNightlifeHours, nightlifeClosesAt } from '@/lib/nightlife-hours';

// AFTERGLOW'S TIME-GATE (21_FIX_map_nav_v4 §G): Afterglow exists only during nightlife hours —
// Thu–Sat 20:00–03:00, Sun–Wed 21:00–02:00, campus time (lib/nightlife-hours.ts owns the hours).
// Outside them nothing Afterglow renders at all: not the night theme, not the moon toggle, not the
// Log section, not the story entry, not the composer's Afterglow tile. Closed is absent, not
// disabled.
//
// This is the CLIENT half of the gate. The server re-checks a post's afterglow flag in
// set_agora_post_meta → is_afterglow_open (0308) — whose window is still the old Fri–Sun
// 20:00–04:00 until a migration aligns it with these hours.

/** The window, for copy. */
export const AFTERGLOW_WINDOW_LABEL = 'Thu–Sat 8pm–3am · Sun–Wed 9pm–2am';

export function isAfterglowOpen(at: Date = new Date()): boolean {
  return isNightlifeHours(at);
}

export type AfterglowStatus = { open: true; label: string } | { open: false; label: string; reason: string };

function hourLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

export function afterglowStatus(now: Date = new Date()): AfterglowStatus {
  const closesAt = nightlifeClosesAt(now);
  if (closesAt !== null) return { open: true, label: `Open till ${hourLabel(closesAt)}` };
  return { open: false, label: '', reason: `Afterglow opens at night. ${AFTERGLOW_WINDOW_LABEL}.` };
}
