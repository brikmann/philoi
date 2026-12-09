import AsyncStorage from '@react-native-async-storage/async-storage';

// "Add events I join to my calendar" (CORE-1 §A/§D, mocks 18 + 22). ON by default.
//
// Device-local on purpose for now: DROID-1 ships the switch in onboarding without a migration, and
// the write path it controls (the calendar.app.created scope + the "Philoi" secondary calendar) is
// CORE-1 §A, not in this build. Until that lands the switch only records the choice; the RSVP flow
// reads it from here. If it ever needs to follow the account across phones, move it to profiles
// and keep this as the read-through cache.
const KEY = 'philoi.gcal.add_joined_events';

export async function getAddJoinedEvents(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  return raw !== 'false';
}

export async function setAddJoinedEvents(on: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY, on ? 'true' : 'false').catch(() => {});
}
