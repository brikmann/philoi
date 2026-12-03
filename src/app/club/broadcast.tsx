import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { CLUB, ClubCta } from '@/components/clubs/club-kit';
import { onboardingStyles as os, StepHeading } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { useClubMode } from '@/lib/club/club-mode';

// /club/broadcast — the club-mode center button. 🔌 S2 prompt 03 replaces this body with the event
// composer (title / when / where fork / CTA links, EVENTS_AND_CLUBS §5–6). Until then it says so,
// rather than letting the button do nothing.
export default function BroadcastRoute() {
  const router = useRouter();
  const { activeClub } = useClubMode();
  if (!CLUBS_ENABLED || !activeClub) return <Redirect href="/" />;
  return (
    <Screen padded={false} backgroundColor={V2.bg} style={os.screen}>
      <View style={styles.body}>
        <Icon name="megaphone" size={30} color={CLUB.accent} />
        <StepHeading title="Broadcasting is almost here" sub={`Soon ${activeClub.name} can post events that light up their place on the campus map, with your own ticket, Discord or sign-up buttons.`} />
        <ClubCta label="Back to dashboard" onPress={() => router.back()} style={styles.cta} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, paddingHorizontal: 24, justifyContent: 'center' },
  cta: { marginTop: 24 },
});
