import type { PostgrestError } from '@supabase/supabase-js';

import { isNameAccentKey, type NameAccentKey } from '@/lib/name-accent';
import { supabase } from '@/lib/supabase';

// NAME ACCENTS over the wire (0316). Other people's accents come ONLY from name_accents(ids), a
// security-definer read that returns an accent only while that person is Philoi+ — so a lapsed
// member's colour disappears with no cleanup job and returns if they resubscribe. Clients never read
// profiles.name_accent for anyone else.
//
// One module-level cache shared by every surface (each Rooms channel, DMs, your header), so a name
// seen in one room isn't re-asked in the next. Entries go stale after a few minutes, which is how a
// lapse or a new pick reaches other people's screens.
//
// Before 0316 is applied the RPCs don't exist: reads come back empty (names keep their old colours)
// and say so once in the console; setting one raises the server's message to the Locker.

type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: PostgrestError | null }>;

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as unknown as UntypedRpc).call(supabase, fn, args);

/** The server considers at most this many ids per call. */
const BATCH = 200;
const TTL_MS = 5 * 60_000;

type Entry = { accent: NameAccentKey | null; at: number };
const cache = new Map<string, Entry>();
const inflight = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let warned = false;

function bump() {
  version++;
  for (const l of listeners) l();
}

export function subscribeNameAccents(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function nameAccentsVersion(): number {
  return version;
}

/** The cached accent for a user (undefined = not asked yet / stale and being re-asked). */
export function cachedNameAccent(userId: string): NameAccentKey | null | undefined {
  return cache.get(userId)?.accent;
}

/** Ask the server for any of these ids that aren't fresh in the cache. Never throws. */
export async function loadNameAccents(userIds: string[]): Promise<void> {
  const now = Date.now();
  const want = [...new Set(userIds)].filter((id) => {
    const e = cache.get(id);
    return id && !inflight.has(id) && (!e || now - e.at > TTL_MS);
  });
  if (want.length === 0) return;
  want.forEach((id) => inflight.add(id));
  try {
    for (let i = 0; i < want.length; i += BATCH) {
      const ids = want.slice(i, i + BATCH);
      const { data, error } = await rpc('name_accents', { p_user_ids: ids });
      if (error) {
        if (!warned) {
          warned = true;
          console.warn('[name-accents] name_accents() failed; names keep their default colours.', error.message);
        }
        return;
      }
      const found = new Map<string, NameAccentKey>();
      for (const r of (data ?? []) as { user_id: string; accent: string | null }[]) {
        if (isNameAccentKey(r.accent)) found.set(r.user_id, r.accent);
      }
      const at = Date.now();
      // Everyone asked gets an entry, so "no accent" is cached too and not re-asked every render.
      for (const id of ids) cache.set(id, { accent: found.get(id) ?? null, at });
    }
    bump();
  } finally {
    want.forEach((id) => inflight.delete(id));
  }
}

/** Pick (or clear, with null) your own accent. Throws the server's message (e.g. not Philoi+). */
export async function setNameAccent(userId: string, accent: NameAccentKey | null): Promise<NameAccentKey | null> {
  const { data, error } = await rpc('set_name_accent', { p_accent: accent });
  if (error) throw error;
  const stored = isNameAccentKey(data) ? data : null;
  cache.set(userId, { accent: stored, at: Date.now() });
  bump();
  return stored;
}
