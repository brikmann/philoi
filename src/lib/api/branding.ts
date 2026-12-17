import type { PostgrestError } from '@supabase/supabase-js';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { isMissingOnServer } from '@/lib/api/chat';
import { uploadClubLogo } from '@/lib/api/clubs';
import { readFileBytes } from '@/lib/file-bytes';
import { supabase } from '@/lib/supabase';

// CLUB BRANDING (spec 24 item 1, mock A, migration 0339) — a cover photo, a square logo and a brand
// colour for circles (forests) and rooms (groups), shown on every Search card instead of an emoji.
//
// Images go to the existing public `club-logos` bucket under the caller's own folder (0314's policy),
// through the same upload as a real club's logo; 0339's RPCs accept only URLs the caller uploaded
// there. Cropped and compressed on-device first: cover 3:1, logo 1:1, at most 1 MB each.

export type Branding = {
  cover_url?: string | null;
  logo_url?: string | null;
  brand_color?: string | null;
};

export type BrandingValue = { cover_url: string | null; logo_url: string | null; brand_color: string | null };

/** The brand colours on offer — the Discover banner palette (kit.tsx) plus mock A's three. */
export const BRAND_COLORS = [
  '#1FA463',
  '#FF7A2F',
  '#45C9D6',
  '#F08DB5',
  '#9D6BFF',
  '#FFB05A',
  '#5B3FE6',
  '#1AA3A3',
  '#E0368F',
] as const;

/** The first six are the old banner gradients' lead colours, in the same order bannerFor hashes into,
 * so an unbranded room keeps the colour it always had. */
const DERIVED = BRAND_COLORS.slice(0, 6);

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** A stable index in [0, n) for an id, so a room keeps its colour across screens. */
export function stableIndex(id: string, n: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % n;
}

/** The club's colour, or a stable one derived from its id when none is set. */
export function brandColorFor(id: string, color?: string | null): string {
  if (color && HEX.test(color)) return color.toUpperCase();
  return DERIVED[stableIndex(id, DERIVED.length)];
}

/** Dark ink on a light brand colour, white on a dark one. */
export function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#1A1230' : '#FFFFFF';
}

/** A letter (cased, or CJK / kana / Hangul) or a digit. Not a regex \p{L}: kept engine-agnostic. */
function isMarkChar(ch: string): boolean {
  if (/[0-9]/.test(ch) || ch.toUpperCase() !== ch.toLowerCase()) return true;
  const c = ch.codePointAt(0) ?? 0;
  return (c >= 0x3040 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af);
}

/** "Laurier Book Club" → "LB". Letters and digits only, so an emoji in a name never becomes the mark. */
export function initialsFor(name: string): string {
  const words = name
    .split(/\s+/)
    .map((w) => [...w].filter(isMarkChar).join(''))
    .filter(Boolean);
  if (words.length === 0) return '?';
  const first = [...words[0]][0] ?? '';
  const second = words.length > 1 ? ([...words[1]][0] ?? '') : ([...words[0]][1] ?? '');
  return (first + second).toUpperCase();
}

// ── images ─────────────────────────────────────────────────────────────────────────────────────

export type BrandImageKind = 'cover' | 'logo';

const SHAPE: Record<BrandImageKind, { ratio: number; width: number }> = {
  cover: { ratio: 3, width: 1200 },
  logo: { ratio: 1, width: 400 },
};

const MAX_BYTES = 1024 * 1024;
const QUALITIES = [0.8, 0.65, 0.5, 0.35];

/** Center-crop to the kind's ratio, scale down, and re-encode as JPEG until it fits in 1 MB. */
async function prepareBrandImage(uri: string, kind: BrandImageKind): Promise<string> {
  const { ratio, width: maxW } = SHAPE[kind];
  const ctx = ImageManipulator.manipulate(uri);
  // Rendered once untouched for the oriented size (EXIF applied), then cropped from that.
  const original = await ctx.renderAsync();
  const w = original.width;
  const h = original.height;
  const cropW = Math.min(w, Math.round(h * ratio));
  const cropH = Math.min(h, Math.round(cropW / ratio));
  ctx.crop({ originX: Math.floor((w - cropW) / 2), originY: Math.floor((h - cropH) / 2), width: cropW, height: cropH });
  if (cropW > maxW) ctx.resize({ width: maxW });
  const ref = await ctx.renderAsync();
  for (const compress of QUALITIES) {
    const saved = await ref.saveAsync({ compress, format: SaveFormat.JPEG });
    const { size } = await readFileBytes(saved.uri);
    if (size <= MAX_BYTES) return saved.uri;
  }
  throw new Error('That photo is too large. Try a smaller one.');
}

/** Crop, compress and upload one picked image; returns its public URL. */
export async function uploadBrandImage(userId: string, uri: string, kind: BrandImageKind): Promise<string> {
  const ready = await prepareBrandImage(uri, kind);
  return uploadClubLogo(userId, ready);
}

// ── reads & writes (0339) ──────────────────────────────────────────────────────────────────────

type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: PostgrestError | null; status: number }>;

function rpc(fn: string, args: Record<string, unknown>) {
  return (supabase.rpc as unknown as UntypedRpc).call(supabase, fn, args);
}

const NOT_LIVE = 'Cover photos and logos are not available yet.';

function clean(v: BrandingValue): Record<string, string | null> {
  return { p_cover_url: v.cover_url || null, p_logo_url: v.logo_url || null, p_brand_color: v.brand_color || null };
}

/** A room's branding. Owner or admin, checked server-side. */
export async function setGroupBranding(groupId: string, value: BrandingValue): Promise<void> {
  const { error, status } = await rpc('set_group_branding', { p_group_id: groupId, ...clean(value) });
  if (error) throw isMissingOnServer(error, status) ? new Error(NOT_LIVE) : error;
}

/** A circle's branding. Owner only, checked server-side. */
export async function setForestBranding(forestId: string, value: BrandingValue): Promise<void> {
  const { error, status } = await rpc('set_forest_branding', { p_forest_id: forestId, ...clean(value) });
  if (error) throw isMissingOnServer(error, status) ? new Error(NOT_LIVE) : error;
}

/** The owner's prefill for a circle's editor. Empty before 0339 or for anyone but the owner. */
export async function fetchForestBranding(forestId: string): Promise<BrandingValue> {
  const empty: BrandingValue = { cover_url: null, logo_url: null, brand_color: null };
  const { data, error, status } = await rpc('get_forest_branding', { p_forest_id: forestId });
  if (error) {
    if (isMissingOnServer(error, status)) return empty;
    throw error;
  }
  return { ...empty, ...((data as Partial<BrandingValue> | null) ?? {}) };
}
