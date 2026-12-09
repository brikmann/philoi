// WEB account memory (WEB-2 §3a): "Continue as @handle" cards on the front door, the browser version
// of the phone's account-hint.ts. Web only — nothing on iOS / Android reads or writes these keys.
//
// TWO STORES, DELIBERATELY SEPARATE:
//   • philoi.accounts — the cards: public profile fields, the email (shown masked; kept whole only
//     because "Welcome back" signs in with a password field alone, so the email it signs in with has
//     to come from here), newest first, at most 5. Never a password, never a token.
//   • philoi.resume.<userId> — one refresh token per remembered account, written only by a plain
//     sign-out and consumed (single use) by tapping that account's card. It is what makes a card
//     "still signed in" (state 3a). The same trade the phone makes (account-hint.ts): a plain
//     sign-out leaves that session alive on the server until it is resumed or expires. "Remove from
//     this device" deletes both the card and the token, and a live sign-in of that account clears
//     its token (it is only ever kept for the gap between signing out and coming back).
//
// localStorage, not the secure-store shim: on web both are localStorage anyway, and supabase-js
// keeps the live session there too, so this adds no exposure the session doesn't already have.

export type WebAccount = {
  userId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  maskedEmail: string;
  /** Prefills the hidden email on the "Welcome back" password-only form. Never displayed whole. */
  email: string;
  savedAt: string;
};

const ACCOUNTS_KEY = 'philoi.accounts';
const RESUME_PREFIX = 'philoi.resume.';
const MAX_ACCOUNTS = 5;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** n••••@mylaurier.ca — the first letter, then dots; the domain stays readable. */
export function maskEmail(email: string): string {
  const [local, domain] = email.trim().toLowerCase().split('@');
  if (!local || !domain) return '';
  return `${local[0]}••••@${domain}`;
}

export function listWebAccounts(): WebAccount[] {
  const raw = storage()?.getItem(ACCOUNTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (a): a is WebAccount =>
          typeof a?.userId === 'string' && typeof a.handle === 'string' && a.handle.length > 0 && typeof a.maskedEmail === 'string' && typeof a.email === 'string',
      )
      .slice(0, MAX_ACCOUNTS);
  } catch {
    return [];
  }
}

function write(accounts: WebAccount[]) {
  try {
    storage()?.setItem(ACCOUNTS_KEY, JSON.stringify(accounts.slice(0, MAX_ACCOUNTS)));
  } catch {
    // Full or blocked storage: the next visit just doesn't remember this account.
  }
}

/** Save or refresh a card (moves it to the front). The 6th-oldest falls off, with its token. */
export function rememberWebAccount(account: Omit<WebAccount, 'savedAt'>) {
  const rest = listWebAccounts().filter((a) => a.userId !== account.userId);
  const next = [{ ...account, savedAt: new Date().toISOString() }, ...rest];
  for (const dropped of next.slice(MAX_ACCOUNTS)) clearWebResume(dropped.userId);
  write(next);
}

/** "×" — forget the card and the session it could resume. */
export function forgetWebAccount(userId: string) {
  write(listWebAccounts().filter((a) => a.userId !== userId));
  clearWebResume(userId);
}

export function isRememberedOnWeb(userId: string): boolean {
  return listWebAccounts().some((a) => a.userId === userId);
}

export function saveWebResume(userId: string, refreshToken: string): boolean {
  try {
    storage()?.setItem(RESUME_PREFIX + userId, refreshToken);
    return true;
  } catch {
    return false;
  }
}

export function hasWebResume(userId: string): boolean {
  return Boolean(storage()?.getItem(RESUME_PREFIX + userId));
}

/** Reads AND deletes: a refresh rotates the token, so it is single use either way. */
export function takeWebResume(userId: string): string | null {
  const s = storage();
  const token = s?.getItem(RESUME_PREFIX + userId) ?? null;
  s?.removeItem(RESUME_PREFIX + userId);
  return token;
}

export function clearWebResume(userId: string) {
  try {
    storage()?.removeItem(RESUME_PREFIX + userId);
  } catch {
    // Best effort.
  }
}
