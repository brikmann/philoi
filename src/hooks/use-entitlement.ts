import { useCallback, useEffect, useState } from 'react';
import * as SecureStore from '@/lib/secure-store';

import { usePhiloiPlus } from '@/hooks/use-philoi-plus';

const DEV_MEMBER_OVERRIDE_KEY = 'philoi_dev_member_override';

/**
 * "Does this account hold Philoi+?" — now a thin wrapper over usePhiloiPlus() (RevenueCat's
 * `philoi_plus` entitlement OR the server's `my_philoi_plus()` record), keeping the old
 * `{ isMember, devOverride, setDevOverride }` shape so archive.tsx and Settings keep working.
 * Philoi+ only gates self-facing extras (archive depth, cosmetics); never XP or standing.
 *
 * ⚠️ NOT the Flame Pass. The Pass is an entitlement (`forge_pass`) owned by RevenueCat and read
 * from `pass.owns_premium` on the inventory — see hooks/use-inventory.ts.
 */
export function useEntitlement() {
  const { isPlus } = usePhiloiPlus();
  const [devOverride, setDevOverrideState] = useState(false);

  useEffect(() => {
    SecureStore.getItemAsync(DEV_MEMBER_OVERRIDE_KEY).then((v) => setDevOverrideState(v === 'true'));
  }, []);

  const setDevOverride = useCallback(async (value: boolean) => {
    setDevOverrideState(value);
    await SecureStore.setItemAsync(DEV_MEMBER_OVERRIDE_KEY, String(value));
  }, []);

  const isMember = isPlus || (__DEV__ && devOverride);

  return { isMember, devOverride, setDevOverride };
}
