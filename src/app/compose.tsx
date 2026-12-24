import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import type { SupabaseClient } from '@supabase/supabase-js';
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
import { announceAgoraPost } from '@/lib/agora-just-posted';
import { metresBetween, placeAt } from '@/lib/campus-geo';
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
import { channelKey, createCampfirePost, fetchMyFeedChannels, type FeedChannel } from '@/lib/api/feed-channels';
import { createForestPost } from '@/lib/api/forests';
import { fetchMyFriends, type Friend } from '@/lib/api/friends';
import { fetchMyPresence, fetchPlaceRadii, type LivePlace } from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import type { ComposerLane } from '@/lib/compose/open-composer';
import { getErrorMessage } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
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
// The v1 composer (agora/compose.tsx, with lock-ins, achievements, anthems, links) is legacy now:
// reached only from share-intake / agora/import (26 §E).
//
// 26 §E · ONE COMPOSER, WITH A LANE. Every "+ Post" opens this screen: the bottom bar, the Log, a
// Circle's "+ Post" and a Room (lib/compose/open-composer → ?lane=forest|campfire|room&laneId=
// &laneName=; the older ?forestId= / ?campfireId= / ?roomId= params are read too). The lane is the
// "Posting to" row: preset by whoever opened the composer, tappable to change (Your Log, or one of
// your circles / campfires / rooms). With a lane, Share writes through create_forest_post (a
// Circle) or create_campfire_post (a campfire, and a Room, which IS a `groups` row, 0297), whose
// reach is the room's members — so the audience dial steps aside. Without one, create_agora_post
// with the dial, exactly as before. Media upload and set_agora_post_meta are unchanged either way.
//
// 26 §H · OFF-CAMPUS. A precise fix that is on no campus spot AND more than OFF_CAMPUS_M past the
// edge of every one presets the spot to "Off-campus", and the post is stamped p_off_campus=true
// (0344). Precise-in, boolean-out: no coordinate is ever written. The picker always offers
// Off-campus and No location as explicit rows, unverified accounts included (they still get no
// campus spots). A server without 0344 refuses the new argument; the tag call is then retried
// without it, so the post and any spot tag still land.

const MAX_BODY = 1000;

/** Past every campus spot's own radius by this much (and a building-level fix) = off campus. A
 *  walk between buildings stays within it, so a fix between two spots is never called off campus. */
const OFF_CAMPUS_M = 300;

type Lane = { kind: ComposerLane['kind']; id: string; name: string };

const LANE_WORD: Record<Lane['kind'], string> = { forest: 'Circle', campfire: 'Campfire', room: 'Room' };

/** What the composer was opened with: openComposer's lane, else the legacy per-kind params. */
function laneFromParams(p: Record<string, string | undefined>): Lane | null {
  const kind = p.lane;
  if ((kind === 'forest' || kind === 'campfire' || kind === 'room') && p.laneId) {
    return { kind, id: p.laneId, name: p.laneName || `this ${LANE_WORD[kind].toLowerCase()}` };
  }
  if (p.forestId) return { kind: 'forest', id: p.forestId, name: p.forestName || 'this circle' };
  if (p.roomId) return { kind: 'room', id: p.roomId, name: p.roomName || 'this room' };
  if (p.campfireId) return { kind: 'campfire', id: p.campfireId, name: p.campfireName || 'this campfire' };
  return null;
}

// set_agora_post_meta's p_off_campus (0344) is not in the generated types until the DB agent lands.
const db = supabase as unknown as SupabaseClient;

/**
 * Stamp the spot / Afterglow / Off-campus on a just-created post. p_off_campus is sent only when
 * true, and a server without 0344 (PGRST202 / 42883: no such signature) is asked again without it.
 */
async function tagPost(postId: string, meta: { placeId: string | null; afterglow: boolean; offCampus: boolean }): Promise<void> {
  if (meta.offCampus) {
    const { error } = await db.rpc('set_agora_post_meta', {
      p_post_id: postId,
      p_place_id: meta.placeId,
      p_afterglow: meta.afterglow,
      p_off_campus: true,
    });
    if (!error) return;
    if (error.code !== 'PGRST202' && error.code !== '42883') throw error;
  }
  await setAgoraPostMeta(postId, { placeId: meta.placeId, afterglow: meta.afterglow });
}

/** Off campus = a precise fix outside every spot's radius by more than OFF_CAMPUS_M. */
function isOffCampus(fix: { lat: number; lng: number }, places: LivePlace[], radii: Map<string, number>): boolean {
  if (places.length === 0) return false;
  return places.every((p) => metresBetween(p.lat, p.lng, fix.lat, fix.lng) - (radii.get(p.place_id) ?? 80) > OFF_CAMPUS_M);
}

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
  const params = useLocalSearchParams<{
    place?: string;
    placeName?: string;
    lane?: string;
    laneId?: string;
    laneName?: string;
    forestId?: string;
    forestName?: string;
    campfireId?: string;
    campfireName?: string;
    roomId?: string;
    roomName?: string;
  }>();
  const placeParam = params.place;
  const seededPlace = typeof placeParam === 'string' && placeParam.length > 0 ? placeParam : null;
  // 26 §E · where the post goes. Null = Your Log (the audience dial decides who sees it).
  const [lane, setLane] = useState<Lane | null>(() => laneFromParams(params));
  const [laneSheet, setLaneSheet] = useState(false);
  const [channels, setChannels] = useState<FeedChannel[] | null>(null);
  // 26 §H · an explicit Off-campus / No location pick. Null = a spot, or let detection decide.
  const [locPick, setLocPick] = useState<'off' | 'none' | null>(null);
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
  const preciseFix = fix && (fix.accuracy == null || fix.accuracy <= PRECISE_ACCURACY_M) ? fix : null;
  const detected = preciseFix ? placeAt(preciseFix.lat, preciseFix.lng, places, radii) : null;
  // §H · the same precise fix, on no spot and well clear of all of them.
  const detectedOff = Boolean(preciseFix && !detected && isOffCampus(preciseFix, places, radii));

  const effectivePlace = !campusVerified || locPick !== null
    ? null
    : placeTouched
      ? placeId
      : (placeId ?? myPlaceId ?? detected?.place_id ?? null);
  const autoOff = locPick === null && !placeTouched && effectivePlace === null && detectedOff;
  const offCampus = locPick === 'off' || autoOff;
  const noLocation = !offCampus && effectivePlace === null && (locPick === 'none' || placeTouched);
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

  // The "Posting to" sheet lists your circles and campfires / rooms — the Log's channel list.
  function openLaneSheet() {
    setLaneSheet(true);
    if (channels !== null) return;
    fetchMyFeedChannels()
      .then(setChannels)
      .catch(() => setChannels([]));
  }

  function chooseLane(next: Lane | null) {
    setLane(next);
    setLaneSheet(false);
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
      let id: string;
      if (lane?.kind === 'forest') {
        id = await createForestPost({ forestId: lane.id, userId, body: text || null, photoUri, attachments });
        announceAgoraPost({ id, itemType: 'post', channel: channelKey({ kind: 'forest', id: lane.id }) });
      } else if (lane) {
        // A Room is a `groups` row (0297): it posts into its channel exactly like a campfire.
        id = await createCampfirePost({ campfireId: lane.id, userId, body: text || null, photoUri, attachments });
        announceAgoraPost({ id, itemType: 'post', channel: channelKey({ kind: 'campfire', id: lane.id }) });
      } else {
        id = await createAgoraPost({ userId, body: text || null, photoUri, visibility: audience, attachments });
      }
      try {
        await tagPost(id, { placeId: effectivePlace, afterglow, offCampus });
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
          accessibilityLabel={lane ? `Share to ${lane.name}` : 'Share'}
          style={[styles.postBtn, !canPost && { opacity: 0.45 }]}>
          {posting ? (
            <ActivityIndicator color={V2.ctaInk} size="small" />
          ) : (
            <Text style={styles.postText}>Share</Text>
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

        {/* 26 §E · Posting to (mock §2 phone 3): preset by whoever opened the composer, tap to change. */}
        <Pressable
          onPress={openLaneSheet}
          style={styles.laneRow}
          accessibilityRole="button"
          accessibilityLabel={`Posting to ${lane ? lane.name : 'your Log'}. Change`}>
          <LaneMark kind={lane?.kind ?? null} />
          <View style={styles.flex1}>
            <Text style={styles.laneLabel}>Posting to</Text>
            <Text style={styles.laneName} numberOfLines={1}>
              {lane ? lane.name : 'Your Log'}
            </Text>
          </View>
          <Icon name="forward" size={14} color={V2.dim} />
        </Pressable>

        <V2Section>Campus spot</V2Section>
        {campusVerified ? (
          <PlacePicker
            value={effectivePlace}
            places={places}
            loading={placesLoading}
            onChange={(id) => {
              setPlaceTouched(true);
              setPlaceId(id);
              // Tapping the lit spot again clears it: that is "No location", said out loud below.
              setLocPick(id ? null : 'none');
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
        {/* 26 §H · the two explicit rows (mock §3 phone 3). Everyone gets them, verified or not. */}
        <LocRow
          icon={<Ionicons name="home-outline" size={16} color={offCampus ? V2.ember2 : V2.dim} />}
          title="Off-campus"
          sub={autoOff ? 'Auto: you’re not at a campus spot' : 'Not at a campus spot'}
          on={offCampus}
          onPress={() => {
            setPlaceTouched(true);
            setPlaceId(null);
            setLocPick(locPick === 'off' ? 'none' : 'off');
          }}
        />
        <LocRow
          icon={<MaterialIcons name="location-off" size={16} color={noLocation ? V2.ember2 : V2.dim} />}
          title="No location"
          on={noLocation}
          onPress={() => {
            setPlaceTouched(true);
            setPlaceId(null);
            setLocPick('none');
          }}
        />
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
        {lane ? (
          // A lane's reach is the lane (0274 / 0277): there is no dial to set.
          <Text style={styles.fine}>
            {lane.kind === 'forest' ? `Lands in ${lane.name}’s Posts.` : `Only ${lane.name}’s members see it.`} Change
            “Posting to” to post to your Log instead.
          </Text>
        ) : (
          <AudienceSelector value={audience} onChange={setAudience} campusAvailable={hasCampus} />
        )}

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

      <Modal visible={laneSheet} transparent animationType="fade" onRequestClose={() => setLaneSheet(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setLaneSheet(false)} accessibilityLabel="Close">
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>Posting to</Text>
            <ScrollView style={styles.laneList}>
              <LaneOption kind={null} name="Your Log" sub="Your audience picks who sees it" on={!lane} onPress={() => chooseLane(null)} />
              {/* The lane you came in with stays offered even before (or without) the list loading. */}
              {lane && !(channels ?? []).some((c) => c.id === lane.id) ? (
                <LaneOption kind={lane.kind} name={lane.name} sub={LANE_WORD[lane.kind]} on onPress={() => setLaneSheet(false)} />
              ) : null}
              {channels === null ? (
                <ActivityIndicator color={V2.dim} style={{ marginVertical: 14 }} />
              ) : (
                channels.map((c) => {
                  // A seeded Room keeps its word; the channel list itself only knows campfire | forest.
                  const kind: Lane['kind'] = c.kind === 'forest' ? 'forest' : lane?.id === c.id ? lane.kind : 'campfire';
                  return (
                    <LaneOption
                      key={`${c.kind}:${c.id}`}
                      kind={kind}
                      name={c.name}
                      sub={`${LANE_WORD[kind]} · ${c.member_count.toLocaleString()} ${c.member_count === 1 ? 'member' : 'members'}`}
                      on={lane?.id === c.id}
                      onPress={() => chooseLane({ kind, id: c.id, name: c.name })}
                    />
                  );
                })
              )}
              {channels !== null && channels.length === 0 ? (
                <Text style={styles.fine}>Join a circle or a campfire to post into it.</Text>
              ) : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

/** Circle = purple rounded square · Room = green live dot · Campfire = ember flame (27 §1). */
function LaneMark({ kind }: { kind: Lane['kind'] | null }) {
  if (kind === 'forest') {
    return (
      <View style={[styles.laneMark, { backgroundColor: 'rgba(185,139,255,0.16)', borderRadius: 9 }]}>
        <Icon name="forest" size={15} color={V2.legend} />
      </View>
    );
  }
  if (kind === 'room') {
    return (
      <View style={[styles.laneMark, { backgroundColor: 'rgba(53,208,127,0.12)' }]}>
        <View style={styles.liveDot} />
      </View>
    );
  }
  if (kind === 'campfire') {
    return (
      <View style={[styles.laneMark, { backgroundColor: 'rgba(255,122,47,0.14)' }]}>
        <Icon name="campfire" size={15} color={V2.ember} />
      </View>
    );
  }
  return (
    <View style={[styles.laneMark, { backgroundColor: 'rgba(255,255,255,0.06)' }]}>
      <Icon name="person" size={15} color={V2.ink} />
    </View>
  );
}

function LaneOption({
  kind,
  name,
  sub,
  on,
  onPress,
}: {
  kind: Lane['kind'] | null;
  name: string;
  sub: string;
  on: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.sheetRow} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={name}>
      <LaneMark kind={kind} />
      <View style={styles.flex1}>
        <Text style={styles.sheetRowText} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.laneSub} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      {on ? <Icon name="check" size={16} color={V2.ember2} /> : null}
    </Pressable>
  );
}

function LocRow({ icon, title, sub, on, onPress }: { icon: React.ReactNode; title: string; sub?: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.locRow, on && styles.locRowOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={title}>
      <View style={styles.locIcon}>{icon}</View>
      <View style={styles.flex1}>
        <Text style={styles.locTitle}>{title}</Text>
        {sub ? <Text style={styles.laneSub}>{sub}</Text> : null}
      </View>
      {on ? <Icon name="check" size={15} color={V2.ember2} /> : null}
    </Pressable>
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
  flex1: { flex: 1 },
  laneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  laneLabel: { color: V2.dim, fontSize: 11.5, fontFamily: Fonts.bodySemiBold },
  laneName: { color: V2.ink, fontSize: 14, fontFamily: Fonts.bodyBold },
  laneSub: { color: V2.dim, fontSize: 11.5, marginTop: 1 },
  laneMark: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#35d07f' },
  laneList: { maxHeight: 420 },
  locRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  locRowOn: { backgroundColor: 'rgba(255,122,61,0.08)' },
  locIcon: { width: 22, alignItems: 'center' },
  locTitle: { color: V2.ink, fontSize: 13.5, fontFamily: Fonts.bodyBold },
});
