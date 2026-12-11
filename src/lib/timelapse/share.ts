import Constants from 'expo-constants';
import { Alert } from 'react-native';

import { createAgoraPost } from '@/lib/api/agora';
import { prepareAgoraVideo, uploadAgoraVideo } from '@/lib/api/agora-video';
import { withPermissionPrompt } from '@/lib/permission-prompt';

import StoryShare from '../../../modules/philoi-story-share';

// TL-1 §4 / T5–T6 · where a finished clip can go. Never automatic: every path here starts from a
// tap on the clip screen (TL-1 §6 "never auto-post").
//
//   Share to story  SHARE-1 Part B — the CLEAN video as Instagram's backgroundVideo plus the sticker
//                   PNG as a movable stickerImage. Part B is a change to modules/philoi-story-share
//                   that hasn't landed; until a build carries `shareVideoToInstagram`, this hands the
//                   BAKED clip (sticker + invite line burned in) to the system share sheet instead.
//   Save            the baked clip into the camera roll.
//   Post            the clean clip through the existing Agora video pipeline as a Log post, with the
//                   lock-in attached. Friends-only by default, reportable, deleted with the account
//                   like any post (0279 / 0280).

const FACEBOOK_APP_ID: string | null = Constants.expoConfig?.extra?.facebookAppId ?? null;

type VideoStoryShare = {
  /** SHARE-1 Part B (not yet built): backgroundVideo + stickerImage. */
  shareVideoToInstagram?: (videoUri: string, stickerUri: string, appId: string) => Promise<boolean>;
};

/** True only on a build whose story-share module has Part B's video hand-off. */
export function canShareVideoToInstagram(): boolean {
  const mod = StoryShare as (typeof StoryShare & VideoStoryShare) | null;
  if (!mod?.shareVideoToInstagram || !FACEBOOK_APP_ID) return false;
  try {
    return mod.isInstagramAvailable();
  } catch {
    return false;
  }
}

export async function shareClipToStory(input: {
  cleanUri: string;
  stickerUri: string | null;
  /** Fallback payload: the clip with the sticker baked in. */
  bakedUri: () => Promise<string>;
}): Promise<void> {
  const mod = StoryShare as (typeof StoryShare & VideoStoryShare) | null;
  if (canShareVideoToInstagram() && mod?.shareVideoToInstagram && input.stickerUri && FACEBOOK_APP_ID) {
    const ok = await mod.shareVideoToInstagram(input.cleanUri, input.stickerUri, FACEBOOK_APP_ID).catch(() => false);
    if (ok) return;
  }
  await shareClipSystem(await input.bakedUri());
}

export async function shareClipSystem(uri: string): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const Sharing = require('expo-sharing') as typeof import('expo-sharing');
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: 'video/mp4', dialogTitle: 'Share your lock-in', UTI: 'public.mpeg-4' });
    }
  } catch (e) {
    console.warn('[timelapse] could not open the share sheet:', e);
  }
}

export async function saveClipToLibrary(uri: string): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const MediaLibrary = require('expo-media-library') as typeof import('expo-media-library');
    const permission = await withPermissionPrompt(() => MediaLibrary.requestPermissionsAsync(true));
    if (!permission.granted) {
      Alert.alert('Can’t save video', 'Philoi needs photo library access to save your clip.');
      return false;
    }
    await MediaLibrary.Asset.create(uri);
    return true;
  } catch (e) {
    console.warn('[timelapse] could not save the clip:', e);
    Alert.alert('Could not save video', 'Try again.');
    return false;
  }
}

/** Post the clean clip as a Log post. Resolves the post id. */
export async function postClip(input: {
  uri: string;
  userId: string;
  checkInId: string | null;
  /** "Locked in 1h 52m · Studying" */
  body: string;
  onProgress?: (fraction: number) => void;
}): Promise<string> {
  const prepared = await prepareAgoraVideo({ uri: input.uri }, (p) => input.onProgress?.(p * 0.3));
  const key = await uploadAgoraVideo(prepared, (p) => input.onProgress?.(0.3 + p * 0.7));
  return createAgoraPost({
    body: input.body,
    userId: input.userId,
    // Friends-only by default (TL-1 T6). The clip screen has no audience picker on purpose: wider
    // audiences go through the full composer.
    visibility: 'friends',
    attachments: [
      ...(input.checkInId ? [{ kind: 'lockin' as const, ref_id: input.checkInId, key: null }] : []),
      { kind: 'video' as const, ref_id: null, key },
    ],
  });
}
