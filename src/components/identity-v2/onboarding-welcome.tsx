import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Screen } from '@/components/ui/screen';
import { FlameLogo } from '@/components/ui/flame-logo';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { isPlausibleEmail, MIN_PASSWORD, signInWithEmail, signUpWithEmail } from '@/lib/auth/email-password';
import { AppleSignInButton } from '@/components/auth/apple-sign-in-button';
import { isAppleSignInAvailable, isSignInCancelled, signInWithApple, signInWithGoogle } from '@/lib/auth/providers';
import { setClubSignupIntent } from '@/lib/club/signup-intent';
import { getErrorMessage } from '@/lib/errors';

import { EmberCta, onboardingStyles as os, V2Field } from './onboarding-kit';
import { V2, V2_EMBER_GRADIENT } from './tokens';

// v2 WELCOME (B1_DECISIONS §1): pill, flame, name, then Apple / Google stacked full width. Email +
// password sits behind a quiet link for App Store review and QA accounts. A session from any path
// lands in auth-context exactly as before, which routes on to setup-handle — this screen owns no
// profile writes.

type Mode = 'sign-up' | 'sign-in';

// Same URLs setup-handle and settings open.
const TERMS_URL = 'https://philoi.app/terms.html';
const PRIVACY_URL = 'https://philoi.app/privacy.html';

const BUTTON_HEIGHT = 50;

function BreathingFlame({ reduceMotion, club = false }: { reduceMotion: boolean; club?: boolean }) {
  const glow = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    glow.value = withRepeat(withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [reduceMotion, glow]);
  const halo = useAnimatedStyle(() => ({
    opacity: 0.35 + glow.value * 0.3,
    transform: [{ scale: 1 + glow.value * 0.08 }],
  }));
  return (
    <View style={styles.flameZone}>
      <Animated.View style={[styles.halo, club && styles.haloClub, halo]} />
      <FlameLogo size={76} ramp={club ? 'club' : 'ember'} />
    </View>
  );
}

export function OnboardingWelcome() {
  const reduceMotion = useReduceMotion();
  const [intent, setIntent] = useState<'student' | 'club'>('student');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);

  useEffect(() => {
    isAppleSignInAvailable().then(setAppleAvailable).catch(() => {});
  }, []);

  // The pill is chosen before there's a user, so it's stashed device-side and read once the account
  // is usable: a club intent sends the root layout to /club/onboarding (S2, EVENTS_AND_CLUBS §3).
  function rememberIntent() {
    return setClubSignupIntent(CLUBS_ENABLED && intent === 'club');
  }

  // One busy flag for both OS sheets: two of them racing each other is never what anyone meant.
  async function social(run: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await rememberIntent();
      await run();
    } catch (e) {
      if (!isSignInCancelled(e)) setError(getErrorMessage(e, 'Something went wrong — try again.'));
    } finally {
      setBusy(false);
    }
  }

  const clubGated = intent === 'club' && !CLUBS_ENABLED;

  return (
    <Screen padded={false} backgroundColor={V2.bg} style={os.screen}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {/* FEED_AND_NAV §7: one welcome, a Student / Club pill that sets intent before the shared
            sign-in. Student = ember flame, Club = the same flame in purple. */}
        <View style={styles.intent} accessibilityRole="tablist">
          {(['student', 'club'] as const).map((k) => {
            const on = intent === k;
            // Mock 1: the selected Student pill is the solid ember gradient with dark ink on it.
            const ember = on && k === 'student';
            return (
              <Pressable
                key={k}
                onPress={() => {
                  setIntent(k);
                  setError(null);
                }}
                style={[styles.intentItem, on && k === 'club' && styles.intentOnClub]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}>
                {ember ? (
                  <LinearGradient
                    colors={V2_EMBER_GRADIENT}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={[StyleSheet.absoluteFill, styles.intentFill]}
                  />
                ) : null}
                <FlameLogo size={14} ramp={k === 'club' ? 'club' : 'ember'} color={ember ? V2.onEmber : on ? undefined : V2.dim} />
                <Text style={[styles.intentLabel, on && styles.intentLabelOn, ember && styles.intentLabelEmber]}>
                  {k === 'student' ? 'Student' : 'Club'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.brand}>
          <BreathingFlame reduceMotion={reduceMotion} club={intent === 'club'} />
          <Text style={styles.name}>Philoi</Text>
          <Text style={styles.tagline}>
            {intent === 'club' ? 'Bring your club to the fire.' : 'Your friends, your campus, around one fire.'}
          </Text>
        </View>

        {clubGated ? (
          // The club path is present but gated for launch (students only). Club accounts, onboarding
          // and verification are S2 — EVENTS_AND_CLUBS §3–4.
          <View style={[os.card, styles.clubGate]}>
            <Text style={styles.clubTitle}>Club accounts are opening soon</Text>
            <Text style={[os.note, styles.clubBody]}>
              Verified clubs will post events that light up places on the campus map. We&apos;re onboarding clubs after
              launch. If you&apos;re a student, you can join now.
            </Text>
            <Pressable
              onPress={() => setIntent('student')}
              style={styles.clubBack}
              accessibilityRole="button"
              accessibilityLabel="Continue as a student">
              <Text style={styles.clubBackText}>I&apos;m a student</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.buttons}>
            {/* No Apple / Google on the web (WEB-2 §4): email + password only there. Native: Apple's own
                component, as the HIG requires; Google matches its size (Guideline 4.8). */}
            {Platform.OS !== 'web' && appleAvailable ? (
              <AppleSignInButton kind="continue" cornerRadius={14} style={styles.authBtn} onPress={() => void social(signInWithApple)} />
            ) : null}
            {Platform.OS !== 'web' ? (
              <Pressable
                style={({ pressed }) => [styles.authBtn, styles.googleBtn, pressed && styles.pressed]}
                onPress={() => void social(signInWithGoogle)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Continue with Google">
                <Ionicons name="logo-google" size={16} color={V2.ink} />
                <Text style={styles.googleLabel}>Continue with Google</Text>
              </Pressable>
            ) : null}

            {error ? <Text style={os.error}>{error}</Text> : null}

            <Pressable
              onPress={() => {
                setError(null);
                setEmailOpen(true);
              }}
              disabled={busy}
              hitSlop={8}
              style={styles.emailLink}
              accessibilityRole="button">
              <Text style={styles.emailLinkText}>Use email instead</Text>
            </Pressable>

            {intent === 'club' ? (
              <Text style={[os.note, styles.clubFooter]}>
                Sign in as yourself. You&apos;ll verify you&apos;re a student, pick your club, and it&apos;s confirmed by your
                SU&apos;s on-file address. Verified by a student exec &amp; the SU.
              </Text>
            ) : null}
          </View>
        )}

        <Text style={styles.fine}>
          By continuing you agree to the{' '}
          <Text style={styles.fineLink} onPress={() => void Linking.openURL(TERMS_URL)} accessibilityRole="link">
            Terms
          </Text>{' '}
          and{' '}
          <Text style={styles.fineLink} onPress={() => void Linking.openURL(PRIVACY_URL)} accessibilityRole="link">
            Privacy Policy
          </Text>
          .
        </Text>
      </ScrollView>

      <EmailSheet visible={emailOpen} onClose={() => setEmailOpen(false)} beforeSubmit={rememberIntent} />
    </Screen>
  );
}

// The email + password path, unchanged from the old inline form: sign in or create, with the
// confirm-email notice flipping to sign-in.
function EmailSheet({
  visible,
  onClose,
  beforeSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  beforeSubmit: () => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('sign-up');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canSubmit = isPlausibleEmail(email) && password.length >= (mode === 'sign-up' ? MIN_PASSWORD : 1);

  async function submit() {
    if (busy || !canSubmit) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await beforeSubmit();
      const result = mode === 'sign-up' ? await signUpWithEmail(email, password) : await signInWithEmail(email, password);
      if (result.status === 'confirm-email') {
        setNotice(`Check ${email.trim()} — tap the link we sent, then sign in here.`);
        setMode('sign-in');
      }
    } catch (e) {
      setError(getErrorMessage(e, 'Something went wrong — try again.'));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (!busy) onClose();
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" />

        <View style={[styles.sheet, { paddingBottom: insets.bottom + 18 }]}>
          <View style={styles.grab} />
          <Text style={styles.sheetTitle}>{mode === 'sign-up' ? 'Create an account' : 'Sign in with email'}</Text>

          <View style={styles.fields}>
            <V2Field
              value={email}
              onChangeText={setEmail}
              placeholder="you@school.edu"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              accessibilityLabel="Email"
              maxLength={120}
            />
            <V2Field
              value={password}
              onChangeText={setPassword}
              placeholder={mode === 'sign-up' ? `Password (${MIN_PASSWORD}+ characters)` : 'Password'}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
              textContentType={mode === 'sign-up' ? 'newPassword' : 'password'}
              accessibilityLabel="Password"
              returnKeyType="go"
              onSubmitEditing={() => void submit()}
              maxLength={72}
              trailing={
                <Pressable
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}>
                  <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={18} color={V2.dim} />
                </Pressable>
              }
            />
          </View>

          <EmberCta
            label={mode === 'sign-up' ? 'Create my account' : 'Sign in'}
            onPress={() => void submit()}
            disabled={!canSubmit}
            loading={busy}
            style={styles.cta}
          />
          {error ? <Text style={os.error}>{error}</Text> : null}
          {notice ? <Text style={styles.notice}>{notice}</Text> : null}

          {/* A quiet switch, not tabs — this sheet is a side door, not a second welcome. */}
          <Pressable
            onPress={() => {
              setMode((m) => (m === 'sign-up' ? 'sign-in' : 'sign-up'));
              setError(null);
            }}
            disabled={busy}
            hitSlop={8}
            style={styles.modeSwitch}
            accessibilityRole="button">
            <Text style={styles.modeSwitchText}>
              {mode === 'sign-up' ? 'Already have an account? ' : 'New here? '}
              <Text style={styles.modeSwitchStrong}>{mode === 'sign-up' ? 'Sign in' : 'Create one'}</Text>
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 22 },
  intent: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: 999,
    padding: 3,
    marginHorizontal: 4,
  },
  intentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: 999,
  },
  intentFill: { borderRadius: 999 },
  intentOnClub: { backgroundColor: 'rgba(185,139,255,0.16)', borderWidth: 1, borderColor: 'rgba(185,139,255,0.55)' },
  intentLabel: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.dim },
  intentLabelOn: { color: V2.ink },
  intentLabelEmber: { color: V2.onEmber, fontFamily: Fonts.black },
  // flex: 1 centres the brand in whatever space the buttons leave, as the mock does.
  brand: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 28 },
  flameZone: { width: 120, height: 110, alignItems: 'center', justifyContent: 'center' },
  halo: {
    position: 'absolute',
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: 'rgba(255,122,47,0.22)',
  },
  haloClub: { backgroundColor: 'rgba(185,139,255,0.24)' },
  name: { fontFamily: Fonts.black, fontSize: 40, letterSpacing: -1.2, color: V2.ink, marginTop: 6 },
  tagline: {
    fontFamily: Fonts.body,
    fontSize: 13.5,
    lineHeight: 19,
    color: '#C9BFE6',
    textAlign: 'center',
    marginTop: 8,
    maxWidth: 220,
  },
  buttons: { gap: 10 },
  authBtn: { alignSelf: 'stretch', height: BUTTON_HEIGHT },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  pressed: { opacity: 0.8 },
  googleLabel: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink },
  emailLink: { alignSelf: 'center', marginTop: 4, paddingVertical: 4 },
  emailLinkText: { fontFamily: Fonts.body, fontSize: 12.5, color: '#A99CBD', textDecorationLine: 'underline' },
  clubGate: { gap: 10 },
  clubFooter: { textAlign: 'center', marginTop: 4, paddingHorizontal: 8 },
  clubTitle: { fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink },
  clubBody: { lineHeight: 18 },
  clubBack: {
    marginTop: 4,
    alignSelf: 'flex-start',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,122,47,0.5)',
  },
  clubBackText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ember2 },
  fine: { fontFamily: Fonts.body, fontSize: 10.5, lineHeight: 15, color: V2.faint, textAlign: 'center', marginTop: 22 },
  fineLink: { color: V2.dim, textDecorationLine: 'underline' },
  // Sheet: opaque, or an iOS transparent Modal shows white through it.
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(6,4,10,0.55)' },
  sheet: {
    backgroundColor: V2.cardSolid,
    borderTopWidth: 1,
    borderTopColor: V2.line,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 8,
    paddingHorizontal: 20,
  },
  grab: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginBottom: 14 },
  sheetTitle: { fontFamily: Fonts.black, fontSize: 18, color: V2.ink, marginBottom: 14 },
  fields: { gap: 10 },
  cta: { marginTop: 14 },
  notice: { fontFamily: Fonts.body, fontSize: 12.5, color: V2.gold, textAlign: 'center', marginTop: 8, lineHeight: 17 },
  modeSwitch: { alignSelf: 'center', marginTop: 14, paddingVertical: 4 },
  modeSwitchText: { fontFamily: Fonts.body, fontSize: 13, color: V2.dim },
  modeSwitchStrong: { fontFamily: Fonts.bodyBold, color: V2.ember2 },
});
