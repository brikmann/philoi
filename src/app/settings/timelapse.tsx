import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailRow, DetailSection, DetailSwitchRow, PrivacyLine, detailStyles } from '@/components/integrations/detail-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader } from '@/components/ui/space-kit';
import { FOCUS_NUDGE_ANDROID_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { withPermissionPrompt } from '@/lib/permission-prompt';
import { formatClipDuration } from '@/lib/timelapse/frames';
import { DEFAULT_TIMELAPSE_PREFS, getTimelapsePrefs, setTimelapsePrefs, type TimelapsePrefs } from '@/lib/timelapse/prefs';
import { deleteKeptClip, formatBytes, listKeptClips, type KeptClip } from '@/lib/timelapse/storage';

// Settings → Lock-in → Timelapse (TL-1 §5, mock T7). Free, like every lock-in feature.
//
// LOCAL-FIRST. Stills and clips live on this phone; only a clip someone POSTS is uploaded (through
// the Agora video pipeline). "Film my lock-ins" is the one permanent opt-out — Camera off on the
// lock-in screen is per session and never changes it.
//
// Block distracting apps reuses Focus Nudge (Screen Time on iPhone, the accessibility nudge on
// Android builds that carry it). No new entitlement.

type CameraState = 'granted' | 'denied' | 'unknown';

async function readCameraState(): Promise<CameraState> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const { Camera } = require('expo-camera') as typeof import('expo-camera');
    const p = await Camera.getCameraPermissionsAsync();
    if (p.granted) return 'granted';
    return p.canAskAgain ? 'unknown' : 'denied';
  } catch {
    return 'unknown';
  }
}

/** "Not now" on the in-app camera explainer leaves the system prompt unasked: ask it from here. */
async function askCamera(): Promise<CameraState> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import
    const { Camera } = require('expo-camera') as typeof import('expo-camera');
    const p = await withPermissionPrompt(() => Camera.requestCameraPermissionsAsync());
    if (p.granted) return 'granted';
    return p.canAskAgain ? 'unknown' : 'denied';
  } catch {
    return 'unknown';
  }
}

export default function TimelapseSettingsScreen() {
  const router = useRouter();
  const [prefs, setPrefs] = useState<TimelapsePrefs>(DEFAULT_TIMELAPSE_PREFS);
  const [clips, setClips] = useState<KeptClip[]>([]);
  const [manage, setManage] = useState(false);
  const [camera, setCamera] = useState<CameraState>('unknown');

  const load = useCallback(() => {
    void getTimelapsePrefs().then(setPrefs);
    void readCameraState().then(setCamera);
    try {
      setClips(listKeptClips());
    } catch {
      setClips([]);
    }
  }, []);
  useFocusEffect(load);

  const update = (patch: Partial<TimelapsePrefs>) => {
    setPrefs((p) => ({ ...p, ...patch }));
    void setTimelapsePrefs(patch);
  };

  const totalBytes = clips.reduce((n, c) => n + c.bytes, 0);
  const showBlocker = Platform.OS === 'ios' || (Platform.OS === 'android' && FOCUS_NUDGE_ANDROID_ENABLED);

  function confirmDelete(clip: KeptClip) {
    Alert.alert('Delete this clip?', 'It’s only on this phone, so it can’t be recovered. Posted copies stay posted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteKeptClip(clip.id);
          setClips((list) => list.filter((c) => c.id !== clip.id));
        },
      },
    ]);
  }

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Timelapse" subtitle="Lock-in · free" />
      <ScrollView contentContainerStyle={detailStyles.body}>
        <DetailSection>Your clips</DetailSection>
        <DetailRow
          title="Kept on this phone"
          sub="Clips stay on your phone until you post or save one. Only a posted clip is uploaded."
        />
        <DetailRow
          title="Clip storage"
          sub={clips.length ? `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'} · ${formatBytes(totalBytes)}` : 'No clips yet'}
          accessory={
            clips.length ? (
              <Pressable onPress={() => setManage((m) => !m)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Manage clips">
                <Text style={styles.manage}>{manage ? 'Done' : 'Manage'}</Text>
              </Pressable>
            ) : null
          }
        />
        {manage &&
          clips.map((clip) => (
            <DetailRow
              key={clip.id}
              title={clip.label}
              sub={`${clip.sessionSeconds ? `${formatClipDuration(clip.sessionSeconds)} → ` : ''}${clip.lengthS}s · ${formatBytes(clip.bytes)}${
                clip.createdAt ? ` · ${new Date(clip.createdAt).toLocaleDateString()}` : ''
              }`}
              accessory={
                <Pressable onPress={() => confirmDelete(clip)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Delete ${clip.label} clip`}>
                  <Icon name="trash" size={16} color={V2.dim} />
                </Pressable>
              }
            />
          ))}

        <DetailSection>While filming</DetailSection>
        {/* T7: each switch sits in its own card, like the rows above. */}
        <View style={styles.switchCard}>
          <DetailSwitchRow
            title="Film my lock-ins"
            sub="On: every lock-in starts on the camera. Off: lock-ins start as a plain timer."
            value={prefs.film}
            onChange={(film) => update({ film })}
          />
        </View>
        <View style={styles.switchCard}>
          <DetailSwitchRow title="Dim screen" value={prefs.dim} onChange={(dim) => update({ dim })} />
        </View>
        {showBlocker && (
          <DetailRow
            title="Block distracting apps"
            sub={Platform.OS === 'ios' ? 'Uses Screen Time on iPhone' : 'Uses Focus Nudge on Android'}
            onPress={() => router.push('/focus-nudge')}
          />
        )}
        {camera === 'unknown' && prefs.cameraAsked && prefs.film && (
          <DetailRow
            title="Camera is off for Philoi"
            sub="You chose a plain timer. Tap to let Philoi film your lock-ins."
            onPress={() => void askCamera().then(setCamera)}
          />
        )}
        {camera === 'denied' && (
          <DetailRow
            title="Camera is off for Philoi"
            sub="Lock-ins run as a plain timer. Turn the camera on in your phone’s settings to film them."
            onPress={() => void Linking.openSettings()}
          />
        )}

        <View style={styles.note}>
          <PrivacyLine>Philoi never records sound. Please don’t film people who haven’t agreed to it.</PrivacyLine>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  manage: { fontFamily: Fonts.black, fontSize: 12, color: '#FFB05A' },
  note: { marginTop: 8 },
  // Same box as detail-kit's DetailRow, so the switch rows read as cards (mock T7).
  switchCard: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
});
