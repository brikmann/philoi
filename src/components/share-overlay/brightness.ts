import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

// SHARE-1 §3 · auto ink. The average brightness of the patch of photo under the sticker: crop that
// patch, shrink it to 8×8 with expo-image-manipulator (already in every build), read the PNG back
// as base64 and average the pixels in JS. ≥ 0.6 picks Dark ink, otherwise Light.
//
// No pixel-reading API ships in the app (no Skia, no canvas), so the PNG is decoded here: a
// minimal zlib inflate (stored / fixed / dynamic blocks, RFC 1951) plus PNG un-filtering. It only
// ever sees a 64-pixel image, so speed is irrelevant; anything unexpected resolves null and the
// composer keeps the person's remembered ink.

export const DARK_INK_THRESHOLD = 0.6;

const SAMPLE = 8;

export type Rect = { x: number; y: number; width: number; height: number };

/** Mean relative luminance (0–1) of `rect` (image pixels) in the image at `uri`, or null. */
export async function sampleBrightness(uri: string, image: { width: number; height: number }, rect: Rect): Promise<number | null> {
  try {
    const x = Math.max(0, Math.floor(rect.x));
    const y = Math.max(0, Math.floor(rect.y));
    const w = Math.min(image.width - x, Math.ceil(rect.width));
    const h = Math.min(image.height - y, Math.ceil(rect.height));
    if (w < 2 || h < 2) return null;
    const ctx = ImageManipulator.manipulate(uri);
    ctx.crop({ originX: x, originY: y, width: w, height: h });
    ctx.resize({ width: SAMPLE, height: SAMPLE });
    const rendered = await ctx.renderAsync();
    const saved = await rendered.saveAsync({ format: SaveFormat.PNG, base64: true });
    if (!saved.base64) return null;
    return pngMeanLuminance(base64ToBytes(saved.base64));
  } catch (e) {
    console.warn('[share-overlay] brightness sample failed:', e);
    return null;
  }
}

/** Mean luminance of a decoded 8-bit PNG (grey, grey+alpha, RGB or RGBA; not palette/interlaced). */
export function pngMeanLuminance(png: Uint8Array): number | null {
  const img = decodePng(png);
  if (!img) return null;
  const { width, height, channels, pixels } = img;
  let sum = 0;
  const n = width * height;
  for (let i = 0; i < n; i++) {
    const o = i * channels;
    if (channels <= 2) {
      sum += pixels[o] / 255;
    } else {
      sum += (0.2126 * pixels[o] + 0.7152 * pixels[o + 1] + 0.0722 * pixels[o + 2]) / 255;
    }
  }
  return n > 0 ? sum / n : null;
}

// ── base64 ───────────────────────────────────────────────────────────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buf = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    buf = (buf << 6) | B64.indexOf(clean[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buf >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

// ── PNG ──────────────────────────────────────────────────────────────────────────────────────────

type Decoded = { width: number; height: number; channels: number; pixels: Uint8Array };

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

function u32(d: Uint8Array, o: number): number {
  return ((d[o] << 24) | (d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]) >>> 0;
}

export function decodePng(d: Uint8Array): Decoded | null {
  if (d.length < 33 || d[0] !== 0x89 || d[1] !== 0x50 || d[2] !== 0x4e || d[3] !== 0x47) return null;
  let o = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  while (o + 8 <= d.length) {
    const len = u32(d, o);
    const type = String.fromCharCode(d[o + 4], d[o + 5], d[o + 6], d[o + 7]);
    const body = d.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      width = u32(body, 0);
      height = u32(body, 4);
      const depth = body[8];
      const colour = body[9];
      const interlace = body[12];
      if (depth !== 8 || interlace !== 0 || !CHANNELS[colour]) return null;
      channels = CHANNELS[colour];
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    o += 12 + len;
  }
  if (!width || !height || !channels || idat.length === 0) return null;
  const total = idat.reduce((s, c) => s + c.length, 0);
  const z = new Uint8Array(total);
  let p = 0;
  for (const c of idat) {
    z.set(c, p);
    p += c.length;
  }
  // zlib wrapper: 2-byte header, deflate stream, adler32 (ignored).
  const raw = inflate(z.subarray(2));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[dst + x - channels] : 0;
      const b = y > 0 ? pixels[dst - stride + x] : 0;
      const c = x >= channels && y > 0 ? pixels[dst - stride + x - channels] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[dst + x] = v & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

// ── inflate (RFC 1951), after zlib's puff.c ──────────────────────────────────────────────────────

type Huffman = { counts: Uint16Array; symbols: Uint16Array };

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function huffman(lengths: number[]): Huffman {
  const counts = new Uint16Array(16);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((l, s) => {
    if (l) symbols[offs[l]++] = s;
  });
  return { counts, symbols };
}

export function inflate(data: Uint8Array): Uint8Array {
  let pos = 0;
  let bitBuf = 0;
  let bitCnt = 0;
  const out: number[] = [];

  const bits = (n: number): number => {
    let v = bitBuf;
    while (bitCnt < n) {
      if (pos >= data.length) throw new Error('inflate: out of input');
      v |= data[pos++] << bitCnt;
      bitCnt += 8;
    }
    bitBuf = v >> n;
    bitCnt -= n;
    return v & ((1 << n) - 1);
  };

  const decode = (h: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = h.counts[len];
      if (code - count < first) return h.symbols[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('inflate: bad code');
  };

  const codes = (lit: Huffman, dist: Huffman) => {
    for (;;) {
      let sym = decode(lit);
      if (sym < 256) out.push(sym);
      else if (sym === 256) return;
      else {
        sym -= 257;
        if (sym >= 29) throw new Error('inflate: bad length');
        const len = LEN_BASE[sym] + bits(LEN_EXTRA[sym]);
        const ds = decode(dist);
        if (ds >= 30) throw new Error('inflate: bad distance');
        const d = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
        if (d > out.length) throw new Error('inflate: distance too far');
        for (let i = 0; i < len; i++) out.push(out[out.length - d]);
      }
    }
  };

  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0;
      bitCnt = 0;
      if (pos + 4 > data.length) throw new Error('inflate: short stored block');
      const len = data[pos] | (data[pos + 1] << 8);
      pos += 4;
      if (pos + len > data.length) throw new Error('inflate: short stored block');
      for (let i = 0; i < len; i++) out.push(data[pos++]);
    } else if (type === 1) {
      const l: number[] = [];
      for (let i = 0; i < 288; i++) l.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
      codes(huffman(l), huffman(new Array<number>(30).fill(5)));
    } else if (type === 2) {
      const nlen = bits(5) + 257;
      const ndist = bits(5) + 1;
      const ncode = bits(4) + 4;
      const cl = new Array<number>(19).fill(0);
      for (let i = 0; i < ncode; i++) cl[CL_ORDER[i]] = bits(3);
      const clh = huffman(cl);
      const lengths: number[] = [];
      while (lengths.length < nlen + ndist) {
        const sym = decode(clh);
        if (sym < 16) lengths.push(sym);
        else {
          let rep = 0;
          let val = 0;
          if (sym === 16) {
            if (lengths.length === 0) throw new Error('inflate: repeat with no length');
            val = lengths[lengths.length - 1];
            rep = 3 + bits(2);
          } else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          for (let i = 0; i < rep; i++) lengths.push(val);
        }
      }
      codes(huffman(lengths.slice(0, nlen)), huffman(lengths.slice(nlen, nlen + ndist)));
    } else {
      throw new Error('inflate: bad block type');
    }
  }
  return Uint8Array.from(out);
}
