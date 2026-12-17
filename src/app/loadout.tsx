import { LockerV2Screen } from '@/components/identity-v2/locker-v2';

// The Locker (agents/14_locker_customizer.md): the left-rail customizer with a live card. The v1
// loadout screen that used to sit behind ECONOMY_V2_ENABLED carried the ember pill and the shop
// links, so it went with the currency.
export default function LoadoutRoute() {
  return <LockerV2Screen />;
}
