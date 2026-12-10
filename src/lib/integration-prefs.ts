import AsyncStorage from '@react-native-async-storage/async-storage';

// Device-local integration switches (CORE-1 §E), the same pattern as calendar-prefs.ts. Both ON by
// default. The two switches that change what OTHER people see live on the server instead:
// profiles.show_steps (0324) and profiles.show_now_playing (§F, 0323).
//
//   "In my lock-ins"                (Spotify, mock 27) — record the song a lock-in started to.
//   "Turn workouts into lock-ins"   (Health, mock 32)  — Apple Health / Health Connect workouts
//                                                         become lock-ins via import_health_workouts.
const LOCKIN_MUSIC_KEY = 'philoi.spotify.lockin_music';
const HEALTH_LOCKINS_KEY = 'philoi.health.workouts_to_lockins';

async function readOn(key: string): Promise<boolean> {
  const raw = await AsyncStorage.getItem(key).catch(() => null);
  return raw !== 'false';
}

async function write(key: string, on: boolean): Promise<void> {
  await AsyncStorage.setItem(key, on ? 'true' : 'false').catch(() => {});
}

export const getLockInMusicOn = () => readOn(LOCKIN_MUSIC_KEY);
export const setLockInMusicOn = (on: boolean) => write(LOCKIN_MUSIC_KEY, on);
export const getHealthLockInsOn = () => readOn(HEALTH_LOCKINS_KEY);
export const setHealthLockInsOn = (on: boolean) => write(HEALTH_LOCKINS_KEY, on);
