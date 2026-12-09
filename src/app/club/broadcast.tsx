import { Redirect } from 'expo-router';

import { ClubEventComposer } from '@/components/clubs/club-event-composer';
import { onboardingStyles as os } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Screen } from '@/components/ui/screen';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { useClubMode } from '@/lib/club/club-mode';

// /club/broadcast — the club-mode center button: the minimal event composer (CORE-1 §C mock 14, over
// 0318's club_event_upsert). Title / when / where / faculty audience / blurb. S2 adds covers and CTA
// links on top of the same table.
export default function BroadcastRoute() {
  const { activeClub } = useClubMode();
  if (!CLUBS_ENABLED || !activeClub) return <Redirect href="/" />;
  return (
    <Screen padded={false} backgroundColor={V2.bg} style={os.screen}>
      <ClubEventComposer club={activeClub} />
    </Screen>
  );
}
