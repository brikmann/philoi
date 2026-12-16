import { ECONOMY_V2_ENABLED } from '@/constants/feature-flags';
import { supabase } from '@/lib/supabase';
import type { NotificationPrefs } from '@/types/database';

// The Settings → Notifications sub-screen (PHILOI_UI_SPEC.md §19). Each category maps 1:1 to a
// notification `type` handled server-side in notify_push() — muting a category here filters the
// matching pushes out of the fan-out. Everything defaults ON; a brand-new user has an empty
// '{}' prefs blob and receives everything until they change something.
//
// Quiet hours are enforced against the recipient's LOCAL time, so every save stows the device's
// IANA timezone alongside the window (see setMyNotificationPrefs). The window may wrap midnight.

export type NotificationPrefKey =
  | 'campfire_lockins'
  | 'reactions'
  | 'messages'
  | 'campfire_cold'
  | 'streak_risk'
  | 'challenges';

// Concrete shape the UI renders from — every field resolved to a real value.
export type ResolvedNotificationPrefs = {
  master: boolean;
  campfire_lockins: boolean;
  reactions: boolean;
  messages: boolean;
  campfire_cold: boolean;
  streak_risk: boolean;
  challenges: boolean;
  quiet_enabled: boolean;
  quiet_start: number;
  quiet_end: number;
  /** The spec's user-set daily reminder. Hour-granular, like quiet hours. */
  reminder_enabled: boolean;
  reminder_hour: number;
  /** 0205 · the nightly board-standing push. Hour-granular, resolved in the device timezone. */
  placement_enabled: boolean;
  placement_hour: number;
  /** 0289 · the competition opt-in ("Show me global standings"). See lib/competition.ts. */
  competition: boolean;
};

export const DEFAULT_NOTIFICATION_PREFS: ResolvedNotificationPrefs = {
  master: true,
  campfire_lockins: true,
  reactions: true,
  messages: true,
  campfire_cold: true,
  streak_risk: true,
  challenges: true,
  quiet_enabled: false,
  quiet_start: 22, // 10 PM
  quiet_end: 7, // 7 AM
  // Default off: an unrequested daily push is exactly the kind of thing that trains people to
  // mute the app. 7 PM when switched on — late enough that the day is nearly spent, early
  // enough to still act on it.
  reminder_enabled: false,
  reminder_hour: 19,
  // 0205 · default ON at 9 PM, unlike the daily reminder above. This one earns the interruption:
  // it is the only push that tells you where the day actually left you on the board, and the
  // server default matches it exactly so an untouched blob and this object agree.
  placement_enabled: true,
  placement_hour: 21,
  // 0289 · competition is opt-in. Off, the placement push above never sends whatever it says.
  competition: false,
};

// ── the five spec categories (NOTIFICATIONS_SPEC, §F) ──
//
// These gate the NEW event pipeline (migration 0086 reads `cat_<category>`), while the six keys
// above still gate the six legacy notify_push callers that predate it.
//
// The category is the master switch, and flipping it ALSO writes every legacy key it subsumes
// (see categoryPatch) — so the two systems can never disagree. The legacy keys are still
// reachable, but only NESTED underneath their category (see CATEGORY_SUBTYPES), never as a
// second flat list beside it: side by side, "Campfires: on" next to "Messages: off" gives no way
// to tell which wins, whereas inside-the-category it plainly reads as detail under a master.

export type NotificationCategoryKey =
  | 'cat_friends_social'
  | 'cat_challenges'
  | 'cat_campfires'
  | 'cat_streak_reminders'
  | 'cat_season_rank';

/** Legacy keys each category owns, kept in lockstep with it. */
export const CATEGORY_LEGACY_KEYS: Record<NotificationCategoryKey, NotificationPrefKey[]> = {
  cat_friends_social: [],
  cat_challenges: ['challenges'],
  cat_campfires: ['campfire_lockins', 'reactions', 'messages', 'campfire_cold'],
  cat_streak_reminders: ['streak_risk'],
  cat_season_rank: [],
};

export const NOTIFICATION_CATEGORIES: {
  key: NotificationCategoryKey;
  label: string;
  description: string;
  /**
   * Events this category routes (notification_category, migration 0086) that have NO individual
   * switch of their own — so the disclosure spells them out rather than implying the switches
   * below are the whole list. Deliberately complementary to CATEGORY_SUBTYPES, never a repeat
   * of it.
   */
  covers: string[];
}[] = [
  {
    key: 'cat_friends_social',
    label: 'Friends & social',
    // 0289 · "a friend passing you on a board" is gone: no loss push sends, ever (connection-first).
    description: 'Requests, friends joining, friends locking in',
    covers: ['Friend requests and accepts', 'Friends joining Philoi'],
  },
  {
    key: 'cat_challenges',
    label: 'Challenges',
    description: 'Invites, results, goals you finish and goals at risk',
    // 0201 · goal_complete is filed here, so this is the switch that mutes it.
    covers: ['Accepts, declines and challenges ending soon', 'A goal you complete', 'A goal about to slip'],
  },
  {
    key: 'cat_campfires',
    label: 'Campfires',
    description: 'Joins, campfire challenges, messages and cold campfires',
    covers: ['Joins and join requests', 'Campfire challenges starting and settling'],
  },
  {
    key: 'cat_streak_reminders',
    label: 'Streak & reminders',
    // Session recaps map to this category (notification_category(), migration 0120), so this
    // toggle is the only way to mute them — it has to say so, or muting recaps looks impossible.
    description: 'Session recaps, your nightly streak warning and the daily reminder',
    covers: [
      'A recap when you finish a lock-in',
      'The daily reminder you set below',
      'Streak milestones',
    ],
  },
  {
    key: 'cat_season_rank',
    // Ranks are retired under economy v2: the category keeps its key, loses the word.
    label: ECONOMY_V2_ENABLED ? 'Season & rewards' : 'Season & rank',
    description: 'Season results, crates, badges and rewards to collect',
    // 0201 · reward_ready (crates), badge_earned and pass_unlocked are all filed here.
    covers: [
      'Season ending and season results',
      ...(ECONOMY_V2_ENABLED ? [] : ['Rank-ups']),
      'Crates and rewards waiting to be collected',
      'New badges and your Flame Pass',
      // 0205 · daily_placement is filed under season_rank, so this switch mutes it even though it
      // also has its own time below. Said out loud, because a toggle that reads "on" while a
      // category above it silences the push is exactly the bug people cannot diagnose themselves.
      'Your nightly placement — the time is set below, this switch still mutes it',
    ],
  },
];

export type NotificationPrefItem = {
  key: NotificationPrefKey;
  label: string;
  description: string;
};

// Copy for the six legacy per-type keys, kept in one map so a label lives in exactly one place.
const PREF_ITEM_COPY: Record<NotificationPrefKey, { label: string; description: string }> = {
  campfire_lockins: { label: 'Someone locks in', description: 'A campfire member starts a session' },
  reactions: { label: 'Reactions', description: 'Someone reacts to your lock-in' },
  messages: { label: 'Messages and mentions', description: 'New messages in your campfires' },
  campfire_cold: { label: 'Campfire going cold', description: 'A quiet campfire needs a spark' },
  streak_risk: { label: 'Streak about to lapse', description: 'A nightly nudge before your streak breaks' },
  challenges: { label: 'Invites and results', description: 'Someone challenges you, or a challenge settles' },
};

/**
 * The per-type toggles that sit UNDER each category, derived from CATEGORY_LEGACY_KEYS so the two
 * can never drift.
 *
 * Why nested rather than a second flat list: the earlier version of this screen had exactly one
 * switch per subject, because two control sets side by side invites "Campfires: on" next to
 * "Messages: off" and no way to tell which wins. A nested disclosure answers that — the category
 * is the master, the types inside it are the detail, and flipping the category takes its types
 * with it (see categoryPatch).
 *
 * Only these six are listed because only these six are actually ENFORCED per type: notify_push
 * (migration 0027) maps its legacy push types onto them. The new event pipeline (0086) gates on
 * `cat_<category>` alone, so friends/social and season/rank have no per-type gate to expose and
 * deliberately show none — a switch that changes nothing is worse than no switch.
 */
export const CATEGORY_SUBTYPES: Record<NotificationCategoryKey, NotificationPrefItem[]> =
  Object.fromEntries(
    (Object.keys(CATEGORY_LEGACY_KEYS) as NotificationCategoryKey[]).map((category) => [
      category,
      CATEGORY_LEGACY_KEYS[category].map((key) => ({ key, ...PREF_ITEM_COPY[key] })),
    ])
  ) as Record<NotificationCategoryKey, NotificationPrefItem[]>;

// ── 0205 · per-EVENT switches ────────────────────────────────────────────────────────────────
//
// The comment above says friends/social "has no per-type gate to expose and deliberately shows
// none". That was true of the SIX LEGACY KEYS, and it stopped being true in migration 0135, which
// added a generic `type_<event>` gate to notify_event — absent means on, and nothing had ever
// written one. These are the first two, and they exist because 0205 turned two quiet events into
// pushing ones: a friend locking in, and a friend posting to the Agora.
//
// Why they need their own switches rather than riding the category: both are FAN-OUT events — one
// person acts, every friend's phone lights up — and they sit in the same category as friend
// requests, which nobody wants to miss. Without these, "my friend posts too much" is only fixable
// by muting friend requests too, which is how a category gets turned off and stays off.
export type NotificationTypeKey =
  | 'type_friend_locked_in'
  | 'type_friend_agora_post'
  // 0270 — lock-in cheers and session-scoped messages. Their own switches because they are
  // the one friend event that lands DURING a session, and someone muting them should not have to
  // lose friend requests to do it.
  | 'type_lockin_cheer'
  | 'type_lockin_message'
  // 0280 — a post made for a campfire / forest you're in. Fan-out to a whole room, so each gets
  // its own switch under Campfires.
  | 'type_campfire_post'
  | 'type_forest_post'
  // 0334 — spec 23 §5/§6: friends who share their location with you arriving at a spot, and 3+ of
  // them at the same night spot. Fan-out, so each has its own switch.
  | 'type_friend_arrived'
  | 'type_friends_out_tonight';

export type NotificationTypeItem = {
  key: NotificationTypeKey;
  label: string;
  description: string;
};

/** Per-event switches shown under each category. Empty categories simply render none. */
export const CATEGORY_TYPE_KEYS: Record<NotificationCategoryKey, NotificationTypeItem[]> = {
  cat_friends_social: [
    {
      key: 'type_friend_locked_in',
      label: 'A friend locks in',
      description: 'At most one a friend, every four hours',
    },
    {
      key: 'type_friend_agora_post',
      label: 'A friend posts',
      description: 'At most one a friend, every six hours',
    },
    {
      key: 'type_lockin_cheer',
      label: 'A friend cheers your lock-in',
      description: 'At most one a friend, each session',
    },
    {
      key: 'type_lockin_message',
      label: 'A friend messages your lock-in',
      description: 'Only while you are both locked in',
    },
    {
      key: 'type_friend_arrived',
      label: 'Friend arrivals',
      description: 'A friend sharing their location gets to a spot. At most 6 a day',
    },
    {
      key: 'type_friends_out_tonight',
      label: 'Friends out tonight',
      description: '3 or more friends at the same night spot. Once a night',
    },
  ],
  cat_challenges: [],
  cat_campfires: [
    {
      key: 'type_campfire_post',
      label: 'Someone posts in your campfire',
      description: 'At most one a person, each campfire, every six hours',
    },
    {
      key: 'type_forest_post',
      label: 'Someone posts in your forest',
      description: 'At most one a person, each forest, every six hours',
    },
  ],
  cat_streak_reminders: [],
  cat_season_rank: [],
};

/** Whether a per-event switch reads as on. Missing = on, matching notify_event's coalesce. */
export function isTypeKeyEnabled(prefs: Record<string, unknown>, key: NotificationTypeKey): boolean {
  const v = prefs[key];
  return typeof v === 'boolean' ? v : true;
}

/** Whether a legacy per-type key currently reads as on. Missing = on, matching the server's
 * coalesce in notify_push. */
export function isPrefKeyEnabled(prefs: Record<string, unknown>, key: NotificationPrefKey): boolean {
  const v = prefs[key];
  return typeof v === 'boolean' ? v : true;
}

// Fill any missing keys with the on-by-default value so the UI always renders concrete values.
export function resolveNotificationPrefs(prefs: NotificationPrefs | null | undefined): ResolvedNotificationPrefs {
  return {
    ...DEFAULT_NOTIFICATION_PREFS,
    ...(prefs ?? {}),
    // Coalesce nullable numeric fields explicitly — a null from the DB would otherwise override
    // the default with null.
    quiet_start: prefs?.quiet_start ?? DEFAULT_NOTIFICATION_PREFS.quiet_start,
    quiet_end: prefs?.quiet_end ?? DEFAULT_NOTIFICATION_PREFS.quiet_end,
  };
}

// IANA zone from the JS engine (Hermes ships full ICU in SDK 56). Falls back to 'UTC' if the
// runtime can't resolve one — the server treats a missing/empty zone as UTC too.
export function getDeviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// Persist the whole blob, always tagging the current device timezone so quiet hours resolve to
// the user's local time server-side.
export async function setMyNotificationPrefs(prefs: ResolvedNotificationPrefs): Promise<void> {
  const payload: NotificationPrefs = { ...prefs, timezone: getDeviceTimeZone() };
  const { error } = await supabase.rpc('set_my_notification_prefs', { p_prefs: payload });
  if (error) throw error;
}

/**
 * Flip a category and every legacy key it owns, in one object.
 *
 * Returns the patch rather than writing it, so the caller can merge it into whatever else it is
 * saving and do a single round trip — and so this stays pure and testable.
 *
 * Turning a category ON REMOVES its key rather than writing `true`. That looks pedantic and
 * isn't: notify_event gates on `coalesce((prefs->>'cat_x')::boolean, notification_push_default(type))`,
 * so an explicit `true` overrides the per-type defaults and starts pushing the types the spec
 * deliberately keeps bell-only — campfire messages, friends locking in, rank drops. Absent means
 * "use the defaults", which is exactly what "on" should mean here. `set_my_notification_prefs`
 * replaces the whole blob, and JSON drops undefined, so an undefined value deletes the key.
 */
export function categoryPatch(
  key: NotificationCategoryKey,
  enabled: boolean
): Partial<ResolvedNotificationPrefs> & Record<string, boolean | undefined> {
  const patch: Record<string, boolean | undefined> = { [key]: enabled ? undefined : false };
  for (const legacy of CATEGORY_LEGACY_KEYS[key]) {
    // The legacy keys are safe to write explicitly — notify_push coalesces a missing one to true,
    // so `true` and absent mean the same thing there.
    patch[legacy] = enabled;
  }
  return patch;
}

/** Whether a category currently reads as on. Missing = on, matching the server's coalesce — a
 * user who has never touched this screen sees every category enabled, which is what they get. */
export function isCategoryEnabled(
  prefs: Record<string, unknown>,
  key: NotificationCategoryKey
): boolean {
  const v = prefs[key];
  return typeof v === 'boolean' ? v : true;
}

// "22" → "10 PM", "0" → "12 AM", "7" → "7 AM". Hour-granular is enough for a quiet window.
export function formatHour(hour: number): string {
  const period = hour < 12 ? 'AM' : 'PM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${period}`;
}
