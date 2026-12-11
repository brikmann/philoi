import { requireOptionalNativeModule } from 'expo-modules-core';

// TL-1 · frame folder → H.264 MP4 (iOS AVAssetWriter, Android MediaCodec + MediaMuxer). No audio
// track, ever. `requireOptionalNativeModule`, never `requireNativeModule` — same reason as
// philoi-live-activity: a build cut before this module existed gets null here, not a crash at
// import, and every consumer goes through src/lib/timelapse/encode.ts, which treats null as "this
// build can't make clips" (the lock-in still runs as a plain timer).

export type TimelapseEncodeOptions = {
  /** file:// URIs in playback order. Duplicates are allowed (short sessions repeat frames). */
  frames: string[];
  /** file:// URI to write. Overwritten if present. */
  output: string;
  width: number;
  height: number;
  fps: number;
  /** Average bits per second. */
  bitrate: number;
  /** A full-frame PNG (alpha kept) drawn over every frame — the baked Save sticker. */
  overlay?: string | null;
};

export type TimelapseEncodeResult = { uri: string; bytes: number; durationMs: number };

type TimelapseEncoderModule = {
  encode: (options: TimelapseEncodeOptions) => Promise<TimelapseEncodeResult>;
  /**
   * Android: true while the screen is on AND unlocked (PowerManager + KeyguardManager).
   * iOS: always null — no public API says "locked" at the instant the app backgrounds.
   */
  isScreenInteractive: () => boolean | null;
};

export default requireOptionalNativeModule<TimelapseEncoderModule>('TimelapseEncoder');
