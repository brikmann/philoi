import { supabase } from '@/lib/supabase';
import { TOP_UNIVERSITIES } from '@/lib/universities';

// Which emails can CREATE an account on the web (WEB-2 §3): university addresses only. Signing in
// is never restricted — phone accounts made with Apple / Google often sit on a Gmail or an Apple
// relay address.
//
// ONE LIST: public.university_email_domains is what the server's before-user-created hook checks
// (supabase/pending/web2_university_signup_gate.sql), so the form reads the very same rows. Until
// that SQL is applied the table doesn't exist, and the form falls back to TOP_UNIVERSITIES — the
// list campus verification already resolves domains from, and the seed for that table — rather
// than to a second hand-kept list.

let cached: Promise<string[]> | null = null;

export function loadUniversityDomains(): Promise<string[]> {
  if (!cached) {
    cached = Promise.resolve(supabase.from('university_email_domains').select('domain'))
      .then(({ data, error }) => {
        if (error || !data?.length) throw error ?? new Error('empty');
        return data.map((row: { domain: string }) => row.domain.toLowerCase());
      })
      .catch(() => TOP_UNIVERSITIES.map((u) => u.domain.toLowerCase()));
  }
  return cached;
}

/** The domain itself or any subdomain of it — the same rule as public.is_university_email(). */
export function isUniversityEmail(email: string, domains: string[]): boolean {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  if (!domain) return false;
  return domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}
