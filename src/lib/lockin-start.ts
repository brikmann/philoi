import type { useRouter } from 'expo-router';

import { checkInAt } from '@/lib/api/presence';
import { setSessionAudioChoice } from '@/lib/economy/equipped-audio';
import { goalTypeForChoice } from '@/lib/goal-types';
import type { FitnessActivity, LockInCategory } from '@/types/database';

// THE ONE START CONTRACT for the /lock-in route — the v1 hub's discipline row and the v2 4-tile
// picker both call this, so a session opened from either lands on /lock-in/session with the same
// params. Mirrors the goal picker's handleStart: audio reset on every start, a gym session gets its
// energy param so start_workout runs once the lock-in exists, and goal_type comes from
// goalTypeForChoice (Deep Work / Assignments writes the crash-safe 'custom', never a new type).

type Router = ReturnType<typeof useRouter>;

export type LockInChoice = {
  category: LockInCategory;
  activity?: FitnessActivity;
};

export function startLockIn(router: Router, choice: LockInChoice, placeId: string | null): void {
  setSessionAudioChoice(undefined);
  // Best-effort: a failed check-in (unverified, 0308 not live) must never block the start.
  if (placeId) checkInAt(placeId).catch(() => {});
  router.push({
    pathname: '/lock-in/session',
    params: {
      type: goalTypeForChoice(choice.category, choice.activity ?? null),
      category: choice.category,
      ...(choice.activity ? { activity: choice.activity } : {}),
      ...(choice.activity === 'strength' ? { energy: 'same' } : {}),
      ...(placeId ? { place: placeId } : {}),
    },
  });
}
