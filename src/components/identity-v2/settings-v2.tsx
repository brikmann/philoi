import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter, type Href } from 'expo-router';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DevTools } from '@/components/dev-tools';
import { FacultyAndVenuePrivacyRows } from '@/components/faculty/privacy-targeting-rows';
import { CONTACT_EMAIL, FeedbackSheet } from '@/components/feedback-sheet';
import { TextInput } from '@/components/ui/text-input';
import { Toggle } from '@/components/ui/toggle';
import { Fonts } from '@/constants/theme';
import { useEntitlement } from '@/hooks/use-entitlement';
import { useMyGroups } from '@/hooks/use-my-groups';
import { setActivityStatusPrefs } from '@/lib/api/friend-activity';
import { deleteMyAccount } from '@/lib/api/groups';
import { setLiveStatusPrefs, type LiveStatusPrefs } from '@/lib/api/presence';
import { setMyPhotoVisibility } from '@/lib/api/profile';
import { rankVisibilityOf, setRankVisibility } from '@/lib/api/privacy';
import { track } from '@/lib/analytics';
import { fetchMyPatternsShare, setMyPatternsShare, type PatternsShare } from '@/lib/api/friend-patterns';
import { useAuth } from '@/lib/auth/auth-context';
import { revokeAppleSignInBestEffort } from '@/lib/auth/providers';
import { isSpotifySupported } from '@/lib/spotify';
import { restorePurchases } from '@/lib/billing';
import { resetCoachMarks } from '@/lib/coach-marks';
import { getErrorMessage } from '@/lib/errors';
import { resetTutorial } from '@/lib/tutorial';
import type { PhotoVisibility, RankVisibility } from '@/types/database';

import { SectionLabel } from './profile-v2';
import { V2Card } from './renderers';
import { V2, V2_RADIUS } from './tokens';

// SETTINGS v2 (agents/16, PHILOI_v2_DIRECTION §6 Settings, §7 consent spine). Behind UI_V2; the
// production screen in src/app/settings.tsx is untouched and still what ships with the flag off.
//
//   ① Presence & privacy — first, ember-bordered (§7).
//   ② Your stuff        — Archive first, then Customize, Shop / Philoi+.
//   ③ Account           — the existing account rows, same handlers/RPCs as the production screen.
//   ④ Log out.

type IconName = ComponentProps<typeof Ionicons>['name'];

// ── map presence prefs (no backend yet) ────────────────────────────────────────────────────────
// TODO(presence 0308): the map presence backend (show-on-map, ghost mode, location audience) is
// being built in another session. Until its RPC lands these persist on-device only, under the keys
// below, and nothing server-side reads them. When 0308 ships, swap readMapPrefs/writeMapPrefs for
// the RPC and migrate the stored values once.
type LocationAudience = 'mutuals' | 'close' | 'nobody';
type MapPrefs = { showOnMap: boolean; ghostMode: boolean; locationAudience: LocationAudience };

const MAP_PREF_KEYS = {
  showOnMap: 'philoi.v2.presence.show_on_map',
  ghostMode: 'philoi.v2.presence.ghost_mode',
  locationAudience: 'philoi.v2.presence.location_audience',
} as const;

// Opt-in by default (§7: presence is opt-in): off the map until you turn it on.
const MAP_PREF_DEFAULTS: MapPrefs = { showOnMap: false, ghostMode: false, locationAudience: 'mutuals' };

async function readMapPrefs(): Promise<MapPrefs> {
  try {
    const [map, ghost, audience] = await Promise.all([
      AsyncStorage.getItem(MAP_PREF_KEYS.showOnMap),
      AsyncStorage.getItem(MAP_PREF_KEYS.ghostMode),
      AsyncStorage.getItem(MAP_PREF_KEYS.locationAudience),
    ]);
    return {
      showOnMap: map == null ? MAP_PREF_DEFAULTS.showOnMap : map === '1',
      ghostMode: ghost == null ? MAP_PREF_DEFAULTS.ghostMode : ghost === '1',
      locationAudience:
        audience === 'mutuals' || audience === 'close' || audience === 'nobody'
          ? audience
          : MAP_PREF_DEFAULTS.locationAudience,
    };
  } catch {
    return MAP_PREF_DEFAULTS;
  }
}

function writeMapPref<K extends keyof MapPrefs>(key: K, value: MapPrefs[K]) {
  const raw = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
  AsyncStorage.setItem(MAP_PREF_KEYS[key], raw).catch(() => {});
}

// ── photo consent → the existing photo_visibility column ──────────────────────────────────────
// §7's off / friends / public maps onto the three values the production "Who can see my photos"
// sheet already writes, so the two screens never disagree.
const PHOTO_OPTIONS: { value: PhotoVisibility; label: string }[] = [
  { value: 'private', label: 'Off' },
  { value: 'campfires', label: 'Friends' },
  { value: 'everyone', label: 'Public' },
];

const LOCATION_OPTIONS: { value: LocationAudience; label: string }[] = [
  { value: 'mutuals', label: 'Friends' },
  { value: 'close', label: 'Close friends' },
  { value: 'nobody', label: 'Nobody' },
];

// profiles.rank_visibility (0217) still governs who sees you on the Board (board-v2 reads the same
// dial), so the control stays — only the retired word "rank" goes (economy v2: ranks are retired).
const BOARD_VISIBILITY_OPTIONS: { value: RankVisibility; label: string }[] = [
  { value: 'public', label: 'Everyone' },
  { value: 'friends', label: 'Friends' },
  { value: 'private', label: 'Just me' },
];

const PATTERNS_OPTIONS: { value: PatternsShare; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'friends', label: 'Friends' },
];

const DELETE_CONFIRM_WORD = 'DELETE';

// ── primitives ──────────────────────────────────────────────────────────────────────────────
function RowBody({ icon, label, sub, danger }: { icon: IconName; label: string; sub?: string; danger?: boolean }) {
  return (
    <>
      <View style={[styles.tile, danger && styles.tileDanger]}>
        <Ionicons name={icon} size={17} color={danger ? '#ff6b6b' : V2.ember2} />
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, danger && styles.danger]}>{label}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
    </>
  );
}

function NavRow({
  icon,
  label,
  sub,
  value,
  danger,
  chevron = true,
  onPress,
}: {
  icon: IconName;
  label: string;
  sub?: string;
  value?: string;
  danger?: boolean;
  chevron?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}>
      <RowBody icon={icon} label={label} sub={sub} danger={danger} />
      {value ? <Text style={styles.rowValue}>{value}</Text> : null}
      {chevron ? <Ionicons name="chevron-forward" size={15} color={V2.faint} /> : null}
    </Pressable>
  );
}

function ToggleRow({
  icon,
  label,
  sub,
  value,
  onChange,
  disabled,
}: {
  icon: IconName;
  label: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={[styles.row, disabled && styles.disabled]}>
      <RowBody icon={icon} label={label} sub={sub} />
      <Toggle value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label} />
    </View>
  );
}

function Segmented<T extends string>({
  icon,
  label,
  sub,
  options,
  value,
  onChange,
  disabled,
}: {
  icon: IconName;
  label: string;
  sub?: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <View style={[styles.segBlock, disabled && styles.disabled]}>
      <View style={styles.segHead}>
        <RowBody icon={icon} label={label} sub={sub} />
      </View>
      <View style={styles.seg} accessibilityRole="radiogroup">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              disabled={disabled}
              onPress={() => onChange(o.value)}
              style={[styles.segItem, on && styles.segItemOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled }}
              accessibilityLabel={`${label}: ${o.label}`}>
              <Text style={[styles.segText, on && styles.segTextOn]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

function Group({ children }: { children: ReactNode }) {
  return <V2Card style={styles.group}>{children}</V2Card>;
}

// ── screen ──────────────────────────────────────────────────────────────────────────────────
export function SettingsV2() {
  const router = useRouter();
  const { session, profile, signOut, refreshProfile } = useAuth();
  const { groups } = useMyGroups();
  const { devOverride, setDevOverride } = useEntitlement();

  // Real, server-backed privacy (same RPCs/columns as the production screen) — optimistic with
  // rollback, because a control left showing "hidden" after a failed write is a lie about privacy.
  const [photoVisibility, setPhotoVisibilityState] = useState<PhotoVisibility>(profile?.photo_visibility ?? 'campfires');
  const [boardVisibility, setBoardVisibilityState] = useState<RankVisibility>(rankVisibilityOf(profile));
  const [livePrefs, setLivePrefsState] = useState<Required<LiveStatusPrefs>>({
    show_live_status: profile?.show_live_status ?? true,
    show_live_activity: profile?.show_live_activity ?? true,
    show_last_active: profile?.show_last_active ?? true,
  });

  // 0323 · activity status (CORE-1 §F, mock 37). Absent columns read as their defaults.
  const [activityPrefs, setActivityPrefsState] = useState({
    show_online: profile?.show_online ?? true,
    show_now_playing: profile?.show_now_playing ?? false,
  });

  // Local-only map presence — TODO(presence 0308).
  const [mapPrefs, setMapPrefs] = useState<MapPrefs>(MAP_PREF_DEFAULTS);
  useEffect(() => {
    let live = true;
    readMapPrefs().then((p) => live && setMapPrefs(p));
    return () => {
      live = false;
    };
  }, []);

  // PLUS §3f (F3) · Who can see my patterns. Off by default; sharing is free, seeing needs Plus.
  const [patternsShare, setPatternsShareState] = useState<PatternsShare>('off');
  useEffect(() => {
    const uid = session?.user.id;
    if (!uid) return;
    let live = true;
    fetchMyPatternsShare(uid)
      .then((v) => live && setPatternsShareState(v))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [session?.user.id]);

  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleting, setDeleting] = useState(false);

  function setMapPref<K extends keyof MapPrefs>(key: K, value: MapPrefs[K]) {
    setMapPrefs((p) => ({ ...p, [key]: value }));
    writeMapPref(key, value);
  }

  function handlePhoto(next: PhotoVisibility) {
    if (next === photoVisibility) return;
    const prev = photoVisibility;
    setPhotoVisibilityState(next);
    setMyPhotoVisibility(next).catch(() => setPhotoVisibilityState(prev));
  }

  function handleBoardVisibility(next: RankVisibility) {
    if (next === boardVisibility) return;
    const prev = boardVisibility;
    setBoardVisibilityState(next);
    setRankVisibility(next)
      .then(() => refreshProfile?.())
      .catch(() => setBoardVisibilityState(prev));
  }

  function handlePatternsShare(next: PatternsShare) {
    if (next === patternsShare) return;
    const prev = patternsShare;
    setPatternsShareState(next);
    setMyPatternsShare(next).catch(() => {
      setPatternsShareState(prev);
      Alert.alert('Couldn’t save that', 'Your patterns setting didn’t change. Try again in a moment.');
    });
  }

  function handleLivePref(key: keyof LiveStatusPrefs, value: boolean) {
    if (!session?.user.id) return;
    const prev = livePrefs;
    setLivePrefsState({ ...prev, [key]: value });
    setLiveStatusPrefs(session.user.id, { [key]: value })
      .then(() => refreshProfile?.())
      .catch(() => setLivePrefsState(prev));
  }

  function handleActivityPref(key: 'show_online' | 'show_now_playing', value: boolean) {
    if (!session?.user.id) return;
    const prev = activityPrefs;
    setActivityPrefsState({ ...prev, [key]: value });
    setActivityStatusPrefs(session.user.id, { [key]: value })
      .then(() => refreshProfile?.())
      .catch(() => setActivityPrefsState(prev));
  }

  function handleEmailUs() {
    Linking.openURL(`mailto:${CONTACT_EMAIL}`).catch(() => {
      Alert.alert('No mail app found', `Email us at ${CONTACT_EMAIL} and we'll pick it up from there.`);
    });
  }

  async function handleRestore() {
    try {
      const { restoredPass } = await restorePurchases();
      Alert.alert(
        restoredPass ? 'Restored' : 'Nothing to restore',
        restoredPass
          ? 'Your purchase is back on this device.'
          : 'No previous purchase was found for this account.'
      );
    } catch (e) {
      Alert.alert('Couldn’t restore', getErrorMessage(e, 'Something went wrong.'));
    }
  }

  function handleReplayTutorial() {
    track('coach_marks_reset', {});
    void (async () => {
      // Both resets awaited before navigating — see the production screen for why the order matters.
      await resetCoachMarks();
      await resetTutorial(session?.user?.id ?? null).catch(() => {});
      router.replace('/');
    })();
  }

  async function handleConfirmDelete() {
    setDeleting(true);
    try {
      await revokeAppleSignInBestEffort(session?.user);
      await deleteMyAccount();
      setDeleteOpen(false);
      await signOut({ forget: true });
    } catch (e) {
      Alert.alert('Could not delete account', getErrorMessage(e, 'Try again or contact support@philoi.app.'));
    } finally {
      setDeleting(false);
    }
  }

  const deleteArmed = deleteText.trim().toUpperCase() === DELETE_CONFIRM_WORD;
  const displayName = profile?.display_name ?? 'Your profile';
  const ghost = mapPrefs.ghostMode;
  const campusValue = profile?.university_email_verified
    ? 'Verified'
    : profile?.university
      ? profile?.university_domain
        ? 'Not verified'
        : 'No domain'
      : 'Not set';

  return (
    <View style={styles.root}>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={22} color={V2.ink} />
          </Pressable>
          <Text style={styles.title}>Settings</Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView contentContainerStyle={styles.scroll}>
          {/* ① PRESENCE & PRIVACY — first, its own ember-bordered group (§6, §7). */}
          <View style={styles.privacyCard}>
            <View style={styles.privacyHead}>
              <Ionicons name="shield-checkmark" size={16} color={V2.ember} />
              <Text style={styles.privacyTitle}>PRESENCE & PRIVACY</Text>
            </View>

            <ToggleRow
              icon="location"
              label="Show me on the map"
              sub="Venue-level only (“at the Library”), never exact GPS. Mutual friends only."
              value={mapPrefs.showOnMap}
              onChange={(v) => setMapPref('showOnMap', v)}
              disabled={ghost}
            />
            <Divider />
            <ToggleRow
              icon="eye-off"
              label="Ghost mode"
              sub="Vanish from the map right now. Your dot goes stale and expires — never a permanent pin."
              value={ghost}
              onChange={(v) => setMapPref('ghostMode', v)}
            />
            <Divider />
            <Segmented
              icon="people"
              label="Who can see my location"
              sub="Mutual follows only — no one-way tracking."
              options={LOCATION_OPTIONS}
              value={mapPrefs.locationAudience}
              onChange={(v) => setMapPref('locationAudience', v)}
              disabled={ghost || !mapPrefs.showOnMap}
            />
            <Divider />
            <Segmented
              icon="camera"
              label="Photo consent"
              sub="Who sees your photos and recaps you're in. Afterglow shows consented faces only."
              options={PHOTO_OPTIONS}
              value={photoVisibility}
              onChange={handlePhoto}
            />
            <Divider />
            <ToggleRow
              icon="radio"
              label="Show when I'm locked in or online"
              sub="A live badge under your name across your verified campus."
              value={livePrefs.show_live_status}
              onChange={(v) => handleLivePref('show_live_status', v)}
            />
            <Divider />
            <ToggleRow
              icon="book"
              label="Show what I'm locked in on"
              sub="Adds the discipline. Off = just “Locked in”."
              value={livePrefs.show_live_activity}
              onChange={(v) => handleLivePref('show_live_activity', v)}
            />
            <Divider />
            <ToggleRow
              icon="time"
              label="Show “last active” to friends"
              sub="Reciprocal — hide yours and you can't see theirs."
              value={livePrefs.show_last_active}
              onChange={(v) => handleLivePref('show_last_active', v)}
            />
            <Divider />
            <Segmented
              icon="ribbon"
              label="Who sees me on the Board"
              sub="Your XP is identical either way — this only hides you."
              options={BOARD_VISIBILITY_OPTIONS}
              value={boardVisibility}
              onChange={handleBoardVisibility}
            />
            <Divider />
            <Segmented
              icon="analytics"
              label="Who can see my patterns"
              sub="Friends who have Philoi+ can compare with you."
              options={PATTERNS_OPTIONS}
              value={patternsShare}
              onChange={handlePatternsShare}
            />
            <Text style={styles.patternsNote}>
              If on, friends see: your term grid, total hours, study vs training split and your best focus time. Never
              shared: where you lock in, anything synced from Strava, health data, your calendar, or today’s live activity.
            </Text>
            {/* CORE-1 §C (mock 12): faculty targeting, the dark venue-insights switch, Download your data. */}
            <FacultyAndVenuePrivacyRows />
          </View>

          {/* CORE-1 §F (mock 37, 0323): Privacy → Activity status. Friends only; every gate is in
              friend_activity. The listening switch is the same column as Spotify → "On my profile
              while I'm listening", shown only in builds that carry Spotify. */}
          <SectionLabel>Activity status</SectionLabel>
          <Group>
            <ToggleRow
              icon="ellipse"
              label="Show when I'm online"
              sub="Friends see a green dot when you're on Philoi. Turn it off and you won't see theirs either."
              value={activityPrefs.show_online}
              onChange={(v) => handleActivityPref('show_online', v)}
            />
            {isSpotifySupported() ? (
              <>
                <Divider />
                <ToggleRow
                  icon="musical-notes"
                  label="Show what I'm listening to"
                  sub="A music note next to your name while Spotify is playing. Friends can tap it to see the song."
                  value={activityPrefs.show_now_playing}
                  onChange={(v) => handleActivityPref('show_now_playing', v)}
                />
              </>
            ) : null}
          </Group>
          <Text style={styles.patternsNote}>
            Only friends ever see these. Philoi doesn&apos;t keep a history of when you were online or what you played.
          </Text>

          {/* ② YOUR STUFF — Archive first. */}
          <SectionLabel>Your stuff</SectionLabel>
          <Group>
            <NavRow
              icon="albums"
              label="Archive"
              sub="Weeks · Posts"
              onPress={() => router.push('/archive' as Href)}
            />
            <Divider />
            <NavRow icon="color-palette" label="Customize" sub="Card, flare, badge" onPress={() => router.push('/loadout')} />
            <Divider />
            {/* TL-1 T7: Settings → Lock-in → Timelapse — the permanent "Film my lock-ins" switch. */}
            <NavRow
              icon="videocam"
              label="Timelapse"
              sub="Film my lock-ins · clips on this phone"
              onPress={() => router.push('/settings/timelapse' as Href)}
            />
            <Divider />
            <NavRow icon="sparkles" label="Philoi+" onPress={() => router.push('/paywall')} />
            {/* No Shop row: the shop is retired under ECONOMY_V2 (always on with UI_V2) and /shop
                only redirects to /loadout, which is the Customize row above. */}
          </Group>

          {/* ③ ACCOUNT — the production screen's rows and handlers. */}
          <SectionLabel>Account</SectionLabel>
          <Group>
            <NavRow
              icon="person-circle"
              label="Edit profile"
              sub={profile?.handle ? `${displayName} · @${profile.handle}` : displayName}
              onPress={() => router.push('/edit-profile')}
            />
            <Divider />
            <NavRow
              icon="notifications"
              label="Notifications"
              sub="Categories, quiet hours, daily reminder"
              onPress={() => router.push('/settings-notifications')}
            />
            <Divider />
            <NavRow icon="link" label="Integrations" sub={isSpotifySupported() ? 'Strava, Spotify, calendar' : 'Strava, health, calendar'} onPress={() => router.push('/connected-apps')} />
            <Divider />
            <NavRow icon="heart" label="Fitness trackers" onPress={() => router.push('/fitness-trackers')} />
            <Divider />
            <NavRow icon="resize" label="Height & weight" onPress={() => router.push('/body-metrics')} />
            <Divider />
            <NavRow icon="school" label="Campus" value={campusValue} onPress={() => router.push('/campus')} />
            <Divider />
            <NavRow icon="navigate" label="Location sharing" sub="Live location with friends you choose" onPress={() => router.push('/settings/location-sharing' as Href)} />
            <Divider />
            <NavRow icon="ban" label="Blocked users" onPress={() => router.push('/blocked-users')} />
          </Group>

          <Group>
            <NavRow icon="create" label="Send feedback" chevron={false} onPress={() => setFeedbackOpen(true)} />
            <Divider />
            <NavRow icon="mail" label="Email us" value={CONTACT_EMAIL} chevron={false} onPress={handleEmailUs} />
            <Divider />
            <NavRow
              icon="heart-circle"
              label="Talk to someone"
              sub="Support if things feel heavy"
              onPress={() => router.push('/support')}
            />
            <Divider />
            <NavRow icon="play-circle" label="Replay tutorial & tips" chevron={false} onPress={handleReplayTutorial} />
          </Group>

          <Group>
            <NavRow
              icon="document-text"
              label="Privacy Policy"
              onPress={() => Linking.openURL('https://philoi.app/privacy.html')}
            />
            <Divider />
            <NavRow
              icon="document-text"
              label="Terms of Service"
              onPress={() => Linking.openURL('https://philoi.app/terms.html')}
            />
            <Divider />
            <NavRow
              icon="shield"
              label="Child Safety Standards"
              onPress={() => Linking.openURL('https://philoi.app/child-safety.html')}
            />
            <Divider />
            {/* Apple requires Restore to be reachable from Settings. */}
            <NavRow icon="refresh" label="Restore purchases" chevron={false} onPress={handleRestore} />
            <Divider />
            <NavRow
              icon="trash"
              label="Delete account"
              danger
              chevron={false}
              onPress={() => {
                setDeleteText('');
                setDeleteOpen(true);
              }}
            />
          </Group>

          {/* ④ LOG OUT */}
          <Pressable
            style={({ pressed }) => [styles.logout, pressed && styles.pressed]}
            onPress={() => signOut()}
            accessibilityRole="button">
            <Ionicons name="log-out-outline" size={18} color={V2.ink} />
            <Text style={styles.logoutText}>Log out</Text>
          </Pressable>
          <Pressable onPress={() => signOut({ forget: true })} accessibilityRole="button" hitSlop={6}>
            <Text style={styles.forget}>Log out & forget this device</Text>
          </Pressable>

          <DevTools devOverride={devOverride} setDevOverride={setDevOverride} groups={groups} isDev={Boolean(profile?.is_dev)} />
        </ScrollView>
      </SafeAreaView>

      <FeedbackSheet visible={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

      {/* Delete account — irreversible, so an explicit typed confirm, never a single tap. */}
      <Modal visible={deleteOpen} transparent animationType="fade" onRequestClose={() => setDeleteOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => !deleting && setDeleteOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>Delete account</Text>
            <Text style={styles.sheetSub}>
              This permanently deletes your profile, posts, photos, streaks and XP, and your campfire memberships. It
              can&apos;t be undone.
            </Text>
            <Text style={styles.sheetSub}>
              Type <Text style={styles.confirmWord}>{DELETE_CONFIRM_WORD}</Text> to confirm.
            </Text>
            <TextInput
              value={deleteText}
              onChangeText={setDeleteText}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder={DELETE_CONFIRM_WORD}
              editable={!deleting}
            />
            <Pressable
              disabled={!deleteArmed || deleting}
              onPress={handleConfirmDelete}
              style={[styles.deleteBtn, (!deleteArmed || deleting) && styles.disabled]}
              accessibilityRole="button">
              <Text style={styles.deleteBtnText}>{deleting ? 'Deleting…' : 'Permanently delete my account'}</Text>
            </Pressable>
            <Pressable disabled={deleting} onPress={() => setDeleteOpen(false)} style={styles.cancelBtn} accessibilityRole="button">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
  headerSpacer: { width: 22 },
  title: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18 },
  scroll: { paddingHorizontal: 16, paddingBottom: 120, gap: 12 },

  privacyCard: {
    borderRadius: V2_RADIUS.card,
    borderWidth: 1.5,
    borderColor: V2.ember + '80',
    backgroundColor: 'rgba(255,122,47,0.06)',
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 6,
    marginTop: 4,
  },
  privacyHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  privacyTitle: { color: V2.ember2, fontFamily: Fonts.black, fontSize: 12.5, letterSpacing: 1.2 },

  group: { paddingVertical: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
  tile: {
    width: 32,
    height: 32,
    borderRadius: V2_RADIUS.tile - 2,
    backgroundColor: V2.cardSolid,
    borderWidth: 1,
    borderColor: V2.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileDanger: { backgroundColor: 'rgba(255,107,107,0.12)', borderColor: 'rgba(255,107,107,0.35)' },
  rowText: { flex: 1, gap: 2 },
  rowLabel: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  rowSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12, lineHeight: 16 },
  rowValue: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5, flexShrink: 1 },
  danger: { color: '#ff6b6b' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: V2.line, marginLeft: 44 },

  segBlock: { paddingVertical: 11, gap: 10 },
  patternsNote: { color: V2.faint, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, paddingBottom: 10 },
  segHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  seg: {
    flexDirection: 'row',
    backgroundColor: V2.bgDeep,
    borderRadius: V2_RADIUS.pill,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 3,
    marginLeft: 44,
  },
  segItem: { flex: 1, paddingVertical: 7, borderRadius: V2_RADIUS.pill, alignItems: 'center' },
  segItemOn: { backgroundColor: V2.ember },
  segText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 12.5 },
  segTextOn: { color: V2.onEmber, fontFamily: Fonts.bodyBold },

  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: V2_RADIUS.card,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    marginTop: 6,
  },
  logoutText: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 15 },
  forget: { color: V2.faint, fontFamily: Fonts.bodySemiBold, fontSize: 12.5, textAlign: 'center', paddingVertical: 4 },

  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: V2.cardSolid,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: V2.line,
    padding: 18,
    paddingBottom: 34,
    gap: 10,
  },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: V2.line, marginBottom: 4 },
  sheetTitle: { color: V2.ink, fontFamily: Fonts.black, fontSize: 18 },
  sheetSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 13, lineHeight: 19 },
  confirmWord: { color: V2.ink, fontFamily: Fonts.bodyBold },
  deleteBtn: { marginTop: 6, paddingVertical: 14, borderRadius: V2_RADIUS.pill, backgroundColor: '#e5484d', alignItems: 'center' },
  deleteBtnText: { color: '#fff', fontFamily: Fonts.bodyBold, fontSize: 14.5 },
  cancelBtn: { paddingVertical: 12, alignItems: 'center' },
  cancelText: { color: V2.dim, fontFamily: Fonts.bodySemiBold, fontSize: 14 },
});
