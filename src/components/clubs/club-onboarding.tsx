import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CampusVerification } from '@/components/campus-verification';
import { GhostButton, onboardingStyles as os, SectionLabel, StepHeading, StepIndicator, V2Field } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { Fonts } from '@/constants/theme';
import {
  acceptClubInvite,
  CLUB_CATEGORIES,
  CLUB_LINK_LABEL_MAX,
  CLUB_LINK_MAX,
  cleanClubLinks,
  createClub,
  fetchMyClubInvites,
  inviteClubExec,
  searchClubDirectory,
  uploadClubLogo,
  type ClubCategory,
  type ClubDirectoryRow,
  type ClubInvite,
  type ClubLink,
  type MyClub,
} from '@/lib/api/clubs';
import { useAuth } from '@/lib/auth/auth-context';
import { useClubMode } from '@/lib/club/club-mode';
import { setClubSignupIntent } from '@/lib/club/signup-intent';
import { getErrorMessage } from '@/lib/errors';

import { CLUB, ClubCta, ClubLogo, ClubStatusChip } from './club-kit';

// CLUB ONBOARDING (EVENTS_AND_CLUBS §3). Step 1 is the welcome's Club pill; this screen is 2–8:
//   2–3 verify you're a student (the existing send_uni_code / verify_uni_code, via CampusVerification,
//       which owns its own email → code stages) · 4 which club · 5 set it up · 6 add your exec ·
//   7 confirm your club (Gate 2) · 8 pending → dashboard.
//
// 🔌 SU SEAM: steps 2–3 are the temporary "vouched for by a student exec" gate. When an SU partnership
// lands they become an SU-issued club login / bulk exec confirmation; steps 4–8 stay identical.
//
// 🔌 GATE 2 (S2 prompt 02): step 7 shows the masked on-file address and explains the one-tap email.
// Sending it is prompt 02's edge function; until then the club stays pending.

type Step = 2 | 4 | 5 | 6 | 7 | 8;
const TOTAL = 8;

export function ClubOnboarding() {
  const router = useRouter();
  const { session, profile, refreshProfile } = useAuth();
  const { refresh, enterClubMode } = useClubMode();
  const verified = Boolean(profile?.university_email_verified);
  const [step, setStep] = useState<Step>(verified ? 4 : 2);
  const [picked, setPicked] = useState<ClubDirectoryRow | null>(null);
  const [requestName, setRequestName] = useState<string | null>(null);
  const [club, setClub] = useState<MyClub | null>(null);

  // The pill brought them here; the intent has done its job either way.
  useEffect(() => {
    setClubSignupIntent(false).catch(() => {});
  }, []);

  // Only setup (5) goes back, to the picker. Once the club exists (6+) there is nothing to undo here.
  const canGoBack = step === 5;
  const back = () => setStep(4);

  async function finish(clubId: string) {
    await enterClubMode(clubId);
    // Pop back to the Home this was opened over (it now renders the club dashboard) rather than
    // stacking a second copy of the tabs.
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  async function adoptClub(clubId: string) {
    const list = await refresh();
    setClub(list.find((c) => c.id === clubId) ?? null);
  }

  return (
    <Screen padded={false} backgroundColor={V2.bg} style={os.screen}>
      <View style={styles.top}>
        {canGoBack ? (
          <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={styles.backBtn}>
            <Icon name="back" size={20} color={V2.dim} />
          </Pressable>
        ) : (
          <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.backBtn}>
            <Icon name="close" size={18} color={V2.dim} />
          </Pressable>
        )}
        <View style={styles.flex}>
          <StepIndicator current={step} total={TOTAL} />
        </View>
        <Text style={styles.count}>
          {step}/{TOTAL}
        </Text>
      </View>

      <ScrollView key={step} style={styles.flex} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {step === 2 && (
          <VerifyStudentStep
            university={profile?.university ?? null}
            domain={profile?.university_domain ?? null}
            onVerified={async () => {
              await refreshProfile();
              setStep(4);
            }}
          />
        )}
        {step === 4 && (
          <PickClubStep
            onPick={(row) => {
              setPicked(row);
              setRequestName(null);
              setStep(5);
            }}
            onRequestAdd={(name) => {
              setPicked(null);
              setRequestName(name);
              setStep(5);
            }}
            onAccepted={(clubId) => void finish(clubId)}
          />
        )}
        {step === 5 && session && (
          <SetupClubStep
            userId={session.user.id}
            picked={picked}
            requestName={requestName}
            onCreated={async (clubId) => {
              await adoptClub(clubId);
              setStep(6);
            }}
          />
        )}
        {step === 6 && club && <ExecStep club={club} onNext={() => setStep(7)} />}
        {step === 7 && club && <ConfirmStep club={club} onNext={() => setStep(8)} />}
        {step === 8 && club && <DoneStep club={club} onOpen={() => void finish(club.id)} />}
      </ScrollView>
    </Screen>
  );
}

// ─────────────────────────── 2–3 · verify you're a student ───────────────────────────

function VerifyStudentStep({
  university,
  domain,
  onVerified,
}: {
  university: string | null;
  domain: string | null;
  onVerified: () => void;
}) {
  const router = useRouter();
  return (
    <View>
      <StepHeading
        kicker="CLUB SETUP"
        title={university ? `Verify you're a ${shortSchool(university)} student` : 'Verify your school email'}
        sub="Every club on Philoi is run by real students. This proves you’re one. It doesn’t prove you run the club yet; that comes at the end."
      />
      {university && domain ? (
        <View style={styles.block}>
          <CampusVerification university={university} domain={domain} onVerified={() => onVerified()} verifyCtaLabel="Verify" skipLabel="Not now" onSkip={() => router.back()} />
        </View>
      ) : (
        <View style={[os.card, styles.block]}>
          <Text style={styles.cardTitle}>Pick your school first</Text>
          <Text style={os.note}>Set your school in Settings, then come back here to verify and set up your club.</Text>
          <ClubCta label="Open Settings" onPress={() => router.push('/settings' as never)} style={styles.cardCta} />
        </View>
      )}
    </View>
  );
}

function shortSchool(name: string): string {
  if (/laurier/i.test(name)) return 'Laurier';
  if (/waterloo/i.test(name)) return 'Waterloo';
  return name;
}

// ─────────────────────────── 4 · which club is this? ───────────────────────────

function PickClubStep({
  onPick,
  onRequestAdd,
  onAccepted,
}: {
  onPick: (row: ClubDirectoryRow) => void;
  onRequestAdd: (name: string) => void;
  onAccepted: (clubId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<ClubDirectoryRow[] | null>(null);
  const [invites, setInvites] = useState<ClubInvite[]>([]);
  const [accepting, setAccepting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    fetchMyClubInvites()
      .then(setInvites)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const mine = ++seq.current;
    const t = setTimeout(() => {
      searchClubDirectory(query)
        .then((r) => mine === seq.current && setRows(r))
        .catch((e) => {
          if (mine !== seq.current) return;
          setRows([]);
          setError(getErrorMessage(e, 'Could not load the club directory.'));
        });
    }, 220);
    return () => clearTimeout(t);
  }, [query]);

  async function accept(inv: ClubInvite) {
    setAccepting(inv.id);
    setError(null);
    try {
      onAccepted(await acceptClubInvite(inv.id));
    } catch (e) {
      setError(getErrorMessage(e, 'Could not accept that invite.'));
    } finally {
      setAccepting(null);
    }
  }

  return (
    <View>
      <StepHeading kicker="CLUB SETUP" title="Which club is this?" sub="Search your Students' Union club directory." />

      {invites.length > 0 ? (
        <>
          <SectionLabel>You’ve been invited</SectionLabel>
          {invites.map((inv) => (
            <View key={inv.id} style={[os.card, styles.row]}>
              <ClubLogo name={inv.club_name} uri={inv.club_logo_url} size={40} />
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{inv.club_name}</Text>
                <Text style={os.note}>{inv.invited_by_name ? `${inv.invited_by_name} added you as an exec` : 'You were added as an exec'}</Text>
              </View>
              <Pressable onPress={() => void accept(inv)} disabled={accepting !== null} style={styles.smallBtn} accessibilityRole="button" accessibilityLabel={`Join ${inv.club_name} as an exec`}>
                <Text style={styles.smallBtnText}>{accepting === inv.id ? '…' : 'Join'}</Text>
              </Pressable>
            </View>
          ))}
        </>
      ) : null}

      <V2Field value={query} onChangeText={setQuery} placeholder="Search clubs" autoCorrect={false} returnKeyType="search" style={styles.block} />
      {error ? <Text style={os.error}>{error}</Text> : null}

      <View style={styles.list}>
        {(rows ?? []).map((r) => (
          <Pressable
            key={r.id}
            onPress={() => (r.claimed ? Alert.alert('Already on Philoi', `${r.name} is already set up. Ask one of its execs to add you.`) : onPick(r))}
            style={({ pressed }) => [os.card, styles.row, pressed && styles.pressed, r.claimed && styles.dim]}
            accessibilityRole="button"
            accessibilityLabel={r.claimed ? `${r.name}, already on Philoi` : r.name}>
            <ClubLogo name={r.name} uri={null} size={36} />
            <View style={styles.flex}>
              <Text style={styles.rowTitle}>{r.name}</Text>
              {r.category ? <Text style={os.note}>{r.category}</Text> : null}
            </View>
            {r.claimed ? <ClubStatusChip status="verified" /> : <Icon name="forward" size={16} color={V2.dim} />}
          </Pressable>
        ))}
        {rows && rows.length === 0 && !error ? (
          <Text style={[os.note, styles.empty]}>{query.trim() ? `No club called "${query.trim()}" in the directory.` : 'Start typing your club name.'}</Text>
        ) : null}
      </View>

      <GhostButton
        label={query.trim() ? `Can’t find it? Request to add "${query.trim()}" →` : "Can’t find it? Request to add →"}
        onPress={() => onRequestAdd(query.trim())}
      />
    </View>
  );
}

// ─────────────────────────── 5 · set up the club ───────────────────────────

const LINK_PRESETS = ['Discord', 'Instagram', 'Tickets'];

function SetupClubStep({
  userId,
  picked,
  requestName,
  onCreated,
}: {
  userId: string;
  picked: ClubDirectoryRow | null;
  requestName: string | null;
  onCreated: (clubId: string) => void;
}) {
  const [name, setName] = useState(picked?.name ?? requestName ?? '');
  const [category, setCategory] = useState<ClubCategory | null>(() => {
    const c = picked?.category?.toLowerCase();
    return CLUB_CATEGORIES.find((x) => x.key === c)?.key ?? null;
  });
  const [bio, setBio] = useState('');
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const [links, setLinks] = useState<ClubLink[]>(LINK_PRESETS.map((label) => ({ label, url: '' })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pickLogo() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Photo access needed', 'Turn it on in Settings to add a logo.');
      return;
    }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true, aspect: [1, 1] });
    if (!r.canceled && r.assets[0]) setLogoUri(r.assets[0].uri);
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const logoUrl = logoUri ? await uploadClubLogo(userId, logoUri) : null;
      const id = await createClub({
        directoryId: picked?.id ?? null,
        name: name.trim(),
        category,
        bio: bio.trim() || null,
        logoUrl,
        links: cleanClubLinks(links).filter((l) => l.url),
      });
      onCreated(id);
    } catch (e) {
      setError(getErrorMessage(e, 'Could not set up the club.'));
    } finally {
      setBusy(false);
    }
  }

  const nameLocked = Boolean(picked);

  return (
    <View>
      <StepHeading kicker="CLUB SETUP" title="Set up the club" sub="This is what students see on your events. You can change it later." />

      <View style={styles.logoRow}>
        <Pressable onPress={() => void pickLogo()} accessibilityRole="button" accessibilityLabel={logoUri ? 'Change logo' : 'Add a logo'}>
          <ClubLogo name={name || 'Club'} uri={logoUri} size={72} />
          <View style={styles.logoBadge}>
            <Icon name={logoUri ? 'edit' : 'plus'} size={12} color={CLUB.onAccent} />
          </View>
        </Pressable>
        <View style={styles.flex}>
          <V2Field value={name} onChangeText={setName} placeholder="Club name" editable={!nameLocked} maxLength={80} />
          {nameLocked ? <Text style={[os.note, styles.hint]}>From the SU directory</Text> : null}
        </View>
      </View>

      <SectionLabel>Category</SectionLabel>
      <View style={styles.chips}>
        {CLUB_CATEGORIES.map((c) => {
          const on = category === c.key;
          return (
            <Pressable key={c.key} onPress={() => setCategory(on ? null : c.key)} style={[styles.catChip, on && styles.catChipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Text style={[styles.catText, on && styles.catTextOn]}>{c.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <SectionLabel>About</SectionLabel>
      <V2Field value={bio} onChangeText={setBio} placeholder="One line about the club (optional)" maxLength={300} multiline />

      <SectionLabel>Default links</SectionLabel>
      <Text style={[os.note, styles.hint]}>These prefill the buttons on every event you post.</Text>
      {links.map((l, i) => (
        <View key={i} style={styles.linkRow}>
          <V2Field
            value={l.label}
            onChangeText={(t) => setLinks((cur) => cur.map((x, j) => (j === i ? { ...x, label: t } : x)))}
            placeholder="Label"
            maxLength={CLUB_LINK_LABEL_MAX}
            style={styles.linkLabel}
          />
          <V2Field
            value={l.url}
            onChangeText={(t) => setLinks((cur) => cur.map((x, j) => (j === i ? { ...x, url: t } : x)))}
            placeholder="https://"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.flex}
          />
        </View>
      ))}
      {links.length < CLUB_LINK_MAX ? <GhostButton label="+ Add a link" onPress={() => setLinks((cur) => [...cur, { label: '', url: '' }])} /> : null}

      {error ? <Text style={os.error}>{error}</Text> : null}
      <ClubCta label="Continue" onPress={() => void create()} loading={busy} disabled={!name.trim()} style={styles.cta} />
    </View>
  );
}

// ─────────────────────────── 6 · add your exec ───────────────────────────

function ExecStep({ club, onNext }: { club: MyClub; onNext: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function invite() {
    setBusy(true);
    setError(null);
    try {
      await inviteClubExec(club.id, email);
      setSent((s) => [...s, email.trim().toLowerCase()]);
      setEmail('');
    } catch (e) {
      setError(getErrorMessage(e, 'Could not add that exec.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <StepHeading
        kicker="OPTIONAL"
        title="Add your exec"
        sub="Invite co-admins by their student email. Each one verifies the same way you did, then they can post for the club too."
      />
      <View style={styles.inviteRow}>
        <V2Field value={email} onChangeText={setEmail} placeholder="name@mylaurier.ca" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" style={styles.flex} />
        <Pressable onPress={() => void invite()} disabled={busy || !email.includes('@')} style={[styles.smallBtn, (busy || !email.includes('@')) && styles.dim]} accessibilityRole="button" accessibilityLabel="Send invite">
          <Text style={styles.smallBtnText}>{busy ? '…' : 'Invite'}</Text>
        </Pressable>
      </View>
      {error ? <Text style={os.error}>{error}</Text> : null}
      {sent.map((s) => (
        <View key={s} style={styles.sentRow}>
          <Icon name="check" size={13} color={CLUB.accent} />
          <Text style={os.note}>{s}: they’ll see it when they open club setup</Text>
        </View>
      ))}
      <ClubCta label={sent.length ? 'Continue' : 'Skip for now'} onPress={onNext} style={styles.cta} />
    </View>
  );
}

// ─────────────────────────── 7 · confirm your club (Gate 2) ───────────────────────────

function ConfirmStep({ club, onNext }: { club: MyClub; onNext: () => void }) {
  return (
    <View>
      <StepHeading
        kicker="LAST STEP"
        title="Confirm your club"
        sub="So nobody can pose as your club, we confirm with the address your Students’ Union has on file. Whoever has that inbox taps once and you’re live."
      />
      <View style={[os.card, styles.block]}>
        {club.on_roster && club.contact_hint ? (
          <>
            <Text style={styles.label}>ON FILE WITH THE SU</Text>
            <View style={styles.row}>
              <Icon name="mail" size={18} color={CLUB.accent} />
              <Text style={styles.email}>{club.contact_hint}</Text>
              <Icon name="lock" size={14} color={V2.faint} />
            </View>
            <Text style={[os.note, styles.hint]}>
              You can’t change this address. That’s the point: it’s how we know the club approves. Usually it’s the president’s inbox.
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.cardTitle}>We’ll review this one</Text>
            <Text style={os.note}>
              {club.on_roster
                ? "Your SU hasn't given us a contact address for this club yet, so the Philoi team will confirm it by hand."
                : "It isn't in the SU directory yet, so the Philoi team will confirm it by hand. That's usual for new clubs."}
            </Text>
          </>
        )}
      </View>
      {/* 🔌 S2 prompt 02 replaces this CTA with "Send confirmation" (club_verify_tokens + edge function). */}
      <ClubCta label="Continue" onPress={onNext} style={styles.cta} />
    </View>
  );
}

// ─────────────────────────── 8 · pending → dashboard ───────────────────────────

function DoneStep({ club, onOpen }: { club: MyClub; onOpen: () => void }) {
  return (
    <View style={styles.done}>
      <ClubLogo name={club.name} uri={club.logo_url} size={88} />
      <Text style={styles.doneTitle}>{club.name}</Text>
      <ClubStatusChip status={club.status} />
      <Text style={[os.note, styles.doneBody]}>
        You’re in club mode. Start drafting events now. They go out to campus once the club is confirmed.
      </Text>
      <ClubCta label="Open your dashboard" onPress={onOpen} style={styles.cta} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 6 },
  backBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  count: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: V2.dim, minWidth: 28, textAlign: 'right' },
  scroll: { paddingHorizontal: 20, paddingBottom: 40 },
  block: { marginTop: 14 },
  list: { gap: 8, marginTop: 10, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowTitle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink },
  pressed: { opacity: 0.8 },
  dim: { opacity: 0.5 },
  empty: { textAlign: 'center', marginTop: 12 },
  cardTitle: { fontFamily: Fonts.bodyBold, fontSize: 15, color: V2.ink, marginBottom: 6 },
  cardCta: { marginTop: 14 },
  smallBtn: { backgroundColor: CLUB.accent, borderRadius: 12, paddingHorizontal: 14, height: 38, alignItems: 'center', justifyContent: 'center' },
  smallBtnText: { fontFamily: Fonts.black, fontSize: 13, color: CLUB.onAccent },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 14 },
  logoBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: CLUB.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: V2.bg,
  },
  hint: { marginTop: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catChip: { borderRadius: 999, borderWidth: 1, borderColor: V2.line, paddingHorizontal: 12, paddingVertical: 7 },
  catChipOn: { backgroundColor: CLUB.soft, borderColor: CLUB.accent },
  catText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.dim },
  catTextOn: { color: CLUB.accent },
  linkRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  linkLabel: { width: 118 },
  inviteRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  sentRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  label: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, marginBottom: 8 },
  email: { flex: 1, fontFamily: Fonts.bodyBold, fontSize: 16, color: V2.ink },
  cta: { marginTop: 22 },
  done: { alignItems: 'center', gap: 10, paddingTop: 48 },
  doneTitle: { fontFamily: Fonts.black, fontSize: 26, color: V2.ink, textAlign: 'center', marginTop: 6 },
  doneBody: { textAlign: 'center', fontSize: 13.5, lineHeight: 19, marginTop: 4, paddingHorizontal: 10 },
});
