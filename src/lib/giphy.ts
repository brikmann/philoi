// GIPHY (spec 24 §8) — search + trending through the REST API, no SDK and no native module.
//
// The key is EXPO_PUBLIC_GIPHY_KEY from .env / EAS env, never the repo. Without it GIPHY_ENABLED is
// false and the tray doesn't draw a GIF option at all.
//
// HOW A GIF TRAVELS. As a TEXT body, the same trick dm-cards.tsx uses for polls and cheers:
//
//   Sent a GIF
//   https://media.giphy.com/media/<id>/<file>.gif#<width>x<height>
//
// Why text and not a new attachment kind: DMs (dm_messages, 0284 attachments) and campfires
// (messages.attach_kind) are two stores with two check constraints, and every installed build
// renders an unknown kind as nothing at all. A body is what both stores already take, what every
// shipped build already draws (as that sentence plus a link), and what the pushes preview (0340
// turns it into "Sent a GIF"). Nothing is re-uploaded: the body names GIPHY's id and its own
// downsized file, and this build draws the GIF from GIPHY's CDN.
//
// The parser only ever accepts a GIPHY id on media.giphy.com, so a hand-typed body can't make
// someone's phone load an arbitrary URL.

const KEY = (process.env.EXPO_PUBLIC_GIPHY_KEY ?? '').trim();

/** False when the build has no key: the GIF option isn't drawn. */
export const GIPHY_ENABLED = KEY.length > 0;

const API = 'https://api.giphy.com/v1/gifs';
const MEDIA = 'https://media.giphy.com/media/';
const LIMIT = 24;
const RATING = 'pg-13';

const ID_RE = /^[A-Za-z0-9]{1,64}$/;
const FILE_RE = /^[a-z0-9-]{1,40}\.gif$/;

/** One search / trending result: the grid tile plus what a send needs. */
export type GiphyGif = {
  id: string;
  title: string;
  /** fixed_width — the picker's tile. */
  previewUrl: string;
  previewStillUrl: string;
  /** The downsized rendition's own file name (giphy.gif, giphy-downsized.gif, …) and size. */
  file: string;
  width: number;
  height: number;
};

/** What a GIF message carries, parsed back out of its body. */
export type ChatGifRef = { id: string; file: string; width: number | null; height: number | null };

function n(v: unknown): number {
  const x = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(x) && x > 0 ? Math.round(x) : 0;
}

/** The last path segment of a GIPHY media URL, without its query (the API adds cid/rid/ct). */
function fileOf(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const name = url.split('?')[0].split('/').pop() ?? '';
  return FILE_RE.test(name) ? name : null;
}

type Rendition = { url?: string; width?: string | number; height?: string | number };
type ApiGif = { id?: unknown; title?: unknown; images?: Record<string, Rendition | undefined> };

function toGif(raw: ApiGif): GiphyGif | null {
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!ID_RE.test(id)) return null;
  const images = raw.images ?? {};
  const fixed = images.fixed_width;
  const still = images.fixed_width_still;
  const down = images.downsized ?? images.original;
  const file = fileOf(down?.url);
  if (!fixed?.url || !file) return null;
  return {
    id,
    title: typeof raw.title === 'string' ? raw.title : '',
    previewUrl: fixed.url,
    previewStillUrl: still?.url ?? fixed.url,
    file,
    width: n(down?.width) || n(fixed.width),
    height: n(down?.height) || n(fixed.height),
  };
}

/** Trending when `query` is blank, search otherwise. Throws on a network or API failure. */
export async function fetchGifs(query: string, signal?: AbortSignal): Promise<GiphyGif[]> {
  if (!GIPHY_ENABLED) return [];
  const q = query.trim().slice(0, 50);
  const params = [
    `api_key=${encodeURIComponent(KEY)}`,
    `limit=${LIMIT}`,
    `rating=${RATING}`,
    ...(q ? [`q=${encodeURIComponent(q)}`] : []),
  ].join('&');
  const res = await fetch(`${API}/${q ? 'search' : 'trending'}?${params}`, { signal });
  if (!res.ok) throw new Error(`GIPHY ${res.status}`);
  const json = (await res.json()) as { data?: ApiGif[] };
  const out: GiphyGif[] = [];
  for (const raw of json.data ?? []) {
    const gif = toGif(raw);
    if (gif) out.push(gif);
  }
  return out;
}

// ── the message body ──

const GIF_HEAD = 'Sent a GIF';
const GIF_RE = /^Sent a GIF\nhttps:\/\/media\.giphy\.com\/media\/([A-Za-z0-9]{1,64})\/([a-z0-9-]{1,40}\.gif)(?:#(\d{1,4})x(\d{1,4}))?$/;

export function gifBody(gif: Pick<GiphyGif, 'id' | 'file' | 'width' | 'height'>): string {
  const fits = (v: number) => v > 0 && v < 10000;
  const size = fits(gif.width) && fits(gif.height) ? `#${gif.width}x${gif.height}` : '';
  return `${GIF_HEAD}\n${MEDIA}${gif.id}/${gif.file}${size}`;
}

/** The GIF a body encodes, or null for an ordinary message. */
export function parseGifBody(body: string | null | undefined): ChatGifRef | null {
  const m = GIF_RE.exec((body ?? '').trim());
  if (!m) return null;
  const w = m[3] ? Number(m[3]) : null;
  const h = m[4] ? Number(m[4]) : null;
  return { id: m[1], file: m[2], width: w && h ? w : null, height: w && h ? h : null };
}

/** The animated downsized file and its first-frame still (GIPHY names it <file>_s.gif). */
export function gifUrls(ref: Pick<ChatGifRef, 'id' | 'file'>): { animated: string; still: string } {
  const base = `${MEDIA}${ref.id}/`;
  return { animated: `${base}${ref.file}`, still: `${base}${ref.file.replace(/\.gif$/, '_s.gif')}` };
}
