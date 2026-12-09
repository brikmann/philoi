import AsyncStorage from '@react-native-async-storage/async-storage';

// The two Google Calendar switches (CORE-1 §A.7 / §D, mocks 18 + 22). Both ON by default.
//
//   "Add events I join"       — "Going + add to calendar" writes into the member's "Philoi" Google
//                               calendar (event-calendar, calendar.app.created scope). Off: the same
//                               button RSVPs and opens the .ics / template hand-off instead, so
//                               Philoi never writes to their Google account.
//   "Show what fits my week"  — Events asks events-fit-for-me to read the calendar. Off: events show
//                               with no fit tags and the calendar isn't read for them.
//
// Device-local on purpose: DROID-1 shipped the first switch in onboarding without a migration. If
// these ever need to follow the account across phones, move them to profiles and keep this as the
// read-through cache.
const ADD_KEY = 'philoi.gcal.add_joined_events';
const FIT_KEY = 'philoi.gcal.show_fit';

export async function getAddJoinedEvents(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(ADD_KEY).catch(() => null);
  return raw !== 'false';
}

export async function setAddJoinedEvents(on: boolean): Promise<void> {
  await AsyncStorage.setItem(ADD_KEY, on ? 'true' : 'false').catch(() => {});
}

export async function getShowFit(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(FIT_KEY).catch(() => null);
  return raw !== 'false';
}

export async function setShowFit(on: boolean): Promise<void> {
  await AsyncStorage.setItem(FIT_KEY, on ? 'true' : 'false').catch(() => {});
}
