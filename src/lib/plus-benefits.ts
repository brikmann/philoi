import type { IconName } from '@/components/ui/icon';

// WHAT PHILOI+ GIVES YOU (PHILOI_PLUS_SPEC §2): the paywall's list, in two buckets.
//
// 🔴 ONLY LIST WHAT SHIPS. Apple 3.1.2 needs the paywall to describe what you actually get, so the
// paywall renders a line only when `shipped` is true. Each phase flips its own lines here when it
// lands in a build. Store copy (STORE_METADATA_v2.md) follows the same flags.
//
// Nothing here may ever describe XP, rank, the Board, challenges or rewards. Philoi+ is how YOU see
// your own data and how you look; it is never a way to get ahead.

export type PlusBucket = 'patterns' | 'yours';

export type PlusBenefit = {
  key: string;
  bucket: PlusBucket;
  label: string;
  icon: IconName;
  shipped: boolean;
};

export const PLUS_BUCKET_TITLE: Record<PlusBucket, string> = {
  patterns: 'Know your patterns',
  yours: 'Make it yours',
};

export const PLUS_BENEFITS: PlusBenefit[] = [
  // ── KNOW YOUR PATTERNS ──
  { key: 'term-heatmap', bucket: 'patterns', label: 'Your term at a glance', icon: 'calendar', shipped: true },
  { key: 'balance', bucket: 'patterns', label: 'Study vs training balance', icon: 'chart', shipped: true },
  { key: 'peak-hours', bucket: 'patterns', label: 'When you focus best', icon: 'clock', shipped: true },
  // Needs 0316 (check_in_places) live in prod before it can flip.
  { key: 'places', bucket: 'patterns', label: 'Where you lock in best', icon: 'pin', shipped: false },
  // Flip to shipped once 0316 (friend_patterns) is live in prod — Noah confirms.
  { key: 'friends', bucket: 'patterns', label: 'Compare with friends who share', icon: 'friends', shipped: false },
  { key: 'archive', bucket: 'patterns', label: 'Your whole degree in the Archive', icon: 'notes', shipped: true },
  // ── MAKE IT YOURS ──
  { key: 'cosmetics', bucket: 'yours', label: 'Flame colours, flares & card tints', icon: 'flame', shipped: true },
  { key: 'app-icons', bucket: 'yours', label: 'App icons', icon: 'phone', shipped: true },
  // Flip only once 0316 is live in prod (Noah confirms).
  { key: 'name-accent', bucket: 'yours', label: 'A name accent', icon: 'palette', shipped: false },
  { key: 'term-drops', bucket: 'yours', label: 'Term drops every semester', icon: 'sparkle', shipped: false },
];

/** The shipped lines, grouped in display order. An empty bucket is dropped entirely. */
export function shippedBenefitBuckets(list: PlusBenefit[] = PLUS_BENEFITS): { bucket: PlusBucket; title: string; items: PlusBenefit[] }[] {
  return (['patterns', 'yours'] as const)
    .map((bucket) => ({ bucket, title: PLUS_BUCKET_TITLE[bucket], items: list.filter((b) => b.bucket === bucket && b.shipped) }))
    .filter((g) => g.items.length > 0);
}
