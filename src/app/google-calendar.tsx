import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { CalendarConsentDialog } from '@/components/calendar-consent-dialog';
import { EmberCta } from '@/components/identity-v2/onboarding-kit';
import { CalendarProof } from '@/components/integrations/calendar-proof';
import { V2 } from '@/components/identity-v2/tokens';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useGoogleCalendarConnection } from '@/hooks/use-google-calendar-connection';
import { getAddJoinedEvents, getShowFit, setAddJoinedEvents, setShowFit } from '@/lib/calendar-prefs';
import { getErrorMessage } from '@/lib/errors';
import { canWriteGoogleCalendar } from '@/lib/google-calendar';

// SETTINGS → INTEGRATIONS → GOOGLE CALENDAR (CORE-1 §0 / §A.7 / §E.21, mocks 18 + 29). A normal, FREE integration:
// no Plus badge, no lock, nothing here reads Philoi+.
//
// One Connect, then two switches:
//   "Show what fits my week" (read)  — Events matches club events against their calendar
//   "Add events I join"     (write)  — "Going + add to calendar" writes into a separate "Philoi"
//                                      calendar (calendar.app.created). ON by default.
// plus the destination row. If the grant predates the write scope (or they unticked it on Google's
// screen), turning "Add events I join" on reconnects to ask for it; until then joins use the
// .ics / template hand-off.

export default function GoogleCalendarSettingsScreen() {
  const { connected, accountEmail, loading, supported, connect, disconnect } = useGoogleCalendarConnection();
  const [showFit, setShowFitState] = useState(true);
  const [addJoined, setAddJoinedState] = useState(true);
  const [canWrite, setCanWrite] = useState<boolean | null>(null);
  const [consent, setConsent] = useState<null | { switching: boolean }>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [fit, add, write] = await Promise.all([getShowFit(), getAddJoinedEvents(), canWriteGoogleCalendar()]);
    setShowFitState(fit);
    setAddJoinedState(add);
    setCanWrite(write);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  async function runConnect() {
    setBusy(true);
    try {
      await connect();
      setConsent(null);
      await reload();
    } catch (e) {
      setConsent(null);
      Alert.alert('Couldn’t connect your calendar', getErrorMessage(e, 'Something went wrong — try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  async function runDisconnect() {
    setBusy(true);
    try {
      await disconnect();
      setConfirmDisconnect(false);
      await reload();
    } catch (e) {
      setConfirmDisconnect(false);
      Alert.alert('Couldn’t disconnect', getErrorMessage(e, 'Something went wrong — try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  function toggleFit(v: boolean) {
    setShowFitState(v);
    void setShowFit(v);
  }

  function toggleAdd(v: boolean) {
    setAddJoinedState(v);
    void setAddJoinedEvents(v);
    // Turning it on without the write scope on the grant: ask Google for it (same consent screen).
    if (v && connected && canWrite === false) setConsent({ switching: true });
  }

  const showConnected = supported && connected;
  const needsWriteScope = showConnected && addJoined && canWrite === false;

  return (
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Google Calendar" subtitle="Integrations · all free" />
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.card}>
          <View style={styles.headRow}>
            <View style={styles.icon}>
              <Icon name="calendar" size={18} color="#4f9bff" />
            </View>
            <View style={styles.flex}>
              <Text style={styles.name}>Google Calendar</Text>
              <Text style={styles.detail} numberOfLines={1}>
                {!supported
                  ? 'Coming soon on this build'
                  : showConnected
                    ? accountEmail
                      ? `Connected · ${accountEmail}`
                      : 'Connected'
                    : 'Not connected'}
              </Text>
            </View>
            {loading || busy ? <ActivityIndicator color={V2.ember} /> : null}
          </View>
          {supported && !showConnected && !loading ? (
            <EmberCta label="Connect" onPress={() => setConsent({ switching: false })} disabled={busy} style={styles.connect} />
          ) : null}
        </View>

        {showConnected ? (
          <>
            {/* CORE-1 §E.21 (mock 29): proof it's working, each row tappable. */}
            <CalendarProof showFit={showFit} />

            {/* Both switches and the destination are about club events, which only exist with
                CLUBS_ENABLED. With clubs off the calendar is only read for the coach. */}
            {CLUBS_ENABLED ? (
              <>
                <View style={styles.card}>
                  <SwitchRow
                    title="Show what fits my week"
                    sub="Reads times and titles for the next 3 weeks, only for you. Never shown to clubs or friends."
                    value={showFit}
                    onChange={toggleFit}
                  />
                  <View style={styles.divider} />
                  <SwitchRow
                    title="Add events I join"
                    sub="Into a separate “Philoi” calendar, with a 1-hour reminder. Never touches your other calendars."
                    value={addJoined}
                    onChange={toggleAdd}
                  />
                  {needsWriteScope ? (
                    <Pressable onPress={() => setConsent({ switching: true })} accessibilityRole="button" style={styles.allow}>
                      <Text style={styles.allowText}>Allow Philoi to add events</Text>
                      <Icon name="forward" size={12} color={V2.ember2} />
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.card}>
                  <Text style={styles.label}>Destination</Text>
                  <Text style={styles.name}>“Philoi” calendar</Text>
                  <Text style={styles.detail}>
                    {needsWriteScope
                      ? 'Not allowed yet — joins open your calendar app instead.'
                      : addJoined
                        ? `In ${accountEmail ?? 'your Google account'}. Created the first time you join an event.`
                        : 'Off — “Going + add to calendar” opens your calendar app instead.'}
                  </Text>
                </View>
              </>
            ) : null}

            <View style={styles.actions}>
              <Pressable onPress={() => setConsent({ switching: true })} disabled={busy} hitSlop={6} accessibilityRole="button">
                <Text style={styles.action}>Switch account</Text>
              </Pressable>
              <Text style={styles.actionDivider}>·</Text>
              <Pressable onPress={() => setConfirmDisconnect(true)} disabled={busy} hitSlop={6} accessibilityRole="button">
                <Text style={[styles.action, styles.actionDanger]}>Disconnect</Text>
              </Pressable>
            </View>
          </>
        ) : null}

        <View style={styles.privacy}>
          <Icon name="lock" size={13} color={V2.dim} />
          <Text style={styles.privacyText}>
            {CLUBS_ENABLED
              ? 'Your calendar is read only for you, on request. Clubs see a rounded “going” count, never who added an event or anything about your schedule.'
              : 'Your calendar is read only for you, on request. No one else ever sees anything about your schedule.'}
          </Text>
        </View>
      </ScrollView>

      <CalendarConsentDialog
        visible={consent !== null}
        switching={consent?.switching ?? false}
        busy={busy}
        onCancel={() => setConsent(null)}
        onContinue={() => void runConnect()}
      />

      <ConfirmDialog
        visible={confirmDisconnect}
        title="Disconnect Google Calendar?"
        body="Philoi will forget your calendar and revoke its access at Google. Events already in your “Philoi” calendar stay there."
        confirmLabel="Disconnect"
        busy={busy}
        onCancel={() => setConfirmDisconnect(false)}
        onConfirm={() => void runDisconnect()}
      />
    </Screen>
  );
}

function SwitchRow({ title, sub, value, onChange }: { title: string; sub: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text style={styles.name}>{title}</Text>
        <Text style={styles.detail}>{sub}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ false: V2.line, true: V2.ember }} thumbColor={V2.ink} accessibilityLabel={title} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  body: { paddingHorizontal: SPACE_GUTTER, paddingBottom: 40, gap: 12 },
  card: { padding: 14, borderRadius: 18, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 12, borderWidth: 1, borderColor: '#4f9bff66', backgroundColor: '#4f9bff22', alignItems: 'center', justifyContent: 'center' },
  name: { fontFamily: Fonts.bodyBold, fontSize: 14.5, color: V2.ink },
  detail: { fontFamily: Fonts.body, fontSize: 12, lineHeight: 16, color: V2.dim, marginTop: 2 },
  connect: { marginTop: 14 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  divider: { height: 1, backgroundColor: V2.line, marginVertical: 12 },
  allow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 10 },
  allowText: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: V2.ember2 },
  label: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, textTransform: 'uppercase', marginBottom: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  action: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: V2.dim },
  actionDanger: { color: V2.afterglow },
  actionDivider: { fontFamily: Fonts.body, fontSize: 12, color: V2.faint },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 4, paddingHorizontal: 2 },
  privacyText: { flex: 1, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, color: V2.dim },
});
