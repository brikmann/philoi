import { Alert } from 'react-native';

import { createAgoraPost, deleteAgoraPost, fetchAgoraItem } from '@/lib/api/agora';
import { itemVideo, prepareAgoraVideo, uploadAgoraVideo } from '@/lib/api/agora-video';
import { withPermissionPrompt } from '@/lib/permission-prompt';
import {
  canShareComposedToInstagram,
  canShareToInstagramStories,
  shareComposedToInstagram,
  shareStickerToInstagram,
} from '@/lib/story-sticker/share';

// TL-1 §4 / T5–T6 + 22_FIX §D · where a finished clip can go. Never automatic: every path here
// starts from a tap on the clip screen (TL-1 §6 "never auto-post").
//
// The clip handed in is the ONE file encoded for the chosen length × ink, with the lock-in card
// already burned into every frame (or clean, for the None ink). Save, Post and Story all use it.
//
//   Share to story  SHARE-1 Part B when the build has it (the clip as backgroundVideo, no sticker:
//                   the card is already in the video); otherwise the sticker-only Instagram hand-off
//                   (the card as a static PNG with its final values); the clip to the share sheet
//                   only when Instagram can't take either.
//   Save            the clip into the camera roll.
//   Post            the clip through the existing Agora video pipeline as a Log post, with the
//                   lock-in attached. Friends-only by default, reportable, deleted with the account
//                   like any post (0279 / 0280).

/**
 * Share to story. With SHARE-1 Part B in the build: the clip as Instagram's backgroundVideo (one
 * hand-off through story-sticker/share.ts, the single native call site). Without it: the
 * sticker-only path — Instagram opens with the card; the person adds the clip from their camera
 * roll. Only when Instagram can't take either does the clip go to the share sheet.
 */
export async function shareClipToStory(input: {
  clipUri: string;
  /** The static final-values card, for the sticker-only fallback. Null for the None ink. */
  stickerUri: () => Promise<string | null>;
}): Promise<'composed' | 'sticker' | 'system'> {
  if (canShareComposedToInstagram()) {
    const ok = await shareComposedToInstagram({ stickerUri: null, backgroundUri: input.clipUri, backgroundIsVideo: true });
    if (ok) return 'composed';
  }
  if (canShareToInstagramStories()) {
    const sticker = await input.stickerUri();
    if (sticker && (await shareStickerToInstagram(sticker))) return 'sticker';
  }
  await shareClipSystem(input.clipUri);
  return 'system';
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

/**
 * The clip reached the server but the post did not come out as a clip (26 §G): no video snapshot
 * with a poster frame, or the lock-in fell off. The half-post is taken back down before this is
 * thrown, so the clip screen's "Couldn't post the clip" retry starts clean instead of leaving a
 * text-only "Locked in 1h 52m" card on the Log.
 */
export class ClipPostIncompleteError extends Error {}

/** Post the clip as a Log post. Resolves the post id. */
export async function postClip(input: {
  uri: string;
  userId: string;
  checkInId: string | null;
  /** "Locked in 1h 52m · Studying" */
  body: string;
  onProgress?: (fraction: number) => void;
}): Promise<string> {
  const prepared = await prepareAgoraVideo({ uri: input.uri }, (p) => input.onProgress?.(p * 0.3));
  // uploadAgoraVideo throws on a failed PUT (video or poster), so a failed upload never reaches
  // createAgoraPost: the clip screen shows its retry and nothing is posted.
  const key = await uploadAgoraVideo(prepared, (p) => input.onProgress?.(0.3 + p * 0.7));
  const id = await createAgoraPost({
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
  await assertClipPosted(id, input.checkInId !== null);
  return id;
}

/**
 * Read the post back and check it carries BOTH halves: the `video` attachment with its
 * poster_key (what AgoraVideoTile needs, else every card falls back to the text StudyMoment) and,
 * when the session had a check-in, the `lockin` attachment. A read that fails is not proof of a
 * bad post, so only a post we could read and found short is taken down.
 */
async function assertClipPosted(postId: string, wantLockin: boolean): Promise<void> {
  let item: Awaited<ReturnType<typeof fetchAgoraItem>>;
  try {
    item = await fetchAgoraItem(postId, 'post');
  } catch (e) {
    console.warn('[timelapse] could not read the clip post back:', e);
    return;
  }
  if (!item) return;
  const hasVideo = itemVideo(item) !== null;
  const hasLockin = (item.attachments ?? []).some((a) => a?.kind === 'lockin');
  if (hasVideo && (hasLockin || !wantLockin)) return;
  try {
    await deleteAgoraPost(postId);
  } catch (e) {
    console.warn('[timelapse] could not take down the incomplete clip post:', e);
  }
  throw new ClipPostIncompleteError(
    hasVideo ? 'The lock-in didn’t attach to the clip.' : 'The clip didn’t attach to the post.'
  );
}
