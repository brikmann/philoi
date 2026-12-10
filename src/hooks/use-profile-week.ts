import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { fetchProfileWeek, type ProfileWeek } from '@/lib/api/integrations';

/** The profile's "This week" + "Going" blocks (0324 get_profile_week). Null for a non-friend. */
export function useProfileWeek(userId: string | null | undefined, refreshKey = 0): ProfileWeek | null {
  const [week, setWeek] = useState<ProfileWeek | null>(null);
  useFocusEffect(
    useCallback(() => {
      // refreshKey is a deliberate re-read trigger (the own profile bumps it after pushing steps).
      if (!userId || refreshKey < 0) return;
      let live = true;
      fetchProfileWeek(userId)
        .then((w) => live && setWeek(w))
        .catch(() => live && setWeek(null));
      return () => {
        live = false;
      };
    }, [userId, refreshKey])
  );
  return week;
}
