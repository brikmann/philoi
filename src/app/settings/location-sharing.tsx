import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DetailRow, DetailSection, PrivacyLine, detailStyles } from '@/components/integrations/detail-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader } from '@/components/ui/space-kit';
import { Fonts } from '@/constants/theme';
import { fetchMyFriends, type Friend } from '@/lib/api/friends';
import {
  getMyLocationSharing,
  LiveLocationUnavailableError,
  setMyLocationSharing,
  shareLiveLocationWith,
  SHARING_MINUTES,
  SHARING_OFF,
  sharingMinutesLabel,
  stopLiveLocationSharing,
  type LocationSharingMode,
  type MyLocationSharing,
  type SharingMinutes,
} from '@/lib/api/live-location';
import { getErrorMessage } from '@/lib/errors';
import { refreshLocationSharing } from '@/lib/location/engine';

// Settings → Location sharing (spec 21 §C.1). Off (default) / Friends you choose / All friends, and a
// time limit: 15 min · 1 hr · 8 hr · until I turn it off. Every rule (friends only, expiry, Ghost
// hides you) is enforced by the 0326 RPCs; this screen only states the choice. Until 0326 is in prod
// every write throws LiveLocationUnavailableError and the screen says so instead of pretending.

const MODES: { mode: LocationSharingMode; title: string; sub: string }[] = [
  { mode: 'off', title: 'Off', sub: 'Nobody sees your live location.' },
  { mode: 'chosen', title: 'Friends you choose', sub: 'Only the friends you tick below.' },
  { mode: 'all', title: 'All friends', sub: 'Every accepted friend sees you on their map.' },
];

export default function LocationSharingScreen() {
  const [state, setState] = useState<MyLocationSharing>(SHARING_OFF);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(() => {
    let alive = true;
    Promise.all([getMyLocationSharing().catch(() => SHARING_OFF), fetchMyFriends().catch(() => [] as Friend[])]).then(
      ([s, f]) => {
        if (!alive) return;
        setState(s);
        setFriends([...f].sort((a, b) => a.display_name.localeCompare(b.display_name)));
        setLoading(false);
      }
    );
    return () => {
      alive = false;
    };
  }, []);
  useFocusEffect(load);

  async function run(fn: () => Promise<MyLocationSharing | void>) {
    setBusy(true);
    try {
      const next = await fn();
      setState(next ?? (await getMyLocationSharing()));
      setUnavailable(false);
    } catch (e) {
      if (e instanceof LiveLocationUnavailableError) setUnavailable(true);
      else Alert.alert('Could not update', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      // the map + foreground engine start or stop posting my position from this
      void refreshLocationSharing();
      setBusy(false);
    }
  }

  const pickMode = (mode: LocationSharingMode) =>
    run(async () => {
      if (mode === 'off') {
        // Ends every share and deletes my stored position; then record the choice.
        await stopLiveLocationSharing();
        return setMyLocationSharing('off', state.minutes);
      }
      return setMyLocationSharing(mode, state.minutes);
    });

  const pickMinutes = (minutes: SharingMinutes) =>
    run(async () => {
      const next = await setMyLocationSharing(state.mode, minutes);
      // Friends already chosen get the new limit too.
      if (state.mode === 'chosen') {
        for (const id of next.viewer_ids) await shareLiveLocationWith(id, minutes);
        return getMyLocationSharing();
      }
      return next;
    });

  const toggleFriend = (id: string) =>
    run(async () => {
      const chosen = new Set(state.viewer_ids);
      if (!chosen.has(id)) {
        await shareLiveLocationWith(id, state.minutes);
        return getMyLocationSharing();
      }
      // 0326 has no single-viewer revoke: stop everything, then re-share with the rest.
      chosen.delete(id);
      await stopLiveLocationSharing();
      await setMyLocationSharing('chosen', state.minutes);
      for (const v of chosen) await shareLiveLocationWith(v, state.minutes);
      return getMyLocationSharing();
    });

  const chosen = new Set(state.viewer_ids);

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Location sharing" subtitle="Live location · friends only" />
      {loading ? (
        <ActivityIndicator color={V2.dim} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={detailStyles.body}>
          {unavailable ? (
            <DetailRow title="Not switched on yet" sub="Live location sharing is coming to your campus soon." tag="Soon" tone="mid" />
          ) : null}

          <DetailSection>Who can see you</DetailSection>
          {MODES.map((m) => (
            <Choice
              key={m.mode}
              title={m.title}
              sub={m.sub}
              on={state.mode === m.mode}
              disabled={busy}
              onPress={() => (state.mode === m.mode ? undefined : void pickMode(m.mode))}
            />
          ))}

          {state.mode !== 'off' || (state.sharing_now && state.expires_at) ? <DetailSection>Time limit</DetailSection> : null}
          {/* A one-off share (Where u at? → Share for 1 hr) has its own end time, separate from the
              default below. Without this line the screen read "Until I turn it off" while a share
              that ends in an hour was running (2026-12-16 sim run). */}
          {state.sharing_now && state.expires_at ? (
            <Text style={styles.endsAt}>
              Sharing now · ends at{' '}
              {new Date(state.expires_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </Text>
          ) : null}
          {/* With sharing Off a highlighted "Until I turn it off" read as if something were on. */}
          {state.mode !== 'off' ? (
          <View style={styles.pills}>
            {SHARING_MINUTES.map((m) => {
              const on = state.minutes === m;
              return (
                <Pressable
                  key={String(m)}
                  disabled={busy || on}
                  onPress={() => void pickMinutes(m)}
                  style={[styles.pill, on && styles.pillOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: busy }}>
                  <Text style={[styles.pillText, on && styles.pillTextOn]}>{sharingMinutesLabel(m)}</Text>
                </Pressable>
              );
            })}
          </View>
          ) : null}

          {state.mode === 'chosen' ? (
            <>
              <DetailSection>Friends you choose</DetailSection>
              {friends.length === 0 ? (
                <DetailRow title="No friends yet" sub="Add friends to share your live location with them." />
              ) : (
                friends.map((f) => (
                  <Choice
                    key={f.friend_id}
                    title={f.display_name}
                    on={chosen.has(f.friend_id)}
                    disabled={busy}
                    check
                    onPress={() => void toggleFriend(f.friend_id)}
                  />
                ))
              )}
            </>
          ) : null}

          <View style={styles.note}>
            <PrivacyLine>
              Only friends you pick ever see your live location, and only until the time limit. Ghost mode on the map pauses it.
              Everyone else only sees how busy a spot is.
            </PrivacyLine>
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}

function Choice({
  title,
  sub,
  on,
  disabled,
  check = false,
  onPress,
}: {
  title: string;
  sub?: string;
  on: boolean;
  disabled: boolean;
  /** a checkbox (multi-select) rather than a radio */
  check?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.choice, on && styles.choiceOn, pressed && { opacity: 0.8 }]}
      accessibilityRole={check ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={title}>
      <View style={{ flex: 1 }}>
        <Text style={detailStyles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {sub ? <Text style={detailStyles.rowSub}>{sub}</Text> : null}
      </View>
      <View style={[check ? styles.box : styles.radio, on && styles.markOn]}>
        {on ? <Icon name="check" size={12} color={V2.ink} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  endsAt: { color: '#35d07f', fontSize: 13, fontWeight: '700', marginBottom: 8 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  choiceOn: { borderColor: V2.ember },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: V2.line, alignItems: 'center', justifyContent: 'center' },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: V2.line, alignItems: 'center', justifyContent: 'center' },
  markOn: { backgroundColor: V2.ember, borderColor: V2.ember },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card },
  pillOn: { backgroundColor: V2.ember, borderColor: V2.ember },
  pillText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  pillTextOn: { color: V2.ink },
  note: { marginTop: 8 },
});
