import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

// ── MONDAY 6AM: "Your week, on the fire" (SOUVENIRS §1) ────────────────────────────────────────────
//
// A LOCAL repeating notification, not a server push, and that is a deliberate trade:
//   · 6am is the person's 6am. A server push would need a per-timezone cron fan-out over
//     profiles.timezone (and notification_prefs.timezone is empty on every prod row).
//   · No migration, no notify_event type that installed builds don't know, no prod ledger touch.
//   · The souvenir itself is rendered on the device from the person's own rows, so the server has
//     nothing to compute ahead of time.
// The cost: it fires even in a week with nothing in it. The screen handles that honestly ("a quiet
// week"), and the copy is gentle on purpose.
//
// Tapping it opens /souvenir through the existing `data.route` branch in _layout's listener.
// Never prompts for permission: it is scheduled only when push is already granted, so it can never
// be the reason someone sees the OS prompt.

const KEY = 'philoi.souvenir.weeklyNotificationId.v1';
/** expo-notifications weekdays run 1 (Sunday) … 7 (Saturday). */
const MONDAY = 2;

export async function ensureWeeklySouvenirReminder(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const Notifications = require('expo-notifications') as typeof import('expo-notifications');
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;

    const existing = await AsyncStorage.getItem(KEY);
    if (existing) {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      if (scheduled.some((n) => n.identifier === existing)) return;
    }

    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Your week, on the fire',
        body: 'Last week’s souvenir is ready — yours to keep or post.',
        data: { route: '/souvenir', params: { from: 'push' } },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        weekday: MONDAY,
        hour: 6,
        minute: 0,
        channelId: 'accountability',
      },
    });
    await AsyncStorage.setItem(KEY, id);
  } catch (e) {
    console.warn('[souvenirs] could not schedule the weekly souvenir:', e);
  }
}
