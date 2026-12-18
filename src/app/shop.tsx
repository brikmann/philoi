import { Redirect } from 'expo-router';

// The shop's old address. The shop and its currency are gone; without this file /shop falls through
// to the [handle] route and reads "No one goes by @shop". Older links land on your cosmetics instead.
export default function ShopRedirect() {
  return <Redirect href="/loadout" />;
}
