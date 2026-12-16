import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useTurnstile } from '@/components/web/turnstile-web';
import { Colors, Fonts, Spacing } from '@/constants/theme';
import { MIN_PASSWORD, isPlausibleEmail } from '@/lib/auth/email-password';
import { forgetWebAccount, listWebAccounts, takeWebResume, type WebAccount } from '@/lib/auth/web-accounts';
import { supabase } from '@/lib/supabase';
import { isUniversityEmail, loadUniversityDomains } from '@/lib/university-email';

// THE FRONT DOOR'S SIGN-IN SLOT (WEB-2 §3a) — one state machine, every state in the same slot:
//
//   1  create   university email · password · Create account · "Already have an account? Sign in"
//   2  memory   "Continue as" cards (newest first, max 5) · Use another account · Create an account
//   3a resumed  (no UI) a card whose session is still resumable signs straight in
//   3b expired  "Welcome back, @handle" · password only · Forgot password? · Sign in
//   4  signin   email (any domain) · password · Forgot password? · Sign in
//   5  error / reset — the wrong-password message on 3b/4, and ?mode=reset (request + "sent")
//
// The state lives in the URL query (front-door.web.tsx owns it) so browser Back walks the states:
// ?mode=signin → 2 or 4, &as=<userId> → 3b, &form=1 → 4 even with cards, ?mode=reset → 5.
//
// One generic sign-in error that never says whether an email has an account. The university gate
// is state 1 only; signing in accepts any address (phone accounts sit on Gmail / Apple relay).

export type DoorParams = { mode?: 'signin' | 'reset'; as?: string; form?: '1'; next?: string };

const SUBTLE = '#A99CBD';
const ERROR = '#FF8A8A';
const GENERIC_SIGNIN_ERROR = "That email and password don't match.";
const RESET_SENT = "If that email has an account, we've sent a reset link.";
const UNI_ERROR = 'Use your university email, like you@mylaurier.ca.';

type View_ = 'create' | 'memory' | 'expired' | 'signin' | 'reset';

function viewFor(params: DoorParams, accounts: WebAccount[]): View_ {
  if (params.mode === 'reset') return 'reset';
  if (params.mode !== 'signin') return 'create';
  if (params.as && accounts.some((a) => a.userId === params.as)) return 'expired';
  if (params.form === '1' || accounts.length === 0) return 'signin';
  return 'memory';
}

function codeOf(e: unknown): string {
  return (e as { code?: string } | null)?.code ?? '';
}

function origin() {
  return typeof window !== 'undefined' ? window.location.origin : 'https://philoi.app';
}

export function DoorAuth({
  params,
  navigate,
}: {
  params: DoorParams;
  navigate: (next: DoorParams, opts?: { replace?: boolean }) => void;
}) {
  const [accounts, setAccounts] = useState<WebAccount[]>(() => listWebAccounts());
  const view = viewFor(params, accounts);
  const card = view === 'expired' ? accounts.find((a) => a.userId === params.as) : undefined;

  // Shared across views so "Sign in instead?" and Forgot password keep what was typed.
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badEmail, setBadEmail] = useState(false);
  const [badPassword, setBadPassword] = useState(false);
  const [existing, setExisting] = useState(false);
  const [checkInbox, setCheckInbox] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [domains, setDomains] = useState<string[] | null>(null);
  const turnstile = useTurnstile();

  const firstField = useRef<TextInput>(null);
  const passwordField = useRef<TextInput>(null);

  useEffect(() => {
    void loadUniversityDomains().then(setDomains);
  }, []);

  // Each state opens clean (adjusted during render when the state changes, not in an effect)...
  const stateKey = `${view}:${params.as ?? ''}`;
  const [openedKey, setOpenedKey] = useState(stateKey);
  if (openedKey !== stateKey) {
    setOpenedKey(stateKey);
    setError(null);
    setBadEmail(false);
    setBadPassword(false);
    setExisting(false);
    setPassword('');
    if (view !== 'reset') setResetSent(false);
  }
  // ...with focus on its first field.
  useEffect(() => {
    const id = setTimeout(() => (view === 'expired' ? passwordField : firstField).current?.focus(), 30);
    return () => clearTimeout(id);
  }, [view, params.as]);

  const go = (next: DoorParams) => navigate({ ...next, next: params.next });

  function needsCaptcha(): boolean {
    if (turnstile.enabled && !turnstile.token) {
      setError('Finish the quick check below first.');
      return true;
    }
    return false;
  }
  const captcha = () => (turnstile.token ? { captchaToken: turnstile.token } : {});

  function checkUniversity(value: string): boolean {
    const ok = isPlausibleEmail(value) && domains !== null && isUniversityEmail(value, domains);
    setBadEmail(!ok);
    return ok;
  }

  async function create() {
    setError(null);
    setExisting(false);
    const okEmail = checkUniversity(email);
    const okPassword = password.length >= MIN_PASSWORD;
    setBadPassword(!okPassword);
    if (!okEmail) return;
    if (!okPassword) {
      setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
      return;
    }
    if (needsCaptcha()) return;
    setBusy(true);
    try {
      const clean = email.trim().toLowerCase();
      const { data, error: e } = await supabase.auth.signUp({
        email: clean,
        password,
        options: { emailRedirectTo: `${origin()}/auth/confirm`, ...captcha() },
      });
      if (e) throw e;
      // Supabase's tell for an address that is already registered (with confirmation on): a user
      // with no identities, and no error.
      if (data.user && (data.user.identities?.length ?? 0) === 0) {
        setExisting(true);
        return;
      }
      if (!data.session) setCheckInbox(clean);
      // With a session (confirmation off), auth-context takes it from here and the door lifts.
    } catch (e) {
      const code = codeOf(e);
      if (code === 'user_already_exists' || code === 'email_exists') setExisting(true);
      else if (code === 'weak_password') setError('Pick a stronger password — that one is too common or too short.');
      else if (code.startsWith('over_')) setError('Too many tries. Wait a minute, then try again.');
      else if (/universit/i.test((e as Error)?.message ?? '')) setBadEmail(true);
      else setError("Couldn't create your account. Check your connection and try again.");
    } finally {
      setBusy(false);
      turnstile.reset();
    }
  }

  async function signIn(withEmail: string) {
    setError(null);
    setBadPassword(false);
    if (!isPlausibleEmail(withEmail) || password.length === 0) {
      setBadPassword(true);
      setError(GENERIC_SIGNIN_ERROR);
      return;
    }
    if (needsCaptcha()) return;
    setBusy(true);
    try {
      const { error: e } = await supabase.auth.signInWithPassword({
        email: withEmail.trim().toLowerCase(),
        password,
        options: captcha(),
      });
      if (e) throw e;
      // Success: auth-context saves / refreshes this account's card and the door lifts (3a).
    } catch (e) {
      const code = codeOf(e);
      setPassword('');
      if (code === 'email_not_confirmed') setError('Confirm your email first — the link is in your inbox.');
      else if (code.startsWith('over_')) setError('Too many tries. Wait a minute, then try again.');
      else {
        setBadPassword(true);
        setError(GENERIC_SIGNIN_ERROR);
      }
    } finally {
      setBusy(false);
      turnstile.reset();
    }
  }

  async function sendReset(to: string) {
    setError(null);
    if (!isPlausibleEmail(to)) {
      setBadEmail(true);
      setError('Enter your email, then tap Forgot password?');
      return;
    }
    if (needsCaptcha()) return;
    setBusy(true);
    try {
      const { error: e } = await supabase.auth.resetPasswordForEmail(to.trim().toLowerCase(), {
        redirectTo: `${origin()}/reset-password`,
        ...captcha(),
      });
      // Unknown addresses don't error — only limits do. Either way the same words.
      if (e && codeOf(e).startsWith('over_')) {
        setError('Too many tries. Wait a minute, then try again.');
        return;
      }
      setResetSent(true);
      if (params.mode !== 'reset') go({ mode: 'reset' });
    } finally {
      setBusy(false);
      turnstile.reset();
    }
  }

  async function continueAs(account: WebAccount) {
    setError(null);
    const token = takeWebResume(account.userId);
    if (token) {
      setBusy(true);
      const { data, error: e } = await supabase.auth.refreshSession({ refresh_token: token });
      setBusy(false);
      if (!e && data.session) return; // 3a: signed in — the door lifts and ?next= replays
    }
    go({ mode: 'signin', as: account.userId }); // 3b
  }

  function remove(account: WebAccount) {
    forgetWebAccount(account.userId);
    const left = listWebAccounts();
    setAccounts(left);
    if (left.length === 0) navigate({ mode: 'signin', next: params.next }, { replace: true });
  }

  // ── views ──────────────────────────────────────────────────────────────────────────────────────

  if (checkInbox) {
    return (
      <View style={styles.slot}>
        <Ionicons name="mail-unread-outline" size={28} color={Colors.ember} />
        <Text style={styles.heading}>Check your inbox to confirm your email</Text>
        <Text style={styles.body}>
          We sent a link to <Text style={styles.strong}>{checkInbox}</Text>. Open it on this device to finish setting up.
        </Text>
        <Text style={styles.line}>
          Wrong address?{' '}
          <Action
            onPress={() => {
              setCheckInbox(null);
              go({});
            }}>
            Start over
          </Action>
        </Text>
      </View>
    );
  }

  let body: ReactNode;
  if (view === 'create') {
    body = (
      <>
        <Field
          ref={firstField}
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            if (badEmail) setBadEmail(false);
          }}
          onBlur={() => email.trim() && checkUniversity(email)}
          placeholder="University email (you@mylaurier.ca)"
          keyboard="email"
          invalid={badEmail}
          onSubmit={() => passwordField.current?.focus()}
        />
        {badEmail && <Text style={styles.error}>{UNI_ERROR}</Text>}
        <PasswordField
          ref={passwordField}
          value={password}
          onChangeText={setPassword}
          show={showPassword}
          onToggle={() => setShowPassword((s) => !s)}
          invalid={badPassword}
          autoComplete="new-password"
          onSubmit={() => void create()}
        />
        <EmberButton label="Create account" busy={busy} onPress={() => void create()} />
        {error && <Text style={styles.error}>{error}</Text>}
        {existing && (
          <Text style={styles.line}>
            You already have an account.{' '}
            <Action onPress={() => go({ mode: 'signin', form: '1' })}>Sign in instead?</Action>
          </Text>
        )}
        <Text style={styles.line}>
          Already have an account? <Action onPress={() => go({ mode: 'signin' })}>Sign in</Action>
        </Text>
      </>
    );
  } else if (view === 'memory') {
    body = (
      <>
        <Text style={styles.heading}>Continue as</Text>
        <View style={styles.cards}>
          {accounts.map((a, i) => (
            <AccountCard
              key={a.userId}
              account={a}
              autoFocusRef={i === 0 ? firstField : undefined}
              disabled={busy}
              onPress={() => void continueAs(a)}
              onRemove={() => remove(a)}
            />
          ))}
        </View>
        {busy && <ActivityIndicator color={Colors.ember} />}
        <Text style={styles.line}>
          Not you? <Action onPress={() => go({ mode: 'signin', form: '1' })}>Use another account</Action>
        </Text>
        <Text style={styles.line}>
          New to Philoi? <Action onPress={() => go({})}>Create an account</Action>
        </Text>
      </>
    );
  } else if (view === 'expired' && card) {
    body = (
      <>
        <View style={styles.welcome}>
          <Avatar account={card} size={44} />
          <View style={styles.flex}>
            <Text style={styles.welcomeTitle}>Welcome back, @{card.handle}</Text>
            <Text style={styles.cardEmail}>{card.maskedEmail}</Text>
          </View>
        </View>
        <PasswordField
          ref={passwordField}
          value={password}
          onChangeText={setPassword}
          show={showPassword}
          onToggle={() => setShowPassword((s) => !s)}
          invalid={badPassword}
          autoComplete="current-password"
          onSubmit={() => void signIn(card.email)}
        />
        {error && <Text style={styles.error}>{error}</Text>}
        <Text style={styles.line}>
          <Action onPress={() => void sendReset(card.email)}>Forgot password?</Action>
        </Text>
        <EmberButton label="Sign in" busy={busy} onPress={() => void signIn(card.email)} />
        <Text style={styles.line}>
          Not you? <Action onPress={() => go({ mode: 'signin', form: '1' })}>Use another account</Action>
        </Text>
      </>
    );
  } else if (view === 'reset') {
    body = resetSent ? (
      <>
        <View style={styles.sentRow}>
          <Ionicons name="checkmark-circle" size={22} color="#4ADE80" />
          <Text style={[styles.body, styles.flex]}>{RESET_SENT}</Text>
        </View>
        <Text style={styles.small}>
          Used Hide My Email with Apple? The link goes to your @privaterelay.appleid.com address and is forwarded to your
          inbox.
        </Text>
        <Text style={styles.line}>
          <Action onPress={() => go({ mode: 'signin' })}>Back to sign in</Action>
        </Text>
      </>
    ) : (
      <>
        <Text style={styles.heading}>Reset your password</Text>
        <Field
          ref={firstField}
          value={email}
          onChangeText={setEmail}
          placeholder="Email"
          keyboard="email"
          invalid={badEmail}
          onSubmit={() => void sendReset(email)}
        />
        <Text style={styles.small}>
          Used Hide My Email with Apple? Type your @privaterelay.appleid.com address — the link is forwarded to your inbox.
        </Text>
        <EmberButton label="Send reset link" busy={busy} onPress={() => void sendReset(email)} />
        {error && <Text style={styles.error}>{error}</Text>}
        <Text style={styles.line}>
          <Action onPress={() => go({ mode: 'signin' })}>Back to sign in</Action>
        </Text>
      </>
    );
  } else {
    // 4 — and 3b's fallback when its card was removed in another tab.
    body = (
      <>
        <Field
          ref={firstField}
          value={email}
          onChangeText={setEmail}
          placeholder="Email"
          keyboard="email"
          invalid={badPassword}
          onSubmit={() => passwordField.current?.focus()}
        />
        <PasswordField
          ref={passwordField}
          value={password}
          onChangeText={setPassword}
          show={showPassword}
          onToggle={() => setShowPassword((s) => !s)}
          invalid={badPassword}
          autoComplete="current-password"
          onSubmit={() => void signIn(email)}
        />
        {error && <Text style={styles.error}>{error}</Text>}
        <Text style={styles.line}>
          <Action onPress={() => void sendReset(email)}>Forgot password?</Action>
        </Text>
        <EmberButton label="Sign in" busy={busy} onPress={() => void signIn(email)} />
        <Text style={styles.small}>Signed up on the app with Apple or Google? Use Forgot password? to set one.</Text>
        <Text style={styles.line}>
          New to Philoi? <Action onPress={() => go({})}>Create an account</Action>
        </Text>
      </>
    );
  }

  return (
    <View style={styles.slot}>
      {body}
      {turnstile.element}
    </View>
  );
}

// ── pieces ───────────────────────────────────────────────────────────────────────────────────────

/** An inline text action: same colour, size and weight as the sentence, always underlined, no box.
 *  A real button to assistive tech and the keyboard (Enter / Space); focus shows as a thicker
 *  underline (public/index.html, [data-inline-action]). */
function Action({ children, onPress }: { children: ReactNode; onPress: () => void }) {
  const a11y = {
    role: 'button',
    tabIndex: 0,
    dataSet: { inlineAction: 'true' },
    onKeyDown: (e: { key: string; preventDefault: () => void }) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onPress();
      }
    },
  } as object;
  return (
    <Text {...a11y} onPress={onPress} style={styles.action}>
      {children}
    </Text>
  );
}

type FieldProps = {
  value: string;
  onChangeText: (v: string) => void;
  onBlur?: () => void;
  onSubmit?: () => void;
  placeholder: string;
  keyboard?: 'email';
  invalid?: boolean;
  ref?: React.Ref<TextInput>;
};

function Field({ value, onChangeText, onBlur, onSubmit, placeholder, keyboard, invalid, ref }: FieldProps) {
  return (
    <TextInput
      ref={ref}
      value={value}
      onChangeText={onChangeText}
      onBlur={onBlur}
      onSubmitEditing={onSubmit}
      placeholder={placeholder}
      placeholderTextColor="#7A6E93"
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType={keyboard === 'email' ? 'email-address' : 'default'}
      autoComplete={keyboard === 'email' ? 'email' : undefined}
      accessibilityLabel={placeholder}
      aria-invalid={invalid}
      style={[styles.input, invalid && styles.inputInvalid]}
    />
  );
}

function PasswordField({
  value,
  onChangeText,
  show,
  onToggle,
  invalid,
  autoComplete,
  onSubmit,
  ref,
}: {
  value: string;
  onChangeText: (v: string) => void;
  show: boolean;
  onToggle: () => void;
  invalid?: boolean;
  autoComplete: 'new-password' | 'current-password';
  onSubmit: () => void;
  ref?: React.Ref<TextInput>;
}) {
  return (
    <View style={[styles.passwordWrap, invalid && styles.inputInvalid]}>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        placeholder="Password"
        placeholderTextColor="#7A6E93"
        secureTextEntry={!show}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete={autoComplete}
        accessibilityLabel="Password"
        aria-invalid={invalid}
        style={[styles.input, styles.passwordInput]}
      />
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} style={styles.showBtn}>
        <Text style={styles.showLabel}>{show ? 'Hide' : 'Show'}</Text>
      </Pressable>
    </View>
  );
}

function EmberButton({ label, busy, onPress }: { label: string; busy: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityState={{ busy }}>
      <LinearGradient colors={['#FF7A2F', '#FFB34D']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[styles.ember, busy && styles.emberBusy]}>
        {busy ? <ActivityIndicator color="#1A0E05" /> : <Text style={styles.emberLabel}>{label}</Text>}
      </LinearGradient>
    </Pressable>
  );
}

function Avatar({ account, size }: { account: WebAccount; size: number }) {
  if (account.avatarUrl) {
    return <Image source={{ uri: account.avatarUrl }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" />;
  }
  return (
    <LinearGradient colors={['#FF7A2F', '#B98BFF']} style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={styles.avatarLetter}>{(account.displayName || account.handle).slice(0, 1).toUpperCase()}</Text>
    </LinearGradient>
  );
}

function AccountCard({
  account,
  onPress,
  onRemove,
  disabled,
  autoFocusRef,
}: {
  account: WebAccount;
  onPress: () => void;
  onRemove: () => void;
  disabled: boolean;
  autoFocusRef?: React.Ref<TextInput>;
}) {
  return (
    <View style={styles.card}>
      <Pressable
        ref={autoFocusRef as unknown as React.Ref<View>}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Continue as @${account.handle}`}
        style={styles.cardMain}>
        <Avatar account={account} size={40} />
        <View style={styles.flex}>
          <Text style={styles.cardHandle}>@{account.handle}</Text>
          <Text style={styles.cardEmail}>{account.maskedEmail}</Text>
        </View>
      </Pressable>
      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove @${account.handle} from this device`} hitSlop={8} style={styles.remove}>
        <Ionicons name="close" size={18} color={SUBTLE} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { marginTop: Spacing.four, gap: Spacing.three },
  flex: { flex: 1 },
  heading: { fontFamily: Fonts.bodyBold, fontSize: 17, color: Colors.ink },
  body: { fontFamily: Fonts.body, fontSize: 15, lineHeight: 22, color: SUBTLE },
  strong: { fontFamily: Fonts.bodySemiBold, color: Colors.ink },
  line: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, color: SUBTLE },
  small: { fontFamily: Fonts.body, fontSize: 12, lineHeight: 17, color: '#857A9C' },
  action: { color: SUBTLE, textDecorationLine: 'underline' },
  error: { fontFamily: Fonts.body, fontSize: 13, lineHeight: 18, color: ERROR },

  input: {
    height: 50,
    borderRadius: 14,
    paddingHorizontal: Spacing.three,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(169,156,189,0.28)',
    fontFamily: Fonts.body,
    fontSize: 15,
    color: Colors.ink,
  },
  inputInvalid: { borderColor: ERROR },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(169,156,189,0.28)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  passwordInput: { flex: 1, borderWidth: 0, backgroundColor: 'transparent' },
  showBtn: { paddingHorizontal: Spacing.three, height: 50, justifyContent: 'center' },
  showLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: SUBTLE },

  ember: { height: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  emberBusy: { opacity: 0.8 },
  emberLabel: { fontFamily: Fonts.bodyBold, fontSize: 16, color: '#1A0E05' },

  cards: { gap: Spacing.two },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(169,156,189,0.22)',
  },
  cardMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.three, padding: Spacing.three },
  cardHandle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: Colors.ink },
  cardEmail: { fontFamily: Fonts.body, fontSize: 13, color: SUBTLE },
  remove: { padding: Spacing.three },
  avatarLetter: { fontFamily: Fonts.bodyBold, fontSize: 16, color: '#1A0E05' },

  welcome: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  welcomeTitle: { fontFamily: Fonts.bodyBold, fontSize: 17, color: Colors.ink },
  sentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
});
