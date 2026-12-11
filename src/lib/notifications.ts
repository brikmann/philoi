import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { track } from '@/lib/analytics';
import { isLockInInboundSurfaceActive, LOCKIN_CHEER_PUSH_TYPES } from '@/lib/api/lockin-cheers';
import { withPermissionPrompt } from '@/lib/permission-prompt';
import { supabase } from '@/lib/supabase';

// Without this, expo-notifications silently swallows the banner/sound for any push that
// arrives while the app is in the foreground — the OS still receives it, but nothing shows
// on screen. Registered at module scope so it's set before the app can possibly receive one.
//
// The one exception: a lock-in cheer or message while the running timer is on screen. That screen
// shows its own quiet banner for the same event, and a second, louder OS one over it is exactly
// the focus break the feature promises not to cause.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const type = (notification.request.content.data as { type?: unknown } | null)?.type;
    const ownBanner =
      typeof type === 'string' && LOCKIN_CHEER_PUSH_TYPES.has(type) && isLockInInboundSurfaceActive();
    return {
      shouldShowBanner: !ownBanner,
      shouldShowList: true,
      shouldPlaySound: !ownBanner,
      shouldSetBadge: false,
    };
  },
});

const REMINDER_MAP_KEY = 'philoi_group_reminders';
const LAST_PUSH_TOKEN_KEY = 'philoi_last_push_token';

// "Accountability" stays a separate, higher-priority channel from "Messages" so chat volume
// can never bury a friend-checked-in / streak-at-risk notification — see notify_push()'s
// p_channel_id param in schema.sql, which routes each push to one of these by name.
export async function ensureNotificationChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('accountability', {
    name: 'Accountability',
    description: 'Friend check-ins, reactions, and streak reminders.',
    importance: Notifications.AndroidImportance.HIGH,
    // The branded ember chime — the file the expo-notifications plugin copied to res/raw as
    // `ember_spark` (registered in app.config.ts `sounds`). NATIVE: only present in a real build.
    // ⚠️ Android freezes a channel's sound at CREATE time. Fresh installs (the closed test) get the
    // ember sound; devices that already created 'accountability' keep the default until the channel
    // is recreated under a new id. If it needs to reach existing installs later, bump the id (e.g.
    // 'accountability_v2') here AND in notify_push's p_channel_id server-side so pushes route to it.
    sound: 'ember_spark',
  });
  await Notifications.setNotificationChannelAsync('messages', {
    name: 'Messages',
    description: 'Campfire chat.',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

type ReminderMap = Record<string, { hour: number; minute: number; notificationId: string }>;

async function getReminderMap(): Promise<ReminderMap> {
  const raw = await AsyncStorage.getItem(REMINDER_MAP_KEY);
  return raw ? JSON.parse(raw) : {};
}

async function saveReminderMap(map: ReminderMap) {
  await AsyncStorage.setItem(REMINDER_MAP_KEY, JSON.stringify(map));
}

export async function requestNotificationPermissions(): Promise<boolean> {
  // Channels FIRST. The SDK 57 docs: on Android 13 the permission prompt "will not appear until at
  // least one notification channel is created". This used to run only after a grant, so a fresh
  // install could ask with no channel, get no prompt, read that as a decline, return early — and
  // never create the channel or the token. Idempotent, so it costs nothing on every later call.
  await ensureNotificationChannels();
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  // Flagged so honest time doesn't read the Android dialog as leaving a running lock-in.
  const requested = await withPermissionPrompt(() => Notifications.requestPermissionsAsync());
  return requested.granted;
}

// Registers this device for server-sent pushes (friend checked in / reaction / streak at
// risk / chat mentions / batched chat, plus the solo ones — rank-up, relic unlock,
// session-complete — see notify_push and its triggers in schema.sql).
//
// Best-effort: a user who declines the OS permission prompt just doesn't get these, same as
// local reminders.
//
// Called as soon as the account is usable — past handle, consent and account-disabled — and
// deliberately NOT once they have a circle. That earlier gate meant no row in `push_tokens`,
// which meant notify_push_raw() had nobody to send to and skipped its net.http_post entirely, so
// a solo user got the in-app feed and zero device banners. See the long note at the call site in
// _layout.tsx; the ordering there is the contract this function relies on.
export type PushRegistrationOutcome =
  | 'ok'
  | 'web'
  | 'denied'
  | 'no_project_id'
  | 'no_token'
  | 'token_error'
  | 'upsert_error';

// 🐛 MEASURABLE NOW. 7 of 18 prod profiles had no push_tokens row on 2026-09-22 — every one of them
// past handle, consent and account-disabled, so this function DID run for each, and one of them was
// active that week. Nothing said which step lost them: a declined OS prompt, a missing projectId, a
// failed token fetch and a rejected upsert all ended the same way, in silence. Worse, the upsert
// could not fail loudly at all — supabase-js RETURNS `{ error }` rather than throwing, so a row RLS
// refused never reached the catch below. Every exit now reports its outcome, so coverage is a query
// over `events` rather than a guess.
export async function registerPushToken(userId: string): Promise<PushRegistrationOutcome> {
  const outcome = await registerPushTokenOnce(userId);
  // track() is fire-and-forget and never throws; the platform is what separates "Android 13 auto-deny"
  // from "iOS declined once" when reading the numbers back.
  void track('push_token_registration', { outcome, platform: Platform.OS });
  return outcome;
}

async function registerPushTokenOnce(userId: string): Promise<PushRegistrationOutcome> {
  if (Platform.OS === 'web') return 'web';
  try {
    const granted = await requestNotificationPermissions();
    if (!granted) return 'denied';

    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    if (!projectId) return 'no_project_id';

    let token: string | undefined;
    try {
      token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    } catch (e) {
      console.warn('[notifications] getExpoPushTokenAsync failed:', e);
      return 'token_error';
    }
    if (!token) return 'no_token';

    const { error } = await supabase.from('push_tokens').upsert(
      { user_id: userId, token },
      { onConflict: 'user_id,token' }
    );
    if (error) {
      console.warn('[notifications] push_tokens upsert failed:', error);
      return 'upsert_error';
    }
    await AsyncStorage.setItem(LAST_PUSH_TOKEN_KEY, token);
    return 'ok';
  } catch (e) {
    console.warn('[notifications] failed to register push token:', e);
    return 'token_error';
  }
}

/**
 * Where the OS permission stands, without prompting. `canAskAgain` false means the system prompt
 * will no longer appear (iOS after one decline, Android 13+ after two) and only the OS Settings
 * page can turn push back on — which is why the nudge on the notifications screen deep-links there.
 */
export async function getPushPermission(): Promise<{ granted: boolean; canAskAgain: boolean }> {
  if (Platform.OS === 'web') return { granted: false, canAskAgain: false };
  const p = await Notifications.getPermissionsAsync();
  return { granted: p.granted, canAskAgain: p.canAskAgain };
}

// Removes just this device's token, not every device the user's signed in on elsewhere.
export async function unregisterPushToken(userId: string): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(LAST_PUSH_TOKEN_KEY);
    if (!token) return;
    await supabase.from('push_tokens').delete().eq('user_id', userId).eq('token', token);
    await AsyncStorage.removeItem(LAST_PUSH_TOKEN_KEY);
  } catch (e) {
    console.warn('[notifications] failed to unregister push token:', e);
  }
}

export async function getGroupReminder(groupId: string) {
  const map = await getReminderMap();
  return map[groupId] ?? null;
}

export async function setGroupReminder(input: {
  groupId: string;
  groupName: string;
  hour: number;
  minute: number;
}) {
  const granted = await requestNotificationPermissions();
  if (!granted) throw new Error('Notification permission was not granted.');

  await ensureNotificationChannels();

  const map = await getReminderMap();
  const existing = map[input.groupId];
  if (existing) {
    await Notifications.cancelScheduledNotificationAsync(existing.notificationId);
  }

  const notificationId = await Notifications.scheduleNotificationAsync({
    content: {
      title: `${input.groupName} — don't break the streak`,
      body: "Your Campfire's counting on you. Lock in today.",
    },
    // DAILY, not CALENDAR — CALENDAR triggers are iOS-only in expo-notifications.
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: input.hour,
      minute: input.minute,
      channelId: 'accountability',
    },
  });

  map[input.groupId] = { hour: input.hour, minute: input.minute, notificationId };
  await saveReminderMap(map);
}

export async function clearGroupReminder(groupId: string) {
  const map = await getReminderMap();
  const existing = map[groupId];
  if (!existing) return;
  await Notifications.cancelScheduledNotificationAsync(existing.notificationId);
  delete map[groupId];
  await saveReminderMap(map);
}
