import { useCampusVerified } from '@/hooks/use-campus-verified';
import { useAuth } from '@/lib/auth/auth-context';

import { useLocationEngineHost } from './engine';

/**
 * Runs foreground auto check-in + live-location posting for the signed-in user on every screen.
 * Renders nothing. Mount ONCE inside the signed-in tree (the tabs layout is the natural home); the
 * Map screen also hosts the engine, so until this is mounted app-wide check-in starts on the first
 * Map visit and keeps running while the app is open.
 */
export function AutoCheckInHost() {
  const { session } = useAuth();
  const { verified } = useCampusVerified();
  useLocationEngineHost(session?.user.id ?? null, verified);
  return null;
}
