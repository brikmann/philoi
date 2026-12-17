import { supabase } from '@/lib/supabase';

/**
 * The "I paid and the app doesn't know it" repair, called on app focus when the STORE says the pass
 * is owned but our own state disagrees.
 *
 * Grants nothing by itself — reconcile_my_forge_pass (0077) refuses unless a webhook receipt for
 * this user and season is already on file, so this can only ever re-apply a grant we were genuinely
 * paid for. Returns whether anything changed.
 */
export async function reconcileForgePass(): Promise<boolean> {
  const { data, error } = await supabase.rpc('reconcile_my_forge_pass');
  if (error) return false;
  return Boolean((data as { changed?: boolean } | null)?.changed);
}
