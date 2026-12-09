import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { Screen } from '@/components/ui/screen';
import { FlameLogo } from '@/components/ui/flame-logo';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { isPlausibleEmail, MIN_PASSWORD, signInWithEmail, signUpWithEmail } from '@/lib/auth/email-password';
import { isAppleSignInAvailable, isSignInCancelled, signInWithApple, signInWithGoogle } from '@/lib/auth/providers';
import { AppleSignInButton } from '@/components/auth/apple-sign-in-button';
import { setClubSignupIntent } from '@/lib/club/signup-intent';
import { getErrorMessage } from '@/lib/errors';

import { EmberCta, onboardingStyles as os, StepIndicator, V2Field } from './onboarding-kit';
import { V2 } from './tokens';

// v2 WELCOME (agents/17, PHILOI_v2_DIRECTION §1 + §6): the flame, the name and how to say it, then
// email + password as the primary path, with Apple / Google as small buttons beneath. A session from
// any of the three lands in auth-context exactly as before, which routes on to setup-handle — this
// screen owns no profile writes.

type Mode = 'sign-up' | 'sign-in';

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
  const [mode, setMode] = useState<Mode>('sign-up');
  const [intent, setIntent] = useState<'student' | 'club'>('student');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    isAppleSignInAvailable().then(setAppleAvailable).catch(() => {});
  }, []);

  const canSubmit = isPlausibleEmail(email) && password.length >= (mode === 'sign-up' ? MIN_PASSWORD : 1);

  async function submit() {
    if (busy || !canSubmit) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await rememberIntent();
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

  // The pill is chosen before there's a user, so it's stashed device-side and read once the account
  // is usable: a club intent sends the root layout to /club/onboarding (S2, EVENTS_AND_CLUBS §3).
  function rememberIntent() {
    return setClubSignupIntent(CLUBS_ENABLED && intent === 'club');
  }

  // One busy flag for all three paths: two OS sheets racing each other is never what anyone meant.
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

  return (
    <Screen padded={false} backgroundColor={V2.bg} style={os.screen}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <StepIndicator current={1} />

        {/* FEED_AND_NAV §7: one welcome, a Student / Club pill that sets intent before the shared
            sign-in. Student = ember flame, Club = the same flame in purple. */}
        <View style={styles.intent} accessibilityRole="tablist">
          {(['student', 'club'] as const).map((k) => {
            const on = intent === k;
            return (
              <Pressable
                key={k}
                onPress={() => {
                  setIntent(k);
                  setError(null);
                }}
                style={[styles.intentItem, on && (k === 'club' ? styles.intentOnClub : styles.intentOn)]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}>
                <FlameLogo size={14} ramp={k === 'club' ? 'club' : 'ember'} color={on ? undefined : V2.dim} />
                <Text style={[styles.intentLabel, on && styles.toggleLabelOn]}>{k === 'student' ? 'Student' : 'Club'}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.brand}>
          <BreathingFlame reduceMotion={reduceMotion} club={intent === 'club'} />
          <Text style={styles.name}>Philoi</Text>
          <Text style={styles.say} accessibilityLabel="Pronounced fee-LOY. Greek for friends.">
            <Text style={styles.sayPhonetic}>fee-LOY</Text>
            {'  ·  '}
            <Text style={styles.sayGreek}>φίλοι</Text>, friends
          </Text>
          <Text style={styles.tagline}>{intent === 'club' ? 'Bring your club to the fire.' : 'Your campus, around one fire.'}</Text>
        </View>

        {intent === 'club' && !CLUBS_ENABLED ? (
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
        <>
        <View style={styles.toggle} accessibilityRole="tablist">
          {(['sign-up', 'sign-in'] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => {
                setMode(m);
                setError(null);
              }}
              style={[styles.toggleItem, mode === m && styles.toggleOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === m }}>
              <Text style={[styles.toggleLabel, mode === m && styles.toggleLabelOn]}>
                {m === 'sign-up' ? 'Create account' : 'Sign in'}
              </Text>
            </Pressable>
          ))}
        </View>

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

        {/* No Apple / Google on the web (WEB-2 §4): email + password only there. */}
        {Platform.OS !== 'web' && (
          <>
            <View style={styles.orRow}>
              <View style={styles.orLine} />
              <Text style={styles.orText}>or</Text>
              <View style={styles.orLine} />
            </View>

            {/* Small, equal-weight social buttons (Guideline 4.8: Apple wherever Google is, at the same
                size). Apple's own component, as the HIG requires. */}
            <View style={styles.socialRow}>
              {appleAvailable ? (
                <AppleSignInButton
                  kind="continue"
                  cornerRadius={12}
                  style={styles.socialBtn}
                  onPress={() => void social(signInWithApple)}
                />
              ) : null}
              <Pressable
                style={[styles.socialBtn, styles.googleBtn]}
                onPress={() => void social(signInWithGoogle)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Continue with Google">
                <Ionicons name="logo-google" size={15} color={V2.ink} />
                <Text style={styles.googleLabel}>Google</Text>
              </Pressable>
            </View>
          </>
        )}

        {intent === 'club' ? (
          <Text style={[os.note, styles.clubFooter]}>
            Sign in as yourself. You&apos;ll verify you&apos;re a student, pick your club, and it&apos;s confirmed by your SU&apos;s
            on-file address. Verified by a student exec &amp; the SU.
          </Text>
        ) : null}

        <View style={[os.card, styles.notes]}>
          <View style={styles.noteRow}>
            <Ionicons name="school-outline" size={15} color={V2.ember2} />
            <Text style={[os.note, styles.noteText]}>
              <Text style={styles.noteBold}>Students only.</Text> You&apos;ll verify your school email once you&apos;re in —
              that&apos;s what unlocks your campus.
            </Text>
          </View>
          <View style={styles.noteRow}>
            <Ionicons name="people-outline" size={15} color={V2.legend} />
            <Text style={[os.note, styles.noteText]}>
              We&apos;ll help you find friends in a minute — your contacts are only used if you say so.
            </Text>
          </View>
        </View>
        </>
        )}

        <Text style={styles.fine}>By continuing you agree to our Terms &amp; Privacy Policy.</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 28 },
  brand: { alignItems: 'center', marginTop: 26, marginBottom: 22 },
  flameZone: { width: 120, height: 110, alignItems: 'center', justifyContent: 'center' },
  halo: {
    position: 'absolute',
    width: 104,
    height: 104,
    borderRadius: 52,
    backgroundColor: 'rgba(255,122,47,0.22)',
  },
  name: { fontFamily: Fonts.black, fontSize: 38, letterSpacing: -0.8, color: V2.ink, marginTop: 4 },
  say: { fontFamily: Fonts.body, fontSize: 14, color: V2.dim, marginTop: 6 },
  sayPhonetic: { fontFamily: Fonts.bodyBold, color: V2.ember2 },
  sayGreek: { fontFamily: Fonts.bodySemiBold, color: V2.ink, letterSpacing: 0.5 },
  tagline: { fontFamily: Fonts.body, fontSize: 13, color: V2.faint, marginTop: 8 },
  toggle: {
    flexDirection: 'row',
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: 999,
    padding: 3,
    marginBottom: 14,
  },
  toggleItem: { flex: 1, paddingVertical: 9, borderRadius: 999, alignItems: 'center' },
  toggleOn: { backgroundColor: V2.cardSolid, borderWidth: 1, borderColor: 'rgba(255,122,47,0.45)' },
  toggleLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.dim },
  toggleLabelOn: { color: V2.ink },
  intent: {
    flexDirection: 'row',
    alignSelf: 'center',
    backgroundColor: V2.card,
    borderWidth: 1,
    borderColor: V2.line,
    borderRadius: 999,
    padding: 3,
    marginTop: 14,
  },
  intentItem: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 18, borderRadius: 999 },
  intentOn: { backgroundColor: 'rgba(255,122,47,0.16)', borderWidth: 1, borderColor: 'rgba(255,122,47,0.5)' },
  intentOnClub: { backgroundColor: 'rgba(185,139,255,0.16)', borderWidth: 1, borderColor: 'rgba(185,139,255,0.55)' },
  intentLabel: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.dim },
  haloClub: { backgroundColor: 'rgba(185,139,255,0.24)' },
  clubGate: { gap: 10 },
  clubFooter: { textAlign: 'center', marginTop: 14, marginBottom: 2, paddingHorizontal: 8 },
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
  fields: { gap: 10 },
  cta: { marginTop: 14 },
  notice: { fontFamily: Fonts.body, fontSize: 12.5, color: V2.gold, textAlign: 'center', marginTop: 8, lineHeight: 17 },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 16 },
  orLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: V2.line },
  orText: { fontFamily: Fonts.body, fontSize: 12, color: V2.faint },
  socialRow: { flexDirection: 'row', gap: 10 },
  socialBtn: { flex: 1, height: 42 },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  googleLabel: { fontFamily: Fonts.bodySemiBold, fontSize: 14, color: V2.ink },
  notes: { marginTop: 18, gap: 10 },
  noteRow: { flexDirection: 'row', gap: 9, alignItems: 'flex-start' },
  noteText: { flex: 1 },
  noteBold: { fontFamily: Fonts.bodyBold, color: V2.ink },
  fine: { fontFamily: Fonts.body, fontSize: 10.5, color: V2.faint, textAlign: 'center', marginTop: 16 },
});
