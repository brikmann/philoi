import { Redirect } from 'expo-router';

import { ClubOnboarding } from '@/components/clubs/club-onboarding';
import { CLUBS_ENABLED } from '@/constants/feature-flags';

// /club/onboarding — EVENTS_AND_CLUBS §3 steps 2–8. Reached from the welcome's Club pill (via the
// root layout once the account is usable) or the menu's "Run a club" row.
export default function ClubOnboardingRoute() {
  if (!CLUBS_ENABLED) return <Redirect href="/" />;
  return <ClubOnboarding />;
}
