import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Screen } from '@/components/ui/screen';
import { Fonts } from '@/constants/theme';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import { fetchSuggestedForests } from '@/lib/api/interests';
import { fetchGrindAlikes } from '@/lib/api/matchmaking';
import { CLUBS_ENABLED } from '@/constants/feature-flags';
import { useAuth } from '@/lib/auth/auth-context';
import { isClubSignupIntent } from '@/lib/club/signup-intent';
import { getErrorMessage } from '@/lib/errors';
import { markOnboardingDone } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';
import { markTutorialDone } from '@/lib/tutorial';

import { EmberCta, ONBOARDING_TOTAL_STEPS, onboardingStyles as os, StepHeading, StepIndicator } from './onboarding-kit';
import { OnboardingRadar, type RadarBlip } from './onboarding-radar';
import { ConnectStep } from './onboarding-connect';
import { BasicsStep, ContactsStep, InterestsStep, LocationStep, PatronStep } from './onboarding-steps';
import { V2 } from './tokens';

// v2 SETUP (agents/17): steps 2–8 of the run, the welcome being 1 — basics, patron, interests,
// location (QA3: foreground-only opt-in, skippable), connect, contacts, finding your people.
// Campus EMAIL VERIFICATION IS NOT A STEP HERE (QA3): it is offered after onboarding — the dismissible
// VerifyCampusCard on Home, Settings → Campus, and the Map's own gate — so setup never waits on an
// inbox, and nothing downstream assumes it happened during setup. Rendered by setup-handle.tsx under
// UI_V2, so it sits behind exactly the same _layout gate — Stack.Protected on `needsHandle ||
// needsConsent`. One local `step`, like v1, so Back is just state, never navigation across the gate.
//
// 🔴 CONSENT IS ASKED ON BASICS BUT WRITTEN LAST (v1's rule, same reason): `has_consented` is what
// releases the gate. Written on step 2 it would eject the user at the next profile refresh with the
// rest of the flow never shown. `enterPhiloi` — from the radar step — is the only place it is written.
//
// Hand-off: identical to v1's enterPhiloi (consent → onboarding done → tutorial offered → refresh),
// minus markInterestsPending. Interests were asked here (step 4) and the radar is v2's "finding your
// people", so the root layout's /interests → matchmaking leg is not re-run; the gate drops this
// screen and the user lands on Home.

const CONSENT_VERSION = '2026-06-30';

type Step = 2 | 3 | 4 | 5 | 6 | 7 | 8;

export function OnboardingSetup() {
  const { session, refreshProfile } = useAuth();
  const [step, setStep] = useState<Step>(2);
  const [consent, setConsent] = useState({ age: false, terms: false });
  const [entering, setEntering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // S2: someone who picked Club on the welcome is here to set up their club, not their own feed.
  // Basics (handle, school, consent) is all they need first; club onboarding takes over from there.
  const [clubIntent, setClubIntent] = useState(false);
  useEffect(() => {
    if (CLUBS_ENABLED) isClubSignupIntent().then(setClubIntent).catch(() => {});
  }, []);

  const next = () => {
    if (clubIntent && step === 2) {
      void enterPhiloi();
      return;
    }
    setStep((s) => (s < 8 ? ((s + 1) as Step) : s));
  };
  const back = () => setStep((s) => (s > 2 ? ((s - 1) as Step) : s));

  async function enterPhiloi() {
    if (!session || !consent.age || !consent.terms) {
      // Can only happen if Basics was somehow skipped; send them back to tick it.
      setStep(2);
      return;
    }
    setEntering(true);
    setError(null);
    try {
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ has_consented: true, consented_at: new Date().toISOString(), consent_version: CONSENT_VERSION })
        .eq('id', session.user.id);
      if (updateError) throw updateError;
      await markOnboardingDone().catch(() => {});
      await markTutorialDone(session.user.id).catch(() => {});
      await refreshProfile();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not save your consent — try again.'));
    } finally {
      setEntering(false);
    }
  }

  return (
    <Screen padded={false} backgroundColor={V2.bg} style={os.screen}>
      <View style={styles.top}>
        {step > 2 && step < 8 ? (
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn}>
            <Ionicons name="chevron-back" size={20} color={V2.dim} />
          </Pressable>
        ) : (
          <View style={styles.backBtn} />
        )}
        <View style={styles.flex}>
          <StepIndicator current={step - 1} />
        </View>
        <Text style={styles.count}>
          {step - 1}/{ONBOARDING_TOTAL_STEPS}
        </Text>
      </View>

      {step === 8 ? (
        <FindingStep onEnter={() => void enterPhiloi()} entering={entering} error={error} />
      ) : (
        <ScrollView
          key={step}
          style={styles.flex}
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {step === 2 && <BasicsStep onNext={next} consent={consent} setConsent={setConsent} />}
          {step === 3 && <PatronStep onNext={next} />}
          {step === 4 && <InterestsStep onNext={next} />}
          {step === 5 && <LocationStep onNext={next} />}
          {step === 6 && <ConnectStep onNext={next} />}
          {step === 7 && <ContactsStep onNext={next} />}
        </ScrollView>
      )}
    </Screen>
  );
}

// ──────────────────────────────────── 8 · FINDING YOUR PEOPLE ───────────────────────────────────

const MIN_SWEEP_MS = 3200;

// Shown only when neither RPC found anything — kinds of fire, not invented people.
const DECORATIVE: RadarBlip[] = [
  { key: 'd-study', label: 'Study', kind: 'club' },
  { key: 'd-gym', label: 'Gym', kind: 'club' },
  { key: 'd-campus', label: 'Campus', kind: 'club' },
  { key: 'd-run', label: 'Run club', kind: 'club' },
];

function FindingStep({ onEnter, entering, error }: { onEnter: () => void; entering: boolean; error: string | null }) {
  const reduceMotion = useReduceMotion();
  const [found, setFound] = useState<{ people: RadarBlip[]; clubs: RadarBlip[] } | null>(null);
  const [swept, setSwept] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.allSettled([fetchGrindAlikes(undefined, 5), fetchSuggestedForests(4)]).then(([p, c]) => {
      if (!live) return;
      const people: RadarBlip[] =
        p.status === 'fulfilled'
          ? p.value.map((g) => ({ key: `u-${g.user_id}`, label: g.display_name || `@${g.handle ?? ''}`, kind: 'friend', avatarUrl: g.avatar_url }))
          : [];
      const clubs: RadarBlip[] =
        c.status === 'fulfilled' ? c.value.map((f) => ({ key: `f-${f.id}`, label: f.name, kind: 'club' })) : [];
      setFound({ people, clubs });
    });
    const timer = setTimeout(() => live && setSwept(true), reduceMotion ? 0 : MIN_SWEEP_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [reduceMotion]);

  const real = found ? [...found.people, ...found.clubs] : [];
  // Interleave so people and clubs alternate around the ring.
  const blips = found ? (real.length > 0 ? interleave(found.people, found.clubs) : DECORATIVE) : [];
  const done = swept && found !== null;

  const summary = !found
    ? ''
    : real.length === 0
      ? 'Your fire is lit. As people on your campus join, they’ll show up here.'
      : [
          found.people.length ? `${found.people.length} ${found.people.length === 1 ? 'person' : 'people'} like you` : null,
          found.clubs.length ? `${found.clubs.length} ${found.clubs.length === 1 ? 'club' : 'clubs'} to join` : null,
        ]
          .filter(Boolean)
          .join(' · ');

  return (
    <View style={styles.finding}>
      <StepHeading
        kicker="ALMOST THERE"
        title={done ? 'Found your people' : 'Finding your people…'}
        sub={done ? summary : 'Matching your interests and campus.'}
      />
      <View style={styles.radarZone}>
        <OnboardingRadar blips={blips} reduceMotion={reduceMotion} />
      </View>
      {done ? (
        <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(400)} style={styles.enter}>
          {error ? <Text style={os.error}>{error}</Text> : null}
          <EmberCta label="Enter Philoi →" onPress={onEnter} loading={entering} />
        </Animated.View>
      ) : null}
    </View>
  );
}

function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 8 },
  backBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  count: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: V2.faint, width: 28, textAlign: 'right' },
  scroll: { paddingHorizontal: 20, paddingBottom: 30 },
  finding: { flex: 1, paddingHorizontal: 20, paddingBottom: 16 },
  radarZone: { flex: 1, justifyContent: 'center' },
  enter: { gap: 6 },
});
