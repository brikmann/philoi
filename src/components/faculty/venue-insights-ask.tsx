import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { V2 } from '@/components/identity-v2/tokens';
import { Icon, type IconName } from '@/components/ui/icon';
import { VENUE_INSIGHTS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useActiveSession } from '@/lib/active-session-context';
import { fetchMyPrivacyPrefs, setMyPrivacyPrefs } from '@/lib/api/places-faculty';

// THE VENUE-INSIGHTS ASK (CORE-1 §C, mock 13). Shown ONCE, full screen, right after location has been
// allowed. There is no separate onboarding location step in this app: location is first asked on the
// Map, so the Map mounts this with `locationGranted`, which covers new and existing accounts alike.
//
//   · Flag-gated: with VENUE_INSIGHTS_ENABLED false (this build) it renders nothing and reads nothing.
//   · Once only: both buttons stamp profiles.venue_insights_asked_at; once stamped it never shows again.
//   · Equal weight: two identical buttons, nothing preselected. The stored value stays FALSE unless
//     they tap "Turn on". "Not now" is never re-asked; the switch lives in Settings → Privacy.
//   · Never during a lock-in.

const POINTS: { icon: IconName; text: string }[] = [
  { icon: 'eye', text: 'They see busy hours, never you' },
  { icon: 'everyone', text: 'Only groups of 20+ people' },
  { icon: 'shield', text: 'Never health, fitness or study data' },
  { icon: 'gear', text: 'Change it any time in Settings' },
];

export function VenueInsightsAsk({ userId, locationGranted }: { userId: string | null; locationGranted: boolean }) {
  const { session: lockIn } = useActiveSession();
  const [due, setDue] = useState(false);
  const [saving, setSaving] = useState<null | 'on' | 'off'>(null);

  const eligible = VENUE_INSIGHTS_ENABLED && Boolean(userId) && locationGranted;

  useEffect(() => {
    if (!eligible || !userId) return;
    let live = true;
    fetchMyPrivacyPrefs(userId).then((p) => {
      // Null = the columns aren't on this database yet: never ask.
      if (live && p && !p.venue_insights_asked_at) setDue(true);
    });
    return () => {
      live = false;
    };
  }, [eligible, userId]);

  async function answer(turnOn: boolean) {
    setSaving(turnOn ? 'on' : 'off');
    try {
      await setMyPrivacyPrefs(turnOn ? { venueInsightsOptIn: true, markAsked: true } : { markAsked: true });
    } catch {
      // Close anyway; an unstamped ask may come back once on a later open, which is the honest outcome
      // of a write that didn't land. Nothing was turned on.
    } finally {
      setSaving(null);
      setDue(false);
    }
  }

  if (!eligible || !due || lockIn) return null;

  return (
    <Modal visible animationType="fade" onRequestClose={() => void answer(false)}>
      <SafeAreaView style={styles.root}>
        <View style={styles.body}>
          <View style={styles.badge}>
            <Icon name="pin" size={26} color={V2.ember2} />
          </View>
          <Text style={styles.title}>Help places near campus know when it’s busy?</Text>
          <Text style={styles.sub}>Cafés and gyms around campus see when students usually show up, so they can plan for you.</Text>
          <View style={styles.points}>
            {POINTS.map((p) => (
              <View key={p.text} style={styles.point}>
                <Icon name={p.icon} size={16} color={V2.dim} />
                <Text style={styles.pointText}>{p.text}</Text>
              </View>
            ))}
          </View>
        </View>
        <View style={styles.buttons}>
          {([
            { on: true, label: 'Turn on' },
            { on: false, label: 'Not now' },
          ] as const).map((b) => (
            <Pressable
              key={b.label}
              disabled={saving !== null}
              onPress={() => void answer(b.on)}
              style={({ pressed }) => [styles.btn, pressed && styles.pressed]}
              accessibilityRole="button">
              {saving === (b.on ? 'on' : 'off') ? (
                <ActivityIndicator color={V2.ink} />
              ) : (
                <Text style={styles.btnText}>{b.label}</Text>
              )}
            </Pressable>
          ))}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: V2.bg },
  body: { flex: 1, paddingHorizontal: 24, justifyContent: 'center' },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  title: { fontFamily: Fonts.black, fontSize: 24, lineHeight: 30, color: V2.ink },
  sub: { fontFamily: Fonts.body, fontSize: 14.5, lineHeight: 21, color: V2.dim, marginTop: 10 },
  points: { marginTop: 22, gap: 12 },
  point: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pointText: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: V2.ink, flex: 1 },
  // Equal weight on purpose (mock 13): same shape, same colour, side by side, nothing preselected.
  buttons: { flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingBottom: 16 },
  btn: {
    flex: 1,
    height: 52,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.75 },
  btnText: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink },
});
