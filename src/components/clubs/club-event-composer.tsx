import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { onboardingStyles as os, SectionLabel, StepHeading, V2Field } from '@/components/identity-v2/onboarding-kit';
import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { PlacePicker } from '@/components/v2/composer-blocks';
import { Fonts } from '@/constants/theme';
import { fetchClubAudienceEstimate, upsertClubEvent } from '@/lib/api/club-event-admin';
import type { MyClub } from '@/lib/api/clubs';
import { FACULTIES, type FacultyKey } from '@/lib/api/places-faculty';
import { fetchPlaceLiveCounts, type LivePlace } from '@/lib/api/presence';
import { getErrorMessage } from '@/lib/errors';

import { CLUB, ClubCta } from './club-kit';

// THE CLUB EVENT COMPOSER (CORE-1 §C mock 14, over 0318's club_event_upsert). Minimal on purpose, like
// 0318: title, when, where (a campus spot OR free text), a blurb, and WHO SHOULD SEE THIS — faculty
// chips, multi-select, "Everyone" clears the others — with a rounded audience estimate
// (club_audience_estimate: nearest 50, nothing below 20). Faculty level only: there is no program
// option, no segment, no export. Covers, CTA links and editing are S2's to add on the same table.

const TITLE_MAX = 90;
const BLURB_MAX = 600;
const LOCATION_MAX = 120;
const DAYS = 14;
/** 7:00 → 23:30 in half hours. */
const TIMES = Array.from({ length: 34 }, (_, i) => 7 * 60 + i * 30);
const LENGTHS: { mins: number | null; label: string }[] = [
  { mins: 60, label: '1 hr' },
  { mins: 90, label: '1.5 hr' },
  { mins: 120, label: '2 hr' },
  { mins: 180, label: '3 hr' },
  { mins: null, label: 'No end' },
];

function dayLabel(offset: number, d: Date): string {
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function timeLabel(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export function ClubEventComposer({ club }: { club: MyClub }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [blurb, setBlurb] = useState('');
  const [dayOffset, setDayOffset] = useState(0);
  const [startMins, setStartMins] = useState<number | null>(null);
  const [lengthMins, setLengthMins] = useState<number | null>(120);
  const [places, setPlaces] = useState<LivePlace[] | null>(null);
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [locationText, setLocationText] = useState('');
  const [faculties, setFaculties] = useState<FacultyKey[]>([]);
  const [estimate, setEstimate] = useState<{ key: string; n: number | null } | null>(null);
  const [saving, setSaving] = useState(false);

  const days = useMemo(() => {
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    return Array.from({ length: DAYS }, (_, i) => {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      return d;
    });
  }, []);

  useEffect(() => {
    let live = true;
    fetchPlaceLiveCounts()
      .then((p) => live && setPlaces(p))
      .catch(() => live && setPlaces([]));
    return () => {
      live = false;
    };
  }, []);

  // The estimate follows the chips (debounced a beat so tapping through several is one read).
  const facultyKey = [...faculties].sort().join(',');
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      fetchClubAudienceEstimate(club.id, facultyKey ? (facultyKey.split(',') as FacultyKey[]) : null).then((n) => {
        if (live) setEstimate({ key: facultyKey, n });
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [club.id, facultyKey]);

  function toggleFaculty(k: FacultyKey) {
    setFaculties((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  }

  const now = new Date();
  // setHours, not ms arithmetic, so a DST change between today and the picked day can't shift it.
  const startsAt =
    startMins == null ? null : new Date(new Date(days[dayOffset]).setHours(Math.floor(startMins / 60), startMins % 60, 0, 0));
  const inPast = startsAt != null && startsAt.getTime() < now.getTime();
  const where = placeId != null || locationText.trim().length > 0;
  const ready = title.trim().length > 0 && startsAt != null && !inPast && where && !saving;

  async function post() {
    if (!ready || !startsAt) return;
    setSaving(true);
    try {
      await upsertClubEvent({
        clubId: club.id,
        title: title.trim(),
        startsAt,
        endsAt: lengthMins == null ? null : new Date(startsAt.getTime() + lengthMins * 60_000),
        blurb: blurb.trim() || null,
        placeId,
        locationText: placeId ? null : locationText.trim() || null,
        audienceFaculties: faculties.length > 0 ? faculties : null,
      });
      Alert.alert(
        'Event posted',
        club.status === 'verified'
          ? 'It’s live for the students you picked.'
          : 'Saved. It reaches campus once your club is confirmed.'
      );
      router.back();
    } catch (e) {
      Alert.alert('Couldn’t post the event', getErrorMessage(e, 'Try again in a moment.'));
    } finally {
      setSaving(false);
    }
  }

  const est = estimate && estimate.key === facultyKey ? estimate : null;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="back" size={22} color={V2.ink} />
        </Pressable>
        <Text style={styles.topTitle}>New event</Text>
        <View style={styles.topSpacer} />
      </View>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <StepHeading kicker={club.name.toUpperCase()} title="What’s happening?" />
        <V2Field value={title} onChangeText={(t) => setTitle(t.slice(0, TITLE_MAX))} placeholder="Intro to Kaggle night" maxLength={TITLE_MAX} />

        <SectionLabel>When</SectionLabel>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {days.map((d, i) => (
            <Chip key={i} label={dayLabel(i, d)} on={i === dayOffset} onPress={() => setDayOffset(i)} />
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, styles.rowGap]}>
          {TIMES.map((m) => (
            <Chip key={m} label={timeLabel(m)} on={m === startMins} onPress={() => setStartMins(m)} />
          ))}
        </ScrollView>
        <View style={[styles.wrapRow, styles.rowGap]}>
          {LENGTHS.map((l) => (
            <Chip key={l.label} label={l.label} on={l.mins === lengthMins} onPress={() => setLengthMins(l.mins)} />
          ))}
        </View>
        {inPast ? <Text style={os.error}>That time has already passed today.</Text> : null}

        <SectionLabel>Where</SectionLabel>
        <PlacePicker
          value={placeId}
          onChange={(id) => setPlaceId(id)}
          places={places ?? []}
          loading={places === null}
        />
        {placeId == null ? (
          <V2Field
            style={styles.rowGap}
            value={locationText}
            onChangeText={(t) => setLocationText(t.slice(0, LOCATION_MAX))}
            placeholder="Or type it: Bricker 201, Starbucks on King…"
            maxLength={LOCATION_MAX}
          />
        ) : null}

        <SectionLabel>Who should see this?</SectionLabel>
        <View style={styles.wrapRow}>
          <Chip label="Everyone" on={faculties.length === 0} onPress={() => setFaculties([])} />
          {FACULTIES.map((f) => (
            <Chip key={f.key} label={f.label} on={faculties.includes(f.key)} onPress={() => toggleFaculty(f.key)} />
          ))}
        </View>
        <View style={[os.card, styles.estimate]}>
          <Text style={styles.estimateLabel}>About</Text>
          <Text style={styles.estimateValue}>{est ? (est.n != null ? est.n.toLocaleString() : 'Under 20') : '…'}</Text>
          <Text style={styles.estimateLabel}>students</Text>
        </View>
        <Text style={[os.note, styles.rowGap]}>
          Philoi shows it to students in these faculties. You’ll see views, taps and “going” as rounded totals, never names
          or lists.
        </Text>

        <SectionLabel>Details</SectionLabel>
        <V2Field
          value={blurb}
          onChangeText={(t) => setBlurb(t.slice(0, BLURB_MAX))}
          placeholder="What to bring, who it’s for (optional)"
          multiline
          maxLength={BLURB_MAX}
          style={styles.blurb}
        />
      </ScrollView>
      <View style={os.footer}>
        <ClubCta label="Post event" onPress={() => void post()} disabled={!ready} loading={saving} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  topTitle: { flex: 1, textAlign: 'center', fontFamily: Fonts.black, fontSize: 17, color: V2.ink },
  topSpacer: { width: 22 },
  scroll: { paddingHorizontal: 20, paddingBottom: 40 },
  chipRow: { gap: 8, paddingRight: 8 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rowGap: { marginTop: 10 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  chipOn: { borderColor: CLUB.accent, backgroundColor: CLUB.soft },
  chipText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.dim },
  chipTextOn: { color: V2.ink },
  estimate: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 12 },
  estimateLabel: { fontFamily: Fonts.body, fontSize: 13, color: V2.dim },
  estimateValue: { fontFamily: Fonts.black, fontSize: 24, color: CLUB.accent },
  blurb: { minHeight: 96, alignItems: 'flex-start' },
});
