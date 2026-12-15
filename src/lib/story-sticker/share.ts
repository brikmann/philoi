import Constants from 'expo-constants';
import type { RefObject } from 'react';
import { Alert, Platform, type View } from 'react-native';

import { downloadImageWeb, shareImageWeb } from '@/lib/web/share-image';

import StoryShare from '../../../modules/philoi-story-share';

// Capture + hand-off for the story sticker. Same lazy-require rule as share-card.ts: view-shot,
// expo-sharing and expo-media-library resolve their native bindings at import time, so a build that
// predates any of them must fail inside these try/catches, never at bundle load.

const FACEBOOK_APP_ID: string | null = Constants.expoConfig?.extra?.facebookAppId ?? null;
const SNAP_CLIENT_ID: string | null = Constants.expoConfig?.extra?.snapClientId ?? null;

/** What the Stories composer shows before a photo is picked — the brand's deep purple. */
const STORY_TOP = '#1A1028';
const STORY_BOTTOM = '#07050C';

/** The exported sticker's pixel width — crisp on a 1080-wide Story at any size it gets pinched to. */
export const STICKER_EXPORT_WIDTH = 1080;

/**
 * Photograph the sticker to a PNG on disk. PNG keeps the alpha, so the canvas around the card stays
 * transparent and Instagram composites only the card over the person's photo.
 */
export async function captureSticker(ref: RefObject<View | null>, size: { width: number; height: number }): Promise<string | null> {
  if (!ref.current || size.width <= 0) return null;
  const { captureRef } = require('react-native-view-shot') as typeof import('react-native-view-shot');
  return captureRef(ref, {
    format: 'png',
    quality: 1,
    result: 'tmpfile',
    width: STICKER_EXPORT_WIDTH,
    height: Math.round((STICKER_EXPORT_WIDTH * size.height) / size.width),
  });
}

/** True when the one-tap Stories hand-off can run — native module present, App ID set, Instagram installed. */
export function canShareToInstagramStories(): boolean {
  if (!StoryShare || !FACEBOOK_APP_ID) return false;
  try {
    return StoryShare.isInstagramAvailable();
  } catch {
    return false;
  }
}

/** Resolves false when Instagram could not take it, so the caller can fall back to the share sheet. */
export async function shareStickerToInstagram(uri: string): Promise<boolean> {
  if (!StoryShare || !FACEBOOK_APP_ID) return false;
  try {
    return await StoryShare.shareStickerToInstagram(uri, FACEBOOK_APP_ID, STORY_TOP, STORY_BOTTOM);
  } catch (e) {
    console.warn('[story-sticker] Instagram hand-off failed:', e);
    return false;
  }
}

/** The fallback for TikTok, Snap and everything else — the system share sheet. */
export async function shareStickerSystem(uri: string, dialogTitle = 'Share your lock-in'): Promise<void> {
  // Web: expo-sharing can't hand a file to the browser. Web Share with the PNG, else a download.
  if (Platform.OS === 'web') {
    await shareImageWeb(uri, dialogTitle);
    return;
  }
  try {
    const Sharing = require('expo-sharing') as typeof import('expo-sharing');
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle });
    }
  } catch (e) {
    console.warn('[story-sticker] could not open the share sheet:', e);
  }
}

/** Writes the PNG to the camera roll. Resolves true once it is saved. */
export async function saveStickerToLibrary(uri: string): Promise<boolean> {
  // Web: there is no camera roll; "save" is a download of the PNG.
  if (Platform.OS === 'web') {
    downloadImageWeb(uri, 'philoi.png');
    return true;
  }
  try {
    const MediaLibrary = require('expo-media-library') as typeof import('expo-media-library');
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) {
      Alert.alert('Can’t save image', 'Philoi needs photo library access to save your image.');
      return false;
    }
    await MediaLibrary.Asset.create(uri);
    return true;
  } catch (e) {
    console.warn('[story-sticker] could not save the sticker:', e);
    Alert.alert('Could not save image', 'Try again.');
    return false;
  }
}

// ── FULL-FRAME STORIES (SOUVENIRS §3–§5) ──────────────────────────────────────────────────────────
//
// The sticker above is a card over the person's own photo. The Afterglow story, the weekly
// souvenir and the freeform builder are the opposite: they ARE the photo, a whole 9:16 frame. Same
// module, same capture library, same fallbacks — one share path, two shapes (§5: extend, don't fork).

/** A Story is 1080×1920. Every full-frame card lays out at 360×640 and exports at exactly 3x. */
export const STORY_EXPORT = { width: 1080, height: 1920 } as const;
export const STORY_LAYOUT = { width: 360, height: 640 } as const;

/** Photograph a full 9:16 frame. PNG, not JPG: the footer's small type survives intact. */
export async function captureStory(ref: RefObject<View | null>): Promise<string | null> {
  if (!ref.current) return null;
  try {
    const { captureRef } = require('react-native-view-shot') as typeof import('react-native-view-shot');
    return await captureRef(ref, { format: 'png', quality: 1, result: 'tmpfile', ...STORY_EXPORT });
  } catch (e) {
    console.warn('[story] could not capture the frame:', e);
    return null;
  }
}

/** True when a full-frame Story can go straight into Instagram — needs a build with the background hand-off. */
export function canShareStoryToInstagram(): boolean {
  return canShareToInstagramStories() && typeof StoryShare?.shareBackgroundToInstagram === 'function';
}

/** Resolves false when Instagram could not take it, so the caller falls back to the share sheet. */
export async function shareStoryToInstagram(uri: string): Promise<boolean> {
  if (!FACEBOOK_APP_ID || !StoryShare?.shareBackgroundToInstagram) return false;
  try {
    return await StoryShare.shareBackgroundToInstagram(uri, FACEBOOK_APP_ID);
  } catch (e) {
    console.warn('[story] Instagram hand-off failed:', e);
    return false;
  }
}

/** True when a full-frame Story can go straight into Snapchat: native Lite hand-off, client ID, Snapchat installed. */
export function canShareStoryToSnapchat(): boolean {
  if (!SNAP_CLIENT_ID || !StoryShare?.isSnapchatAvailable) return false;
  try {
    return StoryShare.isSnapchatAvailable();
  } catch {
    return false;
  }
}

export type SnapShareResult = 'shared' | 'cancelled' | 'unavailable';

/**
 * Snap Creative Kit Lite: the frame as the whole Snap, the caption under it. Snap froze its
 * installable SDK in 2024; Lite has no attachment-URL field, so the destination link is the frame's
 * own philoi.app/username footer plus the caption text. 'unavailable' = no build support, no client
 * ID, Snapchat not installed or it refused; the caller falls back. Lite never reports a cancel.
 */
export async function shareImageToSnapchat({ fileUri, caption }: { fileUri: string; caption?: string | null }): Promise<SnapShareResult> {
  if (!SNAP_CLIENT_ID || !StoryShare?.shareImageToSnapchat) return 'unavailable';
  try {
    return await StoryShare.shareImageToSnapchat(fileUri, SNAP_CLIENT_ID, caption ?? null);
  } catch (e) {
    console.warn('[story] Snapchat hand-off failed:', e);
    return 'unavailable';
  }
}

/** Snapchat, falling back to the share sheet (where Snapchat is still a target) when Lite can't run. */
export async function shareStoryToSnapchat(uri: string, caption?: string | null): Promise<SnapShareResult> {
  const result = await shareImageToSnapchat({ fileUri: uri, caption });
  if (result === 'unavailable') await shareStickerSystem(uri, 'Share to Snapchat');
  return result;
}

export type StoryTarget = 'instagram' | 'snapchat' | 'save' | 'system';

/**
 * Capture and send one full frame. Every target lands somewhere: Instagram and Snapchat fall back to
 * the share sheet when missing or refused. Resolves true when the target took it (or the sheet opened).
 * `caption` rides along only where the target supports one (Snapchat).
 */
export async function sendStory(
  ref: RefObject<View | null>,
  target: StoryTarget,
  dialogTitle: string,
  caption?: string | null,
): Promise<boolean> {
  const uri = await captureStory(ref);
  if (!uri) return false;
  if (target === 'instagram') {
    const done = await shareStoryToInstagram(uri);
    if (!done) await shareStickerSystem(uri, dialogTitle);
    return true;
  }
  if (target === 'snapchat') {
    await shareStoryToSnapchat(uri, caption);
    return true;
  }
  if (target === 'save') return saveStickerToLibrary(uri);
  await shareStickerSystem(uri, dialogTitle);
  return true;
}

// ── SHARE-1 PART B · sticker over the person's own photo / video ──────────────────────────────────
//
// The one call site for the native `shareToInstagram({ stickerUri, backgroundUri, backgroundIsVideo })`.
// Strictly feature-detected: a build cut before Part B has no such function, `canShareComposedToInstagram`
// says false, and the composer takes the Part A path (flattened photo / sticker only).

/** True when this build can hand Instagram a background AND a movable sticker in one go. */
export function canShareComposedToInstagram(): boolean {
  return canShareToInstagramStories() && typeof StoryShare?.shareToInstagram === 'function';
}

/** Resolves false when Part B is missing or Instagram refused, so the caller falls back. */
export async function shareComposedToInstagram(input: {
  stickerUri: string | null;
  backgroundUri: string | null;
  backgroundIsVideo: boolean;
}): Promise<boolean> {
  if (!FACEBOOK_APP_ID || typeof StoryShare?.shareToInstagram !== 'function') return false;
  try {
    return await StoryShare.shareToInstagram({
      appId: FACEBOOK_APP_ID,
      stickerUri: input.stickerUri,
      backgroundUri: input.backgroundUri,
      backgroundIsVideo: input.backgroundIsVideo,
      topColor: STORY_TOP,
      bottomColor: STORY_BOTTOM,
    });
  } catch (e) {
    console.warn('[story-sticker] composed Instagram hand-off failed:', e);
    return false;
  }
}
