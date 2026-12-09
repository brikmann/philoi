import * as Linking from 'expo-linking';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Screen } from '@/components/ui/screen';
import { SpaceCard, SpaceHeader, SPACE_GUTTER } from '@/components/ui/space-kit';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { openHealthConnectManager } from '@/lib/health-connect';

// Health Connect's permissions-rationale screen (CORE-1 §D.18, mock 26). Play requires an app that
// reads health data to state, plainly, what it reads, why, and who sees it — and reviews THIS
// screen as part of the Health Connect declaration.
//
// How it's reached:
//   · Health Connect's own "privacy policy" link in Philoi's permission sheet. The OS launches
//     MainActivity with VIEW_PERMISSION_USAGE (Android 14+) or ACTION_SHOW_PERMISSIONS_RATIONALE
//     (Android 13 / standalone HC) and no URL; plugins/withHealthConnectRationaleRoute.js gives
//     that intent <scheme>://health-connect-rationale so the router lands here. Native — needs the
//     DROID-1 build.
//   · Settings → Integrations / Fitness trackers' "How Philoi uses Health Connect data" link.
//
// 🔴 THE COPY IS THE DATA SAFETY ANSWER. Keep it word-for-word in step with the Play Console's Data
// safety form (DROID-1). If what Philoi reads changes, change both together.
const PRIVACY_URL = 'https://philoi.app/privacy.html';

const ROWS: { label: string; text: string }[] = [
  { label: 'What:', text: 'steps, distance, active calories, workouts. Read only.' },
  { label: 'Why:', text: 'to count them toward goals you set, and turn workouts into lock-ins.' },
  {
    label: 'Who sees it:',
    text: 'you. Friends see a workout as a lock-in, never your health numbers. Never sold, never used for ads.',
  },
];

export default function HealthConnectRationaleScreen() {
  return (
    // Top edge only: the global footer owns the bottom inset.
    <Screen padded={false} edges={['top']}>
      <SpaceHeader title="Health Connect" />

      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.hero}>
          <View style={styles.heroIcon}>
            <UiGlyph name="lock" size={22} color={Colors.legend} />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            Why Philoi reads your health data
          </Text>
        </View>

        <SpaceCard>
          {ROWS.map((r, i) => (
            <Text key={r.label} style={[styles.body, i > 0 && styles.gap]}>
              <Text style={styles.bodyStrong}>{r.label}</Text> {r.text}
            </Text>
          ))}
        </SpaceCard>

        <Pressable onPress={() => void Linking.openURL(PRIVACY_URL)} accessibilityRole="link" style={styles.link}>
          <Text style={styles.linkText}>Full privacy policy</Text>
        </Pressable>
        <Pressable onPress={() => openHealthConnectManager()} accessibilityRole="button" style={styles.manage}>
          <Text style={styles.manageText}>Manage in Health Connect</Text>
        </Pressable>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: SPACE_GUTTER,
    paddingBottom: Spacing.five,
  },
  hero: {
    alignItems: 'center',
    gap: Spacing.twelve,
    marginTop: Spacing.two,
    marginBottom: Spacing.three,
  },
  heroIcon: {
    width: 52,
    height: 52,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(185,139,255,0.14)',
  },
  title: {
    fontFamily: Fonts.black,
    fontSize: 22,
    lineHeight: 28,
    color: Colors.ink,
    textAlign: 'center',
  },
  body: {
    fontFamily: Fonts.body,
    fontSize: 14,
    lineHeight: 21,
    color: Colors.spaceDim,
  },
  bodyStrong: {
    fontFamily: Fonts.bodyBold,
    color: Colors.ink,
  },
  gap: { marginTop: Spacing.twelve },
  link: { alignSelf: 'center', paddingVertical: Spacing.twelve, marginTop: Spacing.two },
  linkText: {
    fontFamily: Fonts.bodySemiBold,
    fontSize: 14,
    color: Colors.legend,
    textDecorationLine: 'underline',
  },
  manage: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.legend,
    marginTop: Spacing.one,
  },
  manageText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
});
