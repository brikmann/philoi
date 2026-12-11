import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { V2, V2_RADIUS } from '@/components/identity-v2/tokens';
import { Icon, type IconName } from '@/components/ui/icon';
import { Toggle } from '@/components/ui/toggle';
import { VENUE_INSIGHTS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-context';
import { fetchMyPrivacyPrefs, setMyPrivacyPrefs, type PrivacyPrefs } from '@/lib/api/places-faculty';

// SETTINGS → PRIVACY, CORE-1 §C (mock 12). Three rows inside Settings v2's PRESENCE & PRIVACY card:
//
//   Posts targeted by faculty         ON by default (profiles.faculty_targeting_opt_out = false).
//   Help places know when it's busy   OFF by default; INVISIBLE unless VENUE_INSIGHTS_ENABLED.
//   Download your data                the free export (Archive), JSON + CSV.
//
// Both switches are optimistic with rollback: a switch left showing "off" after a failed write is a
// lie about privacy. Before 0317 is on the database the read comes back null and the two switches
// don't render at all.

function Row({ icon, label, sub, children }: { icon: IconName; label: string; sub?: string; children?: ReactNode }) {
  return (
    <View style={styles.row}>
      <View style={styles.tile}>
        <Icon name={icon} size={16} color={V2.ember2} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function Divider() {
  return <View style={styles.divider} />;
}

export function FacultyAndVenuePrivacyRows() {
  const router = useRouter();
  const { session } = useAuth();
  const uid = session?.user.id ?? null;
  const [prefs, setPrefs] = useState<PrivacyPrefs | null>(null);

  // On focus: the Log's "Hide posts targeted by faculty" can flip the same switch from elsewhere.
  useFocusEffect(
    useCallback(() => {
      if (!uid) return;
      let live = true;
      fetchMyPrivacyPrefs(uid).then((p) => {
        if (live) setPrefs(p);
      });
      return () => {
        live = false;
      };
    }, [uid])
  );

  function save(next: Partial<PrivacyPrefs>, write: Parameters<typeof setMyPrivacyPrefs>[0]) {
    if (!prefs) return;
    const prev = prefs;
    setPrefs({ ...prev, ...next });
    setMyPrivacyPrefs(write)
      .then((p) => setPrefs(p))
      .catch(() => {
        setPrefs(prev);
        Alert.alert('Couldn’t save that', 'Your privacy setting didn’t change. Try again in a moment.');
      });
  }

  return (
    <>
      {prefs ? (
        <>
          <Divider />
          <Row
            icon="everyone"
            label="Posts targeted by faculty"
            sub="Clubs can aim events at your faculty. Philoi does the matching; they never see you.">
            <Toggle
              value={!prefs.faculty_targeting_opt_out}
              onValueChange={(on) => save({ faculty_targeting_opt_out: !on }, { facultyTargetingOptOut: !on })}
              accessibilityLabel="Posts targeted by faculty"
            />
          </Row>
          {VENUE_INSIGHTS_ENABLED ? (
            <>
              <Divider />
              <Row
                icon="pin"
                label="Help places know when it’s busy"
                sub="Adds your visits to group totals that partner venues see as busy hours. Never you, never fewer than 20 people, never health or fitness data.">
                <Toggle
                  value={prefs.venue_insights_opt_in}
                  onValueChange={(on) => save({ venue_insights_opt_in: on }, { venueInsightsOptIn: on })}
                  accessibilityLabel="Help places know when it's busy"
                />
              </Row>
            </>
          ) : null}
        </>
      ) : null}
      <Divider />
      <Pressable
        onPress={() => router.push('/archive' as Href)}
        style={({ pressed }) => pressed && styles.pressed}
        accessibilityRole="button"
        accessibilityLabel="Download your data">
        <Row icon="download" label="Download your data" sub="JSON + CSV, free.">
          <Icon name="forward" size={14} color={V2.faint} />
        </Row>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  pressed: { opacity: 0.7 },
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
  rowText: { flex: 1, gap: 2 },
  rowLabel: { color: V2.ink, fontFamily: Fonts.bodyBold, fontSize: 14 },
  rowSub: { color: V2.dim, fontFamily: Fonts.body, fontSize: 12, lineHeight: 16 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: V2.line, marginLeft: 44 },
});
