import { Redirect } from 'expo-router';

// The old inventory's address. Rank-up pushes and bell rows (0295 / 0313) still point here, so it
// lands on your cosmetics instead.
export default function InventoryRedirect() {
  return <Redirect href="/loadout" />;
}
