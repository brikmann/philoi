import AsyncStorage from '@react-native-async-storage/async-storage';

// The welcome's Student / Club pill (FEED_AND_NAV §7) is chosen BEFORE sign-in, when there is no
// user id yet, so it is device-scoped. It is read once the account is usable: a pending 'club'
// sends the root layout to /club/onboarding, which clears it. Also read by v2 setup to shorten a
// club exec's first run to the basics (handle + consent).

const KEY = 'philoi.signupIntent';

let memo: 'club' | null | undefined;

export async function setClubSignupIntent(on: boolean): Promise<void> {
  memo = on ? 'club' : null;
  try {
    if (on) await AsyncStorage.setItem(KEY, 'club');
    else await AsyncStorage.removeItem(KEY);
  } catch {
    // The in-memory value still carries this session.
  }
}

export async function isClubSignupIntent(): Promise<boolean> {
  if (memo !== undefined) return memo === 'club';
  try {
    memo = (await AsyncStorage.getItem(KEY)) === 'club' ? 'club' : null;
  } catch {
    memo = null;
  }
  return memo === 'club';
}
