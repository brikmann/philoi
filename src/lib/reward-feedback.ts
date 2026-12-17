import * as Haptics from 'expo-haptics';

import { getRewardPreferencesSync } from '@/lib/reward-settings';

// expo-haptics itself already degrades gracefully when its native module is missing (it
// resolves via requireOptionalNativeModule and throws a plain UnavailabilityError only when
// actually called, never at import time) — but that throw is inside a Promise these
// fire-and-forget call sites don't await, so an unhandled-rejection warning would still slip
// through without this. Haptics are flavor, not core — never let a missing native module
// surface as a console error.
function safeHaptic(fn: () => Promise<void>): void {
  fn().catch(() => {});
}

// PHILOI_UI_SPEC.md §22 — the named feedback moments. Haptic only: the app plays no reward or
// cosmetic sounds. All of them read the same haptics preference, so the Settings switch silences
// everything uniformly.

// Lock in (Start) — "a firm haptic." One of the two moments in the app that must feel great, so it
// gets its own firm (not light) impact rather than reusing a notification-style haptic.
export function fireIgnite(): void {
  if (getRewardPreferencesSync().haptics) safeHaptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
}

// The XP row of a payout reveal ticking in.
export function fireXpTick(): void {
  if (getRewardPreferencesSync().haptics) safeHaptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

// A confirming beat on Post (§22's "Done / Post").
export function fireConfirm(): void {
  if (getRewardPreferencesSync().haptics) safeHaptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

// Small tiered cue for reactions & pings — "light taps." Routed through here mainly so it respects
// the haptics-off preference, which a bare Haptics.impactAsync() call doesn't.
export function fireLightTap(): void {
  if (getRewardPreferencesSync().haptics) safeHaptic(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}
