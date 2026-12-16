import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { Icon, type IconName } from '@/components/ui/icon';
import { useCampusVerified } from '@/hooks/use-campus-verified';
import { PRECISE_ACCURACY_M, useDeviceLocation } from '@/hooks/use-device-location';
import { useAfterglowMode } from '@/lib/afterglow-mode';
import { placeAt } from '@/lib/campus-geo';
import { AudienceSelector, PlacePicker, useLivePlaces, V2Section } from '@/components/v2/composer-blocks';
import { V2 } from '@/components/v2/tokens';
import { Fonts } from '@/constants/theme';
import { createAgoraPost } from '@/lib/api/agora';
import { setAgoraPostMeta } from '@/lib/api/agora-meta';
import {
  AGORA_VIDEO_MAX_SECONDS,
  AgoraVideoLimitError,
  prepareAgoraVideo,
  uploadAgoraVideo,
  type PreparedAgoraVideo,
} from '@/lib/api/agora-video';
import { fetchMyFriends, type Friend } from '@/lib/api/friends';
import { fetchMyPresence, fetchPlaceRadii } from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import type { AgoraAttachInput, AgoraVisibility } from '@/types/database';

// THE v2 COMPOSER (P1 · 07): opened from the Log's story rail ("Post", your avatar +) — it left the
// footer, whose center is Lock-in now (FEED_AND_NAV §4). Photo/video + caption, a campus-spot tag,
// tag friends and an audience dial. The building blocks (PlacePicker, AudienceSelector,
// useLivePlaces) live in components/v2/composer-blocks.tsx and are shared with the chat (+) picker.
//
// THE SPOT IS NEVER TYPED (§6). In order: an explicit pick (or "Post from here"), else where you're
// checked in, else AUTO-DETECTED from the device fix — snapped client-side to the registered venue
// whose radius contains it (lib/campus-geo placeAt, the same test set_presence runs). Precise-in,
// venue-out: the fix stays in memory; only the venue id is ever written. One tap changes or clears it.
// (Off-registry venues via Google Places / MKLocalSearch need maps keys + a native build — staged.)
//
// AFTERGLOW IS A MODE, not a per-post switch (§5): while the app-wide night mode is on, the post is
// an Afterglow post. set_agora_post_meta (0308) stamps the spot + Afterglow and re-checks the window
// server-side; if it refuses, the post still stands, untagged, and we say so rather than pretend.
//
// Tagging friends: agora_posts has no tag table yet, so a tag is written into the caption as
// "— with Sam, Priya". That is visible text, never a hidden claim. Per-photo tag approval (direction
// §7) arrives with a real tag table.
//
// The v1 composer (agora/compose.tsx, with lock-ins, achievements, anthems, links) is untouched.

const MAX_BODY = 1000;

export default function ComposeScreen() {
  const router = useRouter();
  const { session, profile } = useAuth();
  const userId = session?.user.id ?? null;
  const hasCampus = Boolean(profile?.university);

  const [body, setBody] = useState('');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [video, setVideo] = useState<PreparedAgoraVideo | null>(null);
  const [preparing, setPreparing] = useState<number | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  // "Post from here" on the Map's place sheet opens /compose?place=<placeId>&placeName=<name>: that
  // spot is seeded once at mount and counts as an explicit pick, so it wins over your presence place.
  const { place: placeParam } = useLocalSearchParams<{ place?: string; placeName?: string }>();
  const seededPlace = typeof placeParam === 'string' && placeParam.length > 0 ? placeParam : null;
  const [placeId, setPlaceId] = useState<string | null>(seededPlace);
  const [placeTouched, setPlaceTouched] = useState(seededPlace !== null);
  // Campus is the default only once the campus is verified. A brand-new account (school picked,
  // email not yet verified) defaulted to Campus, so its first post went campus-wide before the
  // person had chosen that (2026-12-16 sim run). They can still pick Campus themselves.
  const [audience, setAudience] = useState<AgoraVisibility>(
    hasCampus && profile?.university_email_verified ? 'campus' : 'friends'
  );
  const { on: afterglow, status: afterglowStatus } = useAfterglowMode();
  const [radii, setRadii] = useState<Map<string, number>>(() => new Map());
  const [friends, setFriends] = useState<Friend[]>([]);
  const [tagged, setTagged] = useState<string[]>([]);
  const [showTag, setShowTag] = useState(false);
  const [posting, setPosting] = useState(false);

  // A draft isn't thrown away by a stray swipe (sim QA 2026-12-16: swipe-down discarded a written
  // post with no ask). Swipe-to-dismiss is off while there's a draft; X and Android back ask first.
  // Posting sets leavingRef so the close after a successful post goes straight through.
  const navigation = useNavigation();
  const dirty = !!(body.trim() || photoUri || video);
  const dirtyRef = useRef(dirty);
  const leavingRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
    navigation.setOptions({ gestureEnabled: !dirty });
  }, [navigation, dirty]);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!dirtyRef.current || leavingRef.current) return;
        e.preventDefault();
        Alert.alert('Discard this post?', 'What you wrote and added will be lost.', [
          { text: 'Keep editing', style: 'cancel' },
          {
            text: 'Discard',
            style: 'destructive',
            onPress: () => {
              leavingRef.current = true;
              navigation.dispatch(e.data.action);
            },
          },
        ]);
      }),
    [navigation],
  );
  const [myPlaceId, setMyPlaceId] = useState<string | null>(null);

  // Campus spots tag a post only for a VERIFIED student: set_agora_post_meta checks the place against
  // my_verified_campus(), while place_live_counts also lists the profile's school for an unverified
  // account. Offering (or auto-detecting) those spots unverified only produced "Posted… the tag
  // didn't stick: that place is not on your campus" (QA3 compose B). So unverified: no spots, no
  // detection, no GPS watch — a quiet "verify to tag" line instead.
  const { verified: campusVerified, canVerify, verifyRoute } = useCampusVerified();
  const { places, loading: placesLoading } = useLivePlaces(campusVerified);

  // Pre-select where you're checked in (once, and only until you touch the picker yourself).
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    fetchMyPresence(userId)
      .then((m) => {
        if (alive) setMyPlaceId(m?.place_id ?? null);
      })
      .catch(() => {});
    fetchMyFriends()
      .then((f) => {
        if (alive) setFriends(f);
      })
      .catch(() => {});
    fetchPlaceRadii()
      .then((r) => {
        if (alive) setRadii(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId]);

  // Auto-detect (§6): watch the fix only while nothing better has decided the spot.
  const autoDetecting = !placeTouched && placeId === null && myPlaceId === null && places.length > 0;
  const { fix } = useDeviceLocation(autoDetecting);
  // Only a building-level fix may tag a spot: venues are 19–116 m across, so a 100 m fix tagged the
  // neighbour. (An unknown accuracy is still trusted, as before; iOS/Android always report one.)
  const detected =
    fix && (fix.accuracy == null || fix.accuracy <= PRECISE_ACCURACY_M) ? placeAt(fix.lat, fix.lng, places, radii) : null;

  const effectivePlace = !campusVerified
    ? null
    : placeTouched
      ? placeId
      : (placeId ?? myPlaceId ?? detected?.place_id ?? null);
  const placeSource: 'picked' | 'checkin' | 'detected' | null = !effectivePlace
    ? null
    : placeTouched || placeId
      ? 'picked'
      : myPlaceId
        ? 'checkin'
        : 'detected';
  const taggedNames = useMemo(
    () => friends.filter((f) => tagged.includes(f.friend_id)).map((f) => f.display_name),
    [friends, tagged]
  );

  const canPost = Boolean(body.trim() || photoUri || video) && !posting && preparing === null;

  // Library picks on Android go through the system photo picker, which needs no permission (SDK 57
  // docs: "No permissions request is necessary for launching the image library"); asking for one
  // there can only add a dialog or a false refusal. iOS still asks: it needs library access to hand
  // back the original video file.
  async function mediaAccess(from: 'camera' | 'library'): Promise<boolean> {
    if (from === 'camera') return (await ImagePicker.requestCameraPermissionsAsync()).granted;
    if (Platform.OS !== 'ios') return true;
    return (await ImagePicker.requestMediaLibraryPermissionsAsync()).granted;
  }

  async function pickPhoto(from: 'camera' | 'library') {
    if (!(await mediaAccess(from))) {
      Alert.alert(from === 'camera' ? 'Camera access needed' : 'Photo access needed', 'Turn it on in Settings to add a photo.');
      return;
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85, allowsEditing: true };
    const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setVideo(null);
    setPhotoUri(a.uri);
  }

  async function pickVideo(from: 'camera' | 'library') {
    if (!(await mediaAccess(from))) {
      Alert.alert(from === 'camera' ? 'Camera access needed' : 'Video access needed', 'Turn it on in Settings to add a video.');
      return;
    }
    // videoMaxDuration only bounds RECORDING (and the iOS trim UI); a library pick can be any length,
    // so the 60 s / 50 MB rules are enforced by prepareAgoraVideo below for both sources alike.
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['videos'],
      videoMaxDuration: AGORA_VIDEO_MAX_SECONDS,
      allowsEditing: Platform.OS === 'ios',
    };
    const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setPhotoUri(null);
    setVideo(null);
    setPreparing(0);
    try {
      setVideo(await prepareAgoraVideo({ uri: a.uri, durationMs: a.duration }, setPreparing));
    } catch (e) {
      Alert.alert(e instanceof AgoraVideoLimitError ? 'Too long' : 'Could not add video', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      setPreparing(null);
    }
  }

  // A sheet, not an Alert: Android's AlertDialog has three slots and RN slices the button list to
  // three, so the old 4-item Alert silently dropped "Video library" there (QA3 compose A).
  const [mediaSheet, setMediaSheet] = useState(false);
  const mediaOptions: { key: string; icon: IconName; label: string; run: () => void }[] = [
    { key: 'take-photo', icon: 'camera', label: 'Take photo', run: () => void pickPhoto('camera') },
    { key: 'upload-photo', icon: 'photo', label: 'Upload photo', run: () => void pickPhoto('library') },
    // Web: no video (react-native-compressor has no browser build). Photos only.
    ...(Platform.OS === 'web'
      ? []
      : [
          { key: 'take-video', icon: 'video' as const, label: 'Record video', run: () => void pickVideo('camera') },
          { key: 'upload-video', icon: 'video' as const, label: 'Upload video', run: () => void pickVideo('library') },
        ]),
  ];
  // iOS cannot present the picker while the sheet's Modal is still animating out, so there the
  // choice runs from onDismiss; Android (and web) can run it straight away.
  const pendingMedia = useRef<(() => void) | null>(null);
  function chooseMedia() {
    setMediaSheet(true);
  }
  function pickFromSheet(run: () => void) {
    setMediaSheet(false);
    if (Platform.OS === 'ios') pendingMedia.current = run;
    else run();
  }
  function onMediaSheetDismiss() {
    const run = pendingMedia.current;
    pendingMedia.current = null;
    run?.();
  }

  // Close the sheet back to wherever it opened over. A cold deep link has nothing beneath it, so it
  // lands on the Log instead of a back() that goes nowhere.
  function close() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  async function post() {
    if (!userId || !canPost) return;
    setPosting(true);
    try {
      const attachments: AgoraAttachInput[] = [];
      if (video) {
        setUploading(0);
        const key = await uploadAgoraVideo(video, setUploading);
        attachments.push({ kind: 'video', ref_id: null, key });
      }
      const withLine = taggedNames.length ? `\n— with ${taggedNames.join(', ')}` : '';
      const text = `${body.trim()}${withLine}`.trim().slice(0, MAX_BODY);
      const id = await createAgoraPost({ userId, body: text || null, photoUri, visibility: audience, attachments });
      try {
        await setAgoraPostMeta(id, { placeId: effectivePlace, afterglow });
      } catch (e) {
        Alert.alert('Posted', `Your post is up, but the tag didn’t stick: ${getErrorMessage(e, 'unknown error')}`);
      }
      leavingRef.current = true;
      close();
    } catch (e) {
      Alert.alert('Could not post', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      setPosting(false);
      setUploading(null);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {/* Header options live in the root _layout (FIX-A). Never set them from in here: an in-screen
          <Stack.Screen> with an inline options object re-applies `presentation` on every render. */}
      <View style={styles.header}>
        <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close">
          <Ionicons name="close" size={24} color={V2.ink} />
        </Pressable>
        <Text style={styles.title}>New post</Text>
        <Pressable
          onPress={post}
          disabled={!canPost}
          accessibilityRole="button"
          style={[styles.postBtn, !canPost && { opacity: 0.45 }]}>
          {posting ? (
            <ActivityIndicator color={V2.ctaInk} size="small" />
          ) : (
            <Text style={styles.postText}>Post</Text>
          )}
        </Pressable>
      </View>

      {/* Dragging the form puts the keyboard away: with it up on iOS, Audience and Tag friends
          sat under it with no way down to them (2026-12-16 sim run). */}
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
        {/* media */}
        <Pressable onPress={chooseMedia} style={styles.media} accessibilityRole="button" accessibilityLabel="Add photo or video">
          {photoUri ? (
            <Image source={{ uri: photoUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : video ? (
            <Image source={{ uri: video.posterUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : null}
          {preparing !== null ? (
            <View style={styles.mediaOverlay}>
              <ActivityIndicator color={V2.ink} />
              <Text style={styles.mediaHint}>Preparing clip… {Math.round(preparing * 100)}%</Text>
            </View>
          ) : uploading !== null ? (
            <View style={styles.mediaOverlay}>
              <Text style={styles.mediaHint}>Uploading… {Math.round(uploading * 100)}%</Text>
            </View>
          ) : !photoUri && !video ? (
            <View style={styles.mediaEmpty}>
              <View style={styles.mediaIcons}>
                <Ionicons name="camera" size={22} color={V2.ember2} />
                <Ionicons name="videocam" size={22} color="#ff5fa2" />
              </View>
              <Text style={styles.mediaHint}>Photo or video · up to {AGORA_VIDEO_MAX_SECONDS}s</Text>
            </View>
          ) : (
            <Pressable
              onPress={() => {
                setPhotoUri(null);
                setVideo(null);
              }}
              style={styles.removeMedia}
              accessibilityLabel="Remove media">
              <Ionicons name="close" size={16} color={V2.ink} />
            </Pressable>
          )}
          {video && preparing === null && uploading === null ? (
            <View style={styles.videoTag}>
              <Ionicons name="play" size={11} color={V2.ink} />
              <Text style={styles.videoTagText}>{Math.round(video.durationS)}s</Text>
            </View>
          ) : null}
        </Pressable>

        <TextInput
          value={body}
          onChangeText={setBody}
          placeholder="What’s happening on campus?"
          placeholderTextColor={V2.dim}
          multiline
          maxLength={MAX_BODY - 80}
          style={styles.caption}
        />

        <V2Section>Campus spot</V2Section>
        {campusVerified ? (
          <PlacePicker
            value={effectivePlace}
            places={places}
            loading={placesLoading}
            onChange={(id) => {
              setPlaceTouched(true);
              setPlaceId(id);
            }}
          />
        ) : canVerify ? (
          <Pressable
            onPress={() => router.push(verifyRoute)}
            style={styles.verifyRow}
            accessibilityRole="button"
            accessibilityLabel="Verify your campus email to tag campus places">
            <Icon name="campus" size={15} color={V2.dim} />
            <Text style={styles.verifyText}>Verify your campus email to tag campus places</Text>
            <Icon name="forward" size={13} color={V2.dim} />
          </Pressable>
        ) : (
          <Text style={styles.fine}>Campus places can be tagged once your school can be verified.</Text>
        )}
        {placeSource === 'detected' || placeSource === 'checkin' ? (
          <Text style={styles.fine}>
            {placeSource === 'detected' ? 'Auto-detected from where you are.' : 'From your check-in.'} Not here? Tap
            another spot, or tap it again to clear.
          </Text>
        ) : null}

        <V2Section right={<Text style={styles.sectionAction}>{tagged.length ? `${tagged.length} tagged` : ''}</Text>}>
          Tag friends
        </V2Section>
        <Pressable onPress={() => setShowTag((s) => !s)} style={styles.tagRow} accessibilityRole="button">
          <Ionicons name="pricetag" size={15} color={V2.legend} />
          <Text style={styles.tagText} numberOfLines={1}>
            {taggedNames.length ? `with ${taggedNames.join(', ')}` : 'Who’s in this?'}
          </Text>
          <Ionicons name={showTag ? 'chevron-up' : 'chevron-down'} size={16} color={V2.dim} />
        </Pressable>
        {showTag ? (
          friends.length === 0 ? (
            <Text style={styles.fine}>Add friends to tag them.</Text>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingVertical: 8 }}>
              {friends.map((f) => {
                const on = tagged.includes(f.friend_id);
                return (
                  <Pressable
                    key={f.friend_id}
                    onPress={() => setTagged((t) => (on ? t.filter((x) => x !== f.friend_id) : [...t, f.friend_id]))}
                    style={[styles.friend, on && { opacity: 1 }]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}>
                    <View style={[styles.friendRing, on && { borderColor: V2.legend }]}>
                      <MatchAvatar name={f.display_name} avatarUrl={f.avatar_url} size={40} />
                    </View>
                    <Text style={styles.friendName} numberOfLines={1}>
                      {f.display_name.split(' ')[0]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )
        ) : null}

        <V2Section>Audience</V2Section>
        <AudienceSelector value={audience} onChange={setAudience} campusAvailable={hasCampus} />

        {/* Afterglow is the app-wide night mode now (the moon on the Log), not a switch per post. */}
        {afterglow ? (
          <View style={styles.afterglowBanner} accessibilityLabel={`Posting to Afterglow, ${afterglowStatus.label}`}>
            <Icon name="moon" size={15} color="#ff8fc4" />
            <Text style={styles.afterglowText}>Posting to Afterglow · {afterglowStatus.label}</Text>
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={mediaSheet}
        transparent
        animationType="fade"
        onRequestClose={() => setMediaSheet(false)}
        onDismiss={onMediaSheetDismiss}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setMediaSheet(false)} accessibilityLabel="Close">
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>Add to your post</Text>
            {mediaOptions.map((o) => (
              <Pressable
                key={o.key}
                onPress={() => pickFromSheet(o.run)}
                style={styles.sheetRow}
                accessibilityRole="button"
                accessibilityLabel={o.label}>
                <Icon name={o.icon} size={18} color={V2.ink} />
                <Text style={styles.sheetRowText}>{o.label}</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => setMediaSheet(false)}
              style={[styles.sheetRow, styles.sheetCancel]}
              accessibilityRole="button"
              accessibilityLabel="Cancel">
              <Text style={styles.sheetCancelText}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: V2.bg },
  afterglowBanner: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,.4)',
    backgroundColor: 'rgba(185,139,255,.08)',
  },
  afterglowText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: '#f4f0ff' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: V2.line,
  },
  title: { color: V2.ink, fontSize: 16, fontFamily: Fonts.black },
  postBtn: { backgroundColor: V2.ember, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 8, minWidth: 68, alignItems: 'center' },
  postText: { color: V2.ctaInk, fontFamily: Fonts.bodyExtraBold, fontSize: 14 },
  body: { padding: 16, paddingBottom: 48 },
  media: {
    height: 220,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: V2.line,
    borderStyle: 'dashed',
    backgroundColor: V2.card,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaEmpty: { alignItems: 'center', gap: 8 },
  mediaIcons: { flexDirection: 'row', gap: 14 },
  mediaOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(5,3,12,0.55)', alignItems: 'center', justifyContent: 'center', gap: 6 },
  mediaHint: { color: V2.dim, fontSize: 12.5, fontWeight: '600' },
  removeMedia: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(5,3,12,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoTag: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(5,3,12,0.7)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  videoTagText: { color: V2.ink, fontSize: 11, fontWeight: '700' },
  caption: { color: V2.ink, fontSize: 16, minHeight: 72, marginTop: 14, textAlignVertical: 'top' },
  sectionAction: { color: V2.legend, fontSize: 11.5, fontWeight: '700' },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: V2.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  tagText: { color: V2.ink, fontSize: 13.5, flex: 1 },
  fine: { color: V2.dim, fontSize: 12, marginTop: 6 },
  verifyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  verifyText: { color: V2.dim, fontSize: 12.5, flex: 1 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(5,3,12,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: V2.cardSolid,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
  },
  grabber: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginBottom: 10 },
  sheetTitle: { color: V2.ink, fontFamily: Fonts.black, fontSize: 15, marginBottom: 6 },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: V2.line,
  },
  sheetRowText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  sheetCancel: { justifyContent: 'center', borderBottomWidth: 0, marginTop: 4 },
  sheetCancelText: { color: V2.dim, fontFamily: Fonts.bodyBold, fontSize: 15 },
  friend: { alignItems: 'center', width: 54, opacity: 0.75 },
  friendRing: { borderWidth: 2, borderColor: 'transparent', borderRadius: 24, padding: 1 },
  friendName: { color: V2.ink, fontSize: 11, marginTop: 4 },
});
