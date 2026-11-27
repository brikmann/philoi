import { useAuth } from '@/lib/auth/auth-context';

/**
 * The one client-side "is this account campus-verified?" check (FIX-D / FIX-E).
 *
 * `verified` mirrors profiles.university_email_verified, which campus verification
 * (lib/api/campus-verification.ts) sets server-side and which the server's my_verified_campus()
 * (0308) also reads — so gating the Map on this can never disagree with what presence RPCs allow.
 * `canVerify` is false when the school has no known email domain (nothing to send a code to), so a
 * gate can say "can't be verified yet" instead of offering a Verify button that can only fail.
 */
export function useCampusVerified(): {
  verified: boolean;
  canVerify: boolean;
  university: string | null;
  /** Where to send someone to verify (Settings → Campus). */
  verifyRoute: '/campus';
} {
  const { profile } = useAuth();
  return {
    verified: Boolean(profile?.university_email_verified),
    canVerify: Boolean(profile?.university && profile?.university_domain),
    university: profile?.university ?? null,
    verifyRoute: '/campus',
  };
}
