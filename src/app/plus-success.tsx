import { Stack } from 'expo-router';

import { PlusSuccessScreen } from '@/components/plus/plus-success-screen';

// Philoi+ welcome (FIX-I). The paywall REPLACES itself with this route on a cleared purchase or a
// Restore that finds Philoi+, so "Done" steps back to wherever the paywall was opened from.
// Headerless and not swipe-dismissable, like purchase-success: it's the only confirmation that a
// real charge produced something.
export default function PlusSuccessRoute() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <PlusSuccessScreen />
    </>
  );
}
