import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { Platform } from 'react-native';

import { identify, track } from '@/lib/analytics';
import { clearAccountHint, clearResumeToken, getAccountHint, rememberAccount, saveResumeToken } from '@/lib/auth/account-hint';
import {
  clearWebResume,
  forgetWebAccount,
  isRememberedOnWeb,
  maskEmail,
  rememberWebAccount,
  saveWebResume,
} from '@/lib/auth/web-accounts';
import { signOutGoogle } from '@/lib/auth/providers';
import { resetBackgroundCheckIn } from '@/lib/location/engine';
import { configureBilling, resetBilling } from '@/lib/billing';
import { getErrorMessage } from '@/lib/errors';
import { unregisterPushToken } from '@/lib/notifications';
import { clearSeenPlacement } from '@/lib/placement-watch';
import { clearLastSeenRank } from '@/lib/rank-watch';
import { clearGoalReveals } from '@/lib/goal-reveal-queue';
import { clearStepLadderSyncState } from '@/lib/step-ladder-sync';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

type AuthContextValue = {
  session: Session | null;
  profile: Profile | null;
  /** True once we've restored the session and (if signed in) loaded the profile row. */
  ready: boolean;
  /** Set if loading the session/profile failed — surfaced so the app doesn't spin forever silently. */
  error: string | null;
  /** True when signed in but the profile is missing a handle — show the handle-setup screen. */
  needsHandle: boolean;
  /** True when signed in but the user hasn't completed the 18+ attestation + consent screen. */
  needsConsent: boolean;
  /** True when a moderator has disabled this account (e.g. a confirmed CSAE action) — see admin_disable_account() in schema.sql. */
  needsAccountDisabled: boolean;
  refreshProfile: () => Promise<void>;
  /**
   * `forget` also deletes the welcome-back hint, so the next sign-in screen is the plain one
   * ("Sign out & forget this device", account deletion). Plain sign-out keeps it.
   */
  signOut: (options?: { forget?: boolean }) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

// Session restore + profile load has no timeout of its own — on a stalled/dead connection
// the underlying fetch can hang indefinitely, which left `ready` stuck false forever (the
// app just sat on a blank screen; the only fix was force-quitting and reopening on the
// hope of a better connection next time). Bounding it means a bad connection surfaces the
// existing "Couldn't connect to Philoi" retry screen instead of hanging silently.
const AUTH_RESTORE_TIMEOUT_MS = 10000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** The device's IANA zone ('America/Toronto'), or null if the runtime won't tell us. */
function deviceTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

async function ensureProfile(user: User): Promise<Profile> {
  const { data: existing } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (existing) {
    // Keep the stored zone current. This is what makes daily goals roll at the user's own
    // midnight instead of UTC's (migration 0084) — the server cannot infer a timezone, so the
    // device is the only source, and it has to be re-sent because people travel and move.
    //
    // Fire-and-forget on a CHANGE only: this runs on every profile load, and writing an identical
    // value every time would be a pointless round trip on the app's hottest path. A failure is
    // silently fine — the rollover falls back to UTC, which is exactly today's behaviour.
    const tz = deviceTimezone();
    if (tz && tz !== existing.timezone) {
      void supabase.from('profiles').update({ timezone: tz }).eq('id', user.id);
    }
    return existing;
  }

  // Upsert, not insert — getSession() and onAuthStateChange's INITIAL_SESSION event both fire
  // this on first sign-in, racing on the insert otherwise (duplicate key on profiles_pkey).
  // Only touches id/display_name/avatar_url on conflict, so handle/university/is_pro on an
  // existing row are never clobbered.
  const meta = user.user_metadata ?? {};
  const { data: row, error } = await supabase
    .from('profiles')
    .upsert(
      {
        id: user.id,
        display_name: meta.full_name ?? meta.name ?? user.email?.split('@')[0] ?? 'New friend',
        avatar_url: meta.avatar_url ?? meta.picture ?? null,
        timezone: deviceTimezone(),
      },
      { onConflict: 'id' }
    )
    .select('*')
    .single();

  if (error) throw error;
  track('signed_up');
  return row;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadProfileFor(user: User | undefined) {
    if (!user) {
      setProfile(null);
      return;
    }
    const row = await ensureProfile(user);
    setProfile(row);
    // Fire-and-forget: the welcome-back hint must never slow or fail a profile load.
    void rememberAccount(user, row);
    // A live session needs no resume token — and one kept for a previous account must not linger.
    void clearResumeToken();
    // Web (WEB-2 §3a): the front door's "Continue as" card, and the same no-lingering-token rule.
    if (Platform.OS === 'web') {
      clearWebResume(user.id);
      if (row.handle && !row.is_disabled && user.email) {
        rememberWebAccount({
          userId: row.id,
          handle: row.handle,
          displayName: row.display_name,
          avatarUrl: row.avatar_url ?? null,
          maskedEmail: maskEmail(user.email),
          email: user.email.toLowerCase(),
        });
      }
    }
    identify(row.id, { handle: row.handle, university: row.university, display_name: row.display_name });
  }

  useEffect(() => {
    let mounted = true;

    withTimeout(
      supabase.auth.getSession().then(async ({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        await loadProfileFor(data.session?.user);
      }),
      AUTH_RESTORE_TIMEOUT_MS,
      'Timed out restoring your session — check your connection.'
    )
      .catch((e) => {
        console.error('[auth] failed to restore session/profile:', e);
        if (mounted) setError(getErrorMessage(e, 'Something went wrong restoring your session.'));
      })
      .finally(() => {
        if (mounted) setReady(true);
      });

    const { data: subscription } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      try {
        await withTimeout(
          loadProfileFor(nextSession?.user),
          AUTH_RESTORE_TIMEOUT_MS,
          'Timed out loading your profile — check your connection.'
        );
        setError(null);
      } catch (e) {
        console.error('[auth] failed to load profile on auth change:', e);
        setError(getErrorMessage(e, 'Something went wrong loading your profile.'));
      } finally {
        setReady(true);
      }
    });

    return () => {
      mounted = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  // RevenueCat is identified by the SUPABASE USER ID (#71). That's what ties an entitlement to an
  // account rather than to a device — without it, a reinstall or a new phone reads as a different
  // customer and the Forge Pass appears to vanish.
  //
  // Its own effect, keyed on the id, so it re-runs on a genuine account switch and not on every
  // profile refresh. Deliberately no cleanup: this effect's teardown fires on every id CHANGE, and
  // calling resetBilling() there would log the NEW user straight back out. Sign-out is where the
  // reset belongs, and that's where it is.
  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!userId) return;
    void configureBilling(userId);
  }, [userId]);

  const value: AuthContextValue = {
    session,
    profile,
    ready,
    error,
    needsHandle: Boolean(session && profile && !profile.handle),
    needsConsent: Boolean(session && profile && !profile.has_consented),
    needsAccountDisabled: Boolean(session && profile && profile.is_disabled),
    refreshProfile: async () => loadProfileFor(session?.user),
    signOut: async (options) => {
      const userId = session?.user.id;
      // First, before anything that can be slow: the sign-in screen reads the hint the moment the
      // auth gate lands there, and must not greet an account that asked to be forgotten.
      if (options?.forget) await clearAccountHint();
      // Drop the local session/profile BEFORE any of the awaits below (punchlist 6 §1). The
      // previous account's row — university_email_verified in particular — must never be
      // readable by a screen rendered after sign-out, and every call here is a network call
      // that can be slow or fail outright, which is exactly how a stale "You're verified at
      // {school}" panel survived into the next session.
      setSession(null);
      setProfile(null);
      // Drop the rank baseline with the account (punchlist A1). This is what stops the rank-up
      // forge replaying on the NEXT sign-in: with no baseline, RankUpWatcher's first check
      // records where the user is and celebrates nothing. Deliberately done here rather than by
      // suppressing the watcher's first check — the watcher mounts at the root before auth
      // resolves, so every cold start looks identical to a sign-in from its side, and gating on
      // that would also have deleted the Strava/Whoop celebration punchlist 5.6 exists to
      // provide (a rank earned by webhook while the app was closed has no done screen to fire
      // from). Sign-out is the one moment we can name a login unambiguously.
      if (userId) await clearLastSeenRank(userId);
      // Same for the done screen's global-placement baseline (mock 204).
      if (userId) await clearSeenPlacement(userId);
      // Same housekeeping for the step-ladder sync timestamp (migration 0119). The key is already
      // per user id so a stale one could never be read by the next account — this just stops the
      // device accumulating a key per person who ever signed in on it.
      if (userId) await clearStepLadderSyncState(userId);
      // An in-memory queue, so it cannot outlive the process — but it CAN outlive the session, and
      // a goal payout queued seconds before sign-out would otherwise fire its reveal at whoever
      // signs in next, announcing embers that are not theirs.
      clearGoalReveals();
      // Background auto check-in: stop the service (and its notification) and forget the saved
      // machine, so a phone handed to the next person never checks the last one in anywhere.
      await resetBackgroundCheckIn();
      if (userId) await unregisterPushToken(userId);
      // Same reason as the Google sign-out below: RevenueCat caches the identified user, so on a
      // shared device the next person to sign in would inherit this account's Forge Pass
      // entitlement until the SDK happened to refresh.
      await resetBilling();
      // Clear the native Google session too — otherwise the SDK's cached account survives
      // sign-out and "Continue with Google" logs straight back in with no account picker.
      await signOutGoogle();
      // Plain sign-out keeps the session resumable: the refresh token goes to the keychain and the
      // session is dropped locally only. supabase.auth.signOut() can't do that — even scope:'local'
      // calls the server's logout, which revokes the token the resume needs.
      // "Forget" never keeps one (see account-hint.ts).
      if (Platform.OS === 'web' && userId) {
        // Web keeps its own cards (web-accounts.ts): "forget" drops the card, a plain sign-out keeps
        // that account resumable from it, exactly as the phone does from its keychain.
        if (options?.forget) forgetWebAccount(userId);
        else if (await keepResumableOnWeb(userId)) return;
      }
      if (userId && !options?.forget && (await keepResumable(userId))) return;
      // Callers fire this and forget (there's no confirmation step anymore), so swallow rather
      // than leave an unhandled rejection: the local state above is already gone, which is what
      // the user asked for, and the stored session is cleared by supabase-js regardless.
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) console.warn('[auth] sign-out call failed:', signOutError);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Saves the resume token and drops the session from this device WITHOUT revoking it. False (with
 * nothing kept) when it can't: no remembered account to greet, a failed keychain write, or an
 * auth-js without `_removeSession` — the caller then signs out for real.
 *
 * `_removeSession` is auth-js internal (2.x; what signOut itself calls after the server logout). It
 * clears the stored session and emits SIGNED_OUT, which is all a local sign-out is. Feature-checked
 * rather than assumed, so an auth-js upgrade that renames it degrades to a real sign-out.
 */
async function keepResumable(userId: string): Promise<boolean> {
  const hint = await getAccountHint();
  if (hint?.user_id !== userId) return false;
  // From auth-js's store, not React state: auto-refresh rotates the token, and the copy in state can
  // trail the live one by a refresh — a stale token would only fail over to the provider sheet.
  const { data } = await supabase.auth.getSession();
  const refreshToken = data.session?.user.id === userId ? data.session.refresh_token : undefined;
  if (!refreshToken) return false;
  const removeSession = (supabase.auth as unknown as { _removeSession?: () => Promise<void> })._removeSession;
  if (typeof removeSession !== 'function') return false;
  if (!(await saveResumeToken(userId, refreshToken))) return false;
  try {
    await removeSession.call(supabase.auth);
    return true;
  } catch {
    await clearResumeToken();
    return false;
  }
}

/** The web twin of keepResumable: the token goes to web-accounts.ts's per-account slot. */
async function keepResumableOnWeb(userId: string): Promise<boolean> {
  if (!isRememberedOnWeb(userId)) return false;
  const { data } = await supabase.auth.getSession();
  const refreshToken = data.session?.user.id === userId ? data.session.refresh_token : undefined;
  if (!refreshToken) return false;
  const removeSession = (supabase.auth as unknown as { _removeSession?: () => Promise<void> })._removeSession;
  if (typeof removeSession !== 'function') return false;
  if (!saveWebResume(userId, refreshToken)) return false;
  try {
    await removeSession.call(supabase.auth);
    return true;
  } catch {
    clearWebResume(userId);
    return false;
  }
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
