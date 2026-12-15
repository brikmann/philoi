import { requireOptionalNativeModule } from 'expo-modules-core';

// TL-1 · frame folder → H.264 MP4 (iOS AVAssetWriter, Android MediaCodec + MediaMuxer). No audio
// track, ever. `requireOptionalNativeModule`, never `requireNativeModule` — same reason as
// philoi-live-activity: a build cut before this module existed gets null here, not a crash at
// import, and every consumer goes through src/lib/timelapse/encode.ts, which treats null as "this
// build can't make clips" (the lock-in still runs as a plain timer).
//
// 22_FIX: the encoders no longer pick frames. JS (src/lib/timelapse/frames.ts) hands over the
// unique stills plus a per-output-frame plan — draw still a[f], then still b[f] at alpha t[f] (the
// cross-fade) — and, when an ink is chosen, the overlay's per-frame values (time text, XP, pop
// scale, rays angle), which the encoder DRAWS natively on every frame. One function computes those
// values for both the export and the in-app preview, so they can't drift.

export type TimelapseOverlayInk = 'light' | 'dark' | 'flame';

export type TimelapseOverlay = {
  ink: TimelapseOverlayInk;
  /** "Studying · KP322" */
  label: string;
  /** Only when the Location toggle is on. */
  place: string | null;
  /** philoi.app/{handle} under the card. */
  handle: string | null;
  /** The equipped flame's ramp (#rrggbb): rays + flame ink. */
  accentOuter: string;
  accent: string;
  accentCore: string;
  /** Per output frame (length = a.length). */
  time: string[];
  /** XP on the pill per frame; -1 = pill hidden. */
  xp: number[];
  /** XP pill scale per frame (1 = rest). */
  pop: number[];
  /** Rays rotation in degrees per frame; -1 = rays off. */
  rays: number[];
};

export type TimelapseEncodeOptions = {
  /** file:// URIs of the stills, each once, oldest first. */
  frames: string[];
  /** Per output frame: index into `frames` drawn first. */
  a: number[];
  /** Per output frame: index into `frames` drawn over it at alpha t (skipped when t is 0). */
  b: number[];
  /** Per output frame: 0..1. */
  t: number[];
  /** file:// URI to write. Overwritten if present. */
  output: string;
  width: number;
  height: number;
  fps: number;
  /** Average bits per second. */
  bitrate: number;
  /** Drawn natively on every frame. Null = the clean clip (the None ink). */
  overlay?: TimelapseOverlay | null;
  /** Echoed on every onProgress event so a caller can tell its encode from another. */
  jobId: string;
};

export type TimelapseEncodeResult = { uri: string; bytes: number; durationMs: number };

export type TimelapseProgressEvent = { jobId: string; progress: number };

type TimelapseEncoderModule = {
  encode: (options: TimelapseEncodeOptions) => Promise<TimelapseEncodeResult>;
  /**
   * Android: true while the screen is on AND unlocked (PowerManager + KeyguardManager).
   * iOS: always null — no public API says "locked" at the instant the app backgrounds.
   */
  isScreenInteractive: () => boolean | null;
  addListener: (event: 'onProgress', listener: (e: TimelapseProgressEvent) => void) => { remove: () => void };
};

export default requireOptionalNativeModule<TimelapseEncoderModule>('TimelapseEncoder');
