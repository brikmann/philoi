import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { MatchingSwitch } from '@/components/discover/matching-opt-in';
import { PatronPicker } from '@/components/patron/patron-picker';
import { Icon, type IconName } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import { fetchUniversities } from '@/lib/api/groups';
import {
  fetchInterestVocab,
  fetchMyInterests,
  INTEREST_CATEGORIES,
  PROGRAM_CATEGORY,
  setMyInterests,
  vocabIcon,
  type VocabTag,
} from '@/lib/api/interests';
import { fetchMyMatchSettings, setMyMatchSettings } from '@/lib/api/matchmaking';
import { setMyPatron, type Patron } from '@/lib/api/patrons';
import { campfireUrl } from '@/lib/api/rooms';
import { useAuth } from '@/lib/auth/auth-context';
import { supabase } from '@/lib/supabase';
import { isReservedHandle, RESERVED_HANDLE_MESSAGE } from '@/lib/reserved-handles';
import { findCachedUniversity, resolveUniversityDomain } from '@/lib/universities';

import { EmberCta, GhostButton, onboardingStyles as os, SectionLabel, StepHeading, V2Field } from './onboarding-kit';
import { V2 } from './tokens';

// The v2 setup steps (agents/17), 2 → 7. Every write is one the v1 setup-handle already makes —
// profiles.handle/display_name/university/university_domain, set_my_patron, set_my_interests,
// set_my_match_settings — and every OPTIONAL write swallows its failure, as v1's do: an extra must
// never hold an account hostage. The consent ticked on Basics is written by the orchestrator, last.

const PRIVACY_URL = 'https://philoi.app/privacy.html';
const TERMS_URL = 'https://philoi.app/terms.html';

export type StepProps = { onNext: () => void };

// ───────────────────────────────────────── 2 · BASICS ─────────────────────────────────────────

function normalizeHandle(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
}

function Check({ on, onPress, children }: { on: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable style={styles.agree} onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <View style={[styles.box, on && styles.boxOn]}>{on ? <Ionicons name="checkmark" size={14} color={V2.onEmber} /> : null}</View>
      <Text style={styles.agreeLabel}>{children}</Text>
    </Pressable>
  );
}

export function BasicsStep({
  onNext,
  consent,
  setConsent,
}: StepProps & { consent: { age: boolean; terms: boolean }; setConsent: (c: { age: boolean; terms: boolean }) => void }) {
  const { session, profile, refreshProfile } = useAuth();
  // A first-sign-in profile with no provider name gets the email's local-part ("qa.timelapse") or
  // "New friend" as a placeholder display_name (auth-context). Neither is a name: start blank.
  const [displayName, setDisplayName] = useState(() => {
    const name = profile?.display_name?.trim() ?? '';
    const local = session?.user.email?.split('@')[0] ?? '';
    return name === '' || name === 'New friend' || name.toLowerCase() === local.toLowerCase() ? '' : name;
  });
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [lookup, setLookup] = useState<{ handle: string; taken: boolean } | null>(null);
  const [universities, setUniversities] = useState<string[]>([]);
  const [query, setQuery] = useState(profile?.university ?? '');
  const [university, setUniversity] = useState<string | null>(profile?.university ?? null);
  const [domain, setDomain] = useState<string | null>(profile?.university_domain ?? null);
  const [resolving, setResolving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchUniversities().then(setUniversities).catch(() => {});
  }, []);

  // The v1 availability check, verbatim: debounced, keyed by the handle it answered for, so a stale
  // answer can never show for a newer handle.
  useEffect(() => {
    const normalized = normalizeHandle(handle);
    if (normalized.length < 3 || !session) return;
    const timer = setTimeout(() => {
      // A route name can't be a handle: philoi.app/<handle> would open the route instead.
      if (isReservedHandle(normalized)) {
        setLookup({ handle: normalized, taken: true });
        return;
      }
      supabase
        .from('profiles')
        .select('id')
        .eq('handle', normalized)
        .neq('id', session.user.id)
        .maybeSingle()
        .then(({ data }) => setLookup({ handle: normalized, taken: Boolean(data) }));
    }, 400);
    return () => clearTimeout(timer);
  }, [handle, session]);

  const normalized = normalizeHandle(handle);
  const availability =
    normalized.length < 3 ? 'idle' : lookup?.handle !== normalized ? 'checking' : lookup.taken ? 'taken' : 'available';

  const q = query.trim().toLowerCase();
  const matches = university ? [] : universities.filter((u) => u.toLowerCase().includes(q)).slice(0, 6);
  const notListed = !university && q.length > 0 && !universities.some((u) => u.toLowerCase() === q);
  const hasSchool = Boolean(university) || notListed;

  const canContinue =
    normalized.length >= 3 &&
    availability !== 'taken' &&
    displayName.trim().length > 0 &&
    hasSchool &&
    !resolving &&
    consent.age &&
    consent.terms;

  async function pick(name: string) {
    setUniversity(name);
    setQuery(name);
    const cached = findCachedUniversity(name);
    if (cached) {
      setDomain(cached.domain);
      return;
    }
    setDomain(null);
    setResolving(true);
    try {
      setDomain(await resolveUniversityDomain(name));
    } finally {
      setResolving(false);
    }
  }

  async function save() {
    if (!session) return;
    if (isReservedHandle(normalized)) {
      setError(RESERVED_HANDLE_MESSAGE);
      return;
    }
    setSaving(true);
    setError(null);
    const { error: handleError } = await supabase
      .from('profiles')
      .update({ handle: normalized, display_name: displayName.trim() })
      .eq('id', session.user.id);
    if (handleError) {
      setError(handleError.code === '23505' ? 'That username is taken — try another.' : handleError.message);
      setSaving(false);
      return;
    }
    const resolvedUniversity = university ?? (query.trim() || null);
    const { error: schoolError } = await supabase
      .from('profiles')
      .update({ university: resolvedUniversity, university_domain: university ? domain : null })
      .eq('id', session.user.id);
    if (schoolError) {
      setError(schoolError.message);
      setSaving(false);
      return;
    }
    await refreshProfile();
    setSaving(false);
    onNext();
  }

  return (
    <>
      <StepHeading kicker="THE BASICS" title="Who's joining the fire?" sub="How your friends find you. You can change it later." />

      <SectionLabel>Your name</SectionLabel>
      <V2Field value={displayName} onChangeText={setDisplayName} placeholder="Jordan" maxLength={40} accessibilityLabel="Display name" />

      <SectionLabel>Username</SectionLabel>
      <V2Field
        prefix="@"
        value={handle}
        onChangeText={setHandle}
        placeholder="jordan23"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={20}
        accessibilityLabel="Username"
        trailing={
          availability === 'available' ? (
            <View style={styles.avail}>
              <Ionicons name="checkmark-circle" size={15} color="#4ade80" />
              <Text style={styles.availText}>available</Text>
            </View>
          ) : availability === 'taken' ? (
            <Text style={styles.takenText}>taken</Text>
          ) : availability === 'checking' ? (
            <ActivityIndicator size="small" color={V2.dim} />
          ) : null
        }
      />

      <SectionLabel>Your university</SectionLabel>
      <V2Field
        value={query}
        onChangeText={(t) => {
          setUniversity(null);
          setQuery(t);
        }}
        placeholder="Search your university"
        maxLength={80}
        accessibilityLabel="University"
        trailing={university ? <Ionicons name="checkmark-circle" size={16} color={V2.ember2} /> : <Ionicons name="search" size={15} color={V2.faint} />}
      />
      {matches.length > 0 || notListed ? (
        <View style={styles.uniList}>
          {matches.map((u) => (
            <Pressable key={u} style={styles.uniRow} onPress={() => void pick(u)} accessibilityRole="button">
              <Ionicons name="business-outline" size={14} color={V2.dim} />
              <Text style={styles.uniName} numberOfLines={1}>
                {u}
              </Text>
            </Pressable>
          ))}
          {notListed ? (
            <Text style={styles.uniNotListed}>Not listed? &quot;{query.trim()}&quot; will be saved as typed.</Text>
          ) : null}
        </View>
      ) : null}

      {university ? (
        <Pressable
          onPress={() => router.push({ pathname: '/campus-lore', params: { school: university } })}
          accessibilityRole="button"
          style={styles.lore}>
          <Ionicons name="sparkles-outline" size={16} color={V2.legend} />
          <View style={styles.flex}>
            <Text style={styles.loreTitle}>See your campus lore</Text>
            <Text style={styles.loreSub}>Who you are, and the fire you join</Text>
          </View>
          <Ionicons name="chevron-forward" size={15} color={V2.legend} />
        </Pressable>
      ) : null}

      {/* The consent gate (v1 step 1's). Required here; WRITTEN last by the orchestrator — writing
          has_consented now would release _layout's gate and eject the user mid-flow. */}
      <View style={styles.consent}>
        <Check on={consent.age} onPress={() => setConsent({ ...consent, age: !consent.age })}>
          I confirm I am <Text style={styles.bold}>18 years of age or older</Text>
        </Check>
        <Check on={consent.terms} onPress={() => setConsent({ ...consent, terms: !consent.terms })}>
          I agree to the{' '}
          <Text style={styles.link} onPress={() => Linking.openURL(TERMS_URL)}>
            Terms
          </Text>{' '}
          &amp;{' '}
          <Text style={styles.link} onPress={() => Linking.openURL(PRIVACY_URL)}>
            Privacy Policy
          </Text>
          , including <Text style={styles.bold}>zero tolerance for objectionable content and abusive behaviour</Text>
        </Check>
      </View>

      {error ? <Text style={os.error}>{error}</Text> : null}
      <EmberCta label="Continue" onPress={() => void save()} disabled={!canContinue} loading={saving} style={styles.cta} />
    </>
  );
}

// ───────────────────────────────────────── 3 · PATRON ─────────────────────────────────────────

export function PatronStep({ onNext }: StepProps) {
  const { session, profile, refreshProfile } = useAuth();
  const [patron, setPatron] = useState<Patron | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!session || !patron) return onNext();
    setSaving(true);
    try {
      await setMyPatron(session.user.id, patron.key);
      await refreshProfile();
    } catch (e) {
      console.warn('[onboarding-v2] could not save patron — continuing without one:', e);
    }
    setSaving(false);
    onNext();
  }

  return (
    <>
      <StepHeading kicker="YOUR PATRON" title="Pick a patron" sub="Just for the vibes — the persona you rep. Swap it anytime." />
      <View style={styles.patronWrap}>
        <PatronPicker value={patron?.key ?? profile?.patron_key ?? null} onChange={setPatron} />
      </View>
      <EmberCta label={patron ? `Rep ${patron.name}` : 'Continue'} onPress={() => void save()} disabled={!patron} loading={saving} style={styles.cta} />
      <GhostButton label="Skip — I'll pick later" onPress={onNext} disabled={saving} />
    </>
  );
}

// ──────────────────────────────────────── 4 · INTERESTS ───────────────────────────────────────

const MIN_INTERESTS = 3;
const MAX_INTERESTS = 12;

/** 0285's academic + KPI interest keys: what 0296 files under 'program' (not browsed) or retires. */
const PRE_0296_NOT_INTERESTS = new Set([
  'pre_med', 'compsci', 'kinesiology', 'finance', 'design', 'engineering', 'nursing', 'pre_law',
  'business', 'psychology', 'biology', 'early_riser', 'exam_season',
]);

export function InterestsStep({ onNext }: StepProps) {
  const [vocab, setVocab] = useState<VocabTag[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [open, setOpen] = useState<string[]>([]);
  // Matching starts ON, visibly (v1 interests' MatchingSwitch); null = already on, nothing to ask.
  const [matchOn, setMatchOn] = useState<boolean | null>(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([fetchInterestVocab(), fetchMyInterests()])
      .then(([v, mine]) => {
        if (!live) return;
        setVocab(v);
        setTags(mine.interest_tags);
      })
      .catch((e) => {
        console.warn('[onboarding-v2] could not load interests:', e);
        if (live) setFailed(true);
      });
    fetchMyMatchSettings()
      .then((s) => live && s.discoverable && setMatchOn(null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // QA3 (9): a server without 0296 sends 0285's vocabulary — a program list (Pre-med, CompSci …) and
  // KPI chips (Early riser, Exam season), no `category` on anything. Shown as-is that reads as "pick
  // your major", not "what you're into". Until 0296 is applied, drop the keys 0296 itself moves to
  // 'program' or retires, and show what's left in full rather than behind "+ N".
  const legacy = vocab !== null && !vocab.some((t) => t.kind === 'interest' && t.category);

  const sections = useMemo(() => {
    const interests = (vocab ?? []).filter(
      (t) => t.kind === 'interest' && !(legacy && PRE_0296_NOT_INTERESTS.has(t.key))
    );
    const known = new Set(INTEREST_CATEGORIES.map((c) => c.key));
    const groups = INTEREST_CATEGORIES.map((c) => ({
      key: c.key,
      title: c.title,
      tags: interests.filter((t) => t.category === c.key),
    })).filter((g) => g.tags.length > 0);
    const rest = interests.filter((t) => !t.category || (!known.has(t.category) && t.category !== PROGRAM_CATEGORY));
    if (rest.length > 0) groups.push({ key: 'more', title: groups.length > 0 ? 'More' : 'Interests', tags: rest });
    return groups;
  }, [vocab, legacy]);

  function toggle(key: string) {
    setTags((s) => (s.includes(key) ? s.filter((k) => k !== key) : s.length >= MAX_INTERESTS ? s : [...s, key]));
  }

  async function save() {
    setSaving(true);
    await Promise.allSettled([
      setMyInterests({ interest_tags: tags }),
      matchOn ? setMyMatchSettings({ discoverable: true }) : Promise.resolve(),
    ]).then((r) => r.forEach((x) => x.status === 'rejected' && console.warn('[onboarding-v2] interests save failed — continuing:', x.reason)));
    setSaving(false);
    onNext();
  }

  const enough = tags.length >= MIN_INTERESTS;

  return (
    <>
      <StepHeading
        kicker="WHAT YOU'RE INTO"
        title="Pick at least three"
        sub="It's how Philoi finds your people before you've done a thing."
      />
      {vocab === null && !failed ? <ActivityIndicator color={V2.ember} style={styles.loader} /> : null}
      {failed ? <Text style={os.note}>Couldn&apos;t load interests just now — you can add them from your profile.</Text> : null}

      {sections.map((s) => {
        const expanded = legacy || open.includes(s.key);
        const shown = expanded ? s.tags : s.tags.filter((t) => t.featured || tags.includes(t.key)).slice(0, 10);
        const hidden = s.tags.length - shown.length;
        return (
          <View key={s.key}>
            <SectionLabel>{s.title}</SectionLabel>
            <View style={styles.chips}>
              {shown.map((t) => {
                const on = tags.includes(t.key);
                return (
                  <Pressable
                    key={t.key}
                    onPress={() => toggle(t.key)}
                    style={[styles.chip, on && styles.chipOn]}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}>
                    <Icon name={vocabIcon(t.icon)} size={13} color={on ? V2.onEmber : V2.dim} />
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{t.label}</Text>
                  </Pressable>
                );
              })}
              {hidden > 0 ? (
                <Pressable onPress={() => setOpen((o) => [...o, s.key])} style={styles.chipMore} accessibilityRole="button">
                  <Text style={styles.chipMoreText}>+ {hidden}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}

      {matchOn !== null ? (
        <View style={styles.matchWrap}>
          <MatchingSwitch value={matchOn} onChange={setMatchOn} />
        </View>
      ) : null}

      <EmberCta
        label={enough || failed ? 'Continue' : `Pick ${MIN_INTERESTS - tags.length} more`}
        onPress={() => void save()}
        disabled={!enough && !failed}
        loading={saving}
        style={styles.cta}
      />
      {failed ? <GhostButton label="Skip for now" onPress={onNext} /> : null}
    </>
  );
}

// ──────────────────────────────────────── 5 · LOCATION ────────────────────────────────────────

// QA3 (11): the location opt-in. FOREGROUND ("while using") ONLY — the same permission the Map asks
// for (app.config: NSLocationWhenInUseUsageDescription, ACCESS_FINE/COARSE, no background mode).
// Asked here so the Map opens ready, explained first so the OS sheet isn't a cold ask. Skippable
// with no penalty: the Map still works by places list + manual check-in without it.
//
// expo-location is required lazily inside try/catch (as hooks/use-device-location does), so a binary
// without the native module reads as "unavailable" and the step just continues instead of crashing.

type LocPermission = { status: 'granted' | 'denied' | 'undetermined'; canAskAgain: boolean };
type LocModule = {
  getForegroundPermissionsAsync: () => Promise<LocPermission>;
  requestForegroundPermissionsAsync: () => Promise<LocPermission>;
};

function loadLocation(): LocModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred native import, see above
    const mod = require('expo-location') as LocModule;
    return typeof mod?.requestForegroundPermissionsAsync === 'function' ? mod : null;
  } catch {
    return null;
  }
}

type LocState = 'checking' | 'undetermined' | 'granted' | 'blocked' | 'unavailable';

const LOCATION_REASONS: { icon: IconName; title: string; sub: string }[] = [
  { icon: 'pin', title: 'The campus Map', sub: 'Opens on you, not on a guess.' },
  { icon: 'compass', title: 'Places near you', sub: 'Study spots, gyms and events close by.' },
  { icon: 'friends', title: "Who's around", sub: 'See which friends are live nearby.' },
];

export function LocationStep({ onNext }: StepProps) {
  const [state, setState] = useState<LocState>(() => (loadLocation() ? 'checking' : 'unavailable'));
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let live = true;
    const L = loadLocation();
    if (!L) return;
    L.getForegroundPermissionsAsync()
      .then((r) => {
        if (!live) return;
        setState(r.status === 'granted' ? 'granted' : r.status === 'denied' && !r.canAskAgain ? 'blocked' : 'undetermined');
      })
      .catch(() => live && setState('undetermined'));
    return () => {
      live = false;
    };
  }, []);

  async function ask() {
    const L = loadLocation();
    if (!L) return onNext();
    setAsking(true);
    try {
      // Granted or declined, the step is done: never re-ask in a row. The Map offers it again later.
      await L.requestForegroundPermissionsAsync();
    } catch (e) {
      console.warn('[onboarding-v2] location permission request failed — continuing:', e);
    }
    setAsking(false);
    onNext();
  }

  return (
    <>
      <StepHeading kicker="WHO'S AROUND" title="Turn on location" sub="Philoi uses it while the app is open to put you on the campus map." />
      <View style={[os.card, styles.locCard]}>
        {LOCATION_REASONS.map((r) => (
          <View key={r.title} style={styles.locRow}>
            <View style={styles.locIcon}>
              <Icon name={r.icon} size={16} color={V2.ember2} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.locTitle}>{r.title}</Text>
              <Text style={styles.locSub}>{r.sub}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={styles.locPrivacy}>
        <Icon name="shield" size={13} color={V2.dim} />
        <Text style={[os.note, styles.flex]}>
          This asks for while-you&apos;re-using-it only. Checking in while Philoi is closed is a separate switch, on the Map, and it&apos;s off until you turn it on. Others only ever see the venue, never your exact spot.
        </Text>
      </View>

      {state === 'granted' ? (
        <>
          <View style={styles.locOn}>
            <Icon name="check-circle" size={15} color="#4ade80" />
            <Text style={styles.locOnText}>Location is on</Text>
          </View>
          <EmberCta label="Continue" onPress={onNext} style={styles.cta} />
        </>
      ) : state === 'blocked' ? (
        <>
          <Text style={[os.note, styles.locBlocked]}>Location is off for Philoi. You can turn it on in your phone&apos;s settings.</Text>
          <EmberCta label="Open settings" onPress={() => void Linking.openSettings()} style={styles.cta} />
          <GhostButton label="Continue without it" onPress={onNext} />
        </>
      ) : state === 'unavailable' ? (
        <EmberCta label="Continue" onPress={onNext} style={styles.cta} />
      ) : (
        <>
          <EmberCta label="Turn on location" onPress={() => void ask()} disabled={state === 'checking'} loading={asking} style={styles.cta} />
          <GhostButton label="Not now" onPress={onNext} disabled={asking} />
        </>
      )}
    </>
  );
}

// ──────────────────────────────────────── 7 · CONTACTS ────────────────────────────────────────

// expo-contacts isn't in this binary (see app/invite.tsx), so "find friends" is the invite link —
// philoi.app/{username}, the same URL as your Campfire. Adding the native module is a build change.
export function ContactsStep({ onNext }: StepProps) {
  const { profile } = useAuth();
  const link = campfireUrl(profile?.handle);
  const [copied, setCopied] = useState(false);

  return (
    <>
      <StepHeading kicker="YOUR PEOPLE" title="Bring your friends" sub="Philoi's better with your crew. Share your link — they land right next to you." />
      <View style={[os.card, styles.inviteCard]}>
        <Ionicons name="people" size={28} color={V2.legend} />
        <Text style={styles.inviteLabel}>YOUR INVITE</Text>
        <Text style={styles.inviteLink} selectable>
          {link ?? 'philoi.app'}
        </Text>
        <View style={styles.inviteRow}>
          <Pressable
            style={styles.inviteBtn}
            disabled={!link}
            onPress={async () => {
              if (!link) return;
              await Clipboard.setStringAsync(`https://${link}`);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            accessibilityRole="button">
            <Text style={styles.inviteBtnText}>{copied ? 'Copied ✓' : 'Copy'}</Text>
          </Pressable>
          <Pressable
            style={[styles.inviteBtn, styles.inviteBtnPrimary]}
            disabled={!link}
            onPress={() => void Share.share({ message: `Join me on Philoi — https://${link}` })}
            accessibilityRole="button">
            <Text style={[styles.inviteBtnText, styles.inviteBtnTextPrimary]}>Share link</Text>
          </Pressable>
        </View>
      </View>
      <Text style={[os.note, styles.contactsNote]}>
        Finding friends from your contacts is coming in the next update — and it&apos;ll only ever ask first.
      </Text>
      <EmberCta label="Continue" onPress={onNext} style={styles.cta} />
      <GhostButton label="Skip" onPress={onNext} />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  cta: { marginTop: 20 },
  bold: { fontFamily: Fonts.bodyBold, color: V2.ink },
  link: { color: V2.ember2, textDecorationLine: 'underline' },
  avail: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  availText: { fontFamily: Fonts.body, fontSize: 12, color: '#4ade80' },
  takenText: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: '#ff6b6b' },
  uniList: { marginTop: 6, borderRadius: 14, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card, overflow: 'hidden' },
  uniRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: V2.line },
  uniName: { flex: 1, fontFamily: Fonts.body, fontSize: 14, color: V2.ink },
  uniNotListed: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim, padding: 12 },
  lore: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,0.4)',
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 12,
    backgroundColor: V2.card,
  },
  loreTitle: { fontFamily: Fonts.bodyBold, fontSize: 13.5, color: V2.ink },
  loreSub: { fontFamily: Fonts.body, fontSize: 11, color: V2.dim, marginTop: 1 },
  consent: { marginTop: 22, gap: 12 },
  agree: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: V2.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: V2.ember, borderColor: V2.ember },
  agreeLabel: { flex: 1, fontFamily: Fonts.body, fontSize: 13, lineHeight: 18, color: V2.dim },
  patronWrap: { marginTop: 12 },
  loader: { marginTop: 30 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  chipOn: { backgroundColor: V2.ember2, borderColor: V2.ember2 },
  chipText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ink },
  chipTextOn: { color: V2.onEmber },
  chipMore: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: V2.line, borderStyle: 'dashed' },
  chipMoreText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.dim },
  matchWrap: { marginTop: 20 },
  inviteCard: { alignItems: 'center', gap: 6, marginTop: 16, paddingVertical: 20 },
  inviteLabel: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, marginTop: 6 },
  inviteLink: { fontFamily: Fonts.bodyBold, fontSize: 17, color: V2.ember2 },
  inviteRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  inviteBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: V2.line },
  inviteBtnPrimary: { backgroundColor: V2.ember, borderColor: V2.ember },
  inviteBtnText: { fontFamily: Fonts.bodyBold, fontSize: 13, color: V2.ink },
  inviteBtnTextPrimary: { color: V2.onEmber },
  contactsNote: { marginTop: 14, textAlign: 'center' },
  locCard: { marginTop: 16, gap: 14, paddingVertical: 16 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  locIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,176,90,0.12)',
  },
  locTitle: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  locSub: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim, marginTop: 1 },
  locPrivacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 14 },
  locOn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 18 },
  locOnText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: '#4ade80' },
  locBlocked: { marginTop: 16, textAlign: 'center' },
});
