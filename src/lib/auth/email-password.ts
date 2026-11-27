import { supabase } from '@/lib/supabase';

// Email + password — the v2 welcome's primary path (PHILOI_v2_DIRECTION §6 Onboarding). Plain
// Supabase password auth: a session lands on success and auth-context takes it from there exactly
// as it does for Apple/Google (profile row → needsHandle → setup-handle). Nothing here writes the
// profile.

export type EmailAuthResult = { status: 'signed-in' } | { status: 'confirm-email' };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD = 8;

export function isPlausibleEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}

export async function signInWithEmail(email: string, password: string): Promise<EmailAuthResult> {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) throw error;
  return { status: 'signed-in' };
}

/**
 * Sign up. With email confirmation on (the Supabase project default), `session` comes back null and
 * the account only signs in after the link in the inbox is tapped — the caller says so instead of
 * pretending it worked.
 */
export async function signUpWithEmail(email: string, password: string): Promise<EmailAuthResult> {
  const { data, error } = await supabase.auth.signUp({ email: email.trim().toLowerCase(), password });
  if (error) throw error;
  return data.session ? { status: 'signed-in' } : { status: 'confirm-email' };
}
