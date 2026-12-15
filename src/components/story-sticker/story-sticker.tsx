import type { ComposerLayout } from '@/components/share-overlay/composer';
import type { StickerModel } from '@/lib/story-sticker/data';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// THE STORY SHARE STICKER — now a SHARE-1 overlay (16_SHARE_overlays.md).
//
// FIX-K's card is gone: no glass fill, no TINT_TOWARD_TWILIGHT, no border or top glow. A share is a
// transparent sticker on the student's own photo — ink only. The equipped flame now tints the
// accent label, the flame mark and the Flame ink (share-overlay/ink.tsx) instead of the glass.
// Also gone with the card: XP, the campus-rank flex and the exercise list with weights — rank,
// weight lifted and health metrics beyond time / exercises / sets never go on a sticker.
//
// What's left here is the mapping from a finished session to the composer's layout row:
//   Full     → lockin          (time, what for, place · when)
//   Minimal  → lockin-minimal  (one line)
//   Big time → lockin-big      (the time as the hero)
//   Stats    → workout         (gym only: time / exercises / sets, first in the row)
// ══════════════════════════════════════════════════════════════════════════════════════════════

export function stickerLayouts(model: StickerModel): ComposerLayout[] {
  const lockin = { time: model.time, label: model.label, when: model.when };
  const layouts: ComposerLayout[] = [
    { key: 'full', label: 'Full', spec: { template: 'lockin', data: lockin } },
    { key: 'minimal', label: 'Minimal', spec: { template: 'lockin-minimal', data: lockin } },
    { key: 'big', label: 'Big time', spec: { template: 'lockin-big', data: lockin } },
  ];
  if (model.isGym) {
    layouts.unshift({
      key: 'stats',
      label: 'Stats',
      spec: {
        template: 'workout',
        data: { title: model.workoutTitle, time: model.time, exercises: model.exercises, sets: model.sets, when: model.when },
      },
    });
  }
  return layouts;
}
