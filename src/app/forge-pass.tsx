import { Redirect } from 'expo-router';

// The Flame Pass track's old address. The pass and its currency are gone; older pushes and bell rows
// (0201's pass-level grant) still point here, so it lands on your cosmetics instead.
export default function ForgePassRedirect() {
  return <Redirect href="/loadout" />;
}
