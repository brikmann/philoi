import type { IconName } from '@/components/ui/icon';
import { afterglowTimeLabel, souvenirStats, type Moment } from '@/lib/souvenirs/data';

// ── DATA STICKERS (SOUVENIRS §4) ───────────────────────────────────────────────────────────────────
//
// The stickers that make a story read as campus, not as a generic template: each one is seeded from
// something that actually happened. "Library · 2am" is the place a post was tagged and the hour it
// was posted; "4 lock-ins" is the person's own count. Nothing is invented: a sticker whose data
// does not exist is simply not offered.
//
// The LOOK here (pill / stamp / tag in brand colours with bespoke icons) is the placeholder for the
// bespoke sticker art program (§7), which swaps `style` renderers without touching what is offered.

export type StickerStyle = 'pill' | 'stamp' | 'tag' | 'night';

export type DataSticker = {
  key: string;
  text: string;
  icon: IconName | null;
  style: StickerStyle;
};

function hourLabel(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const m = d.getMinutes();
  const hh = h % 12 === 0 ? 12 : h % 12;
  const suffix = h < 12 ? 'am' : 'pm';
  return m === 0 ? `${hh}${suffix}` : `${hh}:${String(m).padStart(2, '0')}${suffix}`;
}

function dayStamp(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
}

/** What the tray offers, in order: the night line, places, the person's own counts, campus, date. */
export function buildDataStickers(input: { moments: Moment[]; name: string; university: string | null; now?: Date }): DataSticker[] {
  const now = input.now ?? new Date();
  const out: DataSticker[] = [];
  const latest = input.moments[0];

  // The §3 overlay as a sticker, so a freeform story can carry it wherever the person wants.
  if (input.moments.some((m) => m.afterglow)) {
    const night = input.moments.find((m) => m.afterglow)!;
    out.push({ key: 'afterglow', text: `afterglow · ${afterglowTimeLabel(new Date(night.at))} · ${input.name}`, icon: null, style: 'night' });
  }

  // "Library · 2am" — one per distinct place, at the hour of its most recent moment there.
  const seen = new Set<string>();
  for (const m of input.moments) {
    if (!m.place || seen.has(m.place)) continue;
    seen.add(m.place);
    out.push({ key: `place:${m.place}`, text: `${m.place} · ${hourLabel(m.at)}`, icon: 'pin', style: 'pill' });
    if (seen.size >= 4) break;
  }

  const stats = souvenirStats(input.moments);
  if (stats.lockIns > 0) out.push({ key: 'lockins', text: `${stats.lockIns} lock-in${stats.lockIns === 1 ? '' : 's'}`, icon: 'flame', style: 'stamp' });
  if (stats.hours >= 1) out.push({ key: 'hours', text: `${stats.hours}h locked in`, icon: 'timer', style: 'stamp' });

  // A late lock-in is a campus flex all on its own ("2am · Study").
  const late = input.moments.find((m) => m.kind === 'lockin' && m.what && (new Date(m.at).getHours() < 4 || new Date(m.at).getHours() >= 23));
  if (late) out.push({ key: 'late', text: `${hourLabel(late.at)} · ${late.what}`, icon: 'moon', style: 'tag' });

  if (input.university) out.push({ key: 'campus', text: input.university, icon: 'campus', style: 'tag' });
  out.push({ key: 'date', text: dayStamp(latest ? new Date(latest.at) : now), icon: 'calendar', style: 'tag' });
  out.push({ key: 'fire', text: 'on the fire', icon: 'flame', style: 'pill' });
  return out;
}
