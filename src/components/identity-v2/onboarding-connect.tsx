import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { FlameLogo } from '@/components/ui/flame-logo';
import { Icon, type IconName } from '@/components/ui/icon';
import { CLUBS_ENABLED, FITNESS_SYNC_ENABLED } from '@/constants/feature-flags';
import { Fonts } from '@/constants/theme';
import { useFitnessConnection } from '@/hooks/use-fitness-connection';
import { useGoogleCalendarConnection } from '@/hooks/use-google-calendar-connection';
import { useSpotifyConnection } from '@/hooks/use-spotify-connection';
import { useStravaConnection } from '@/hooks/use-strava-connection';
import { createChallenge, findDuplicateActiveGoal } from '@/lib/api/challenges';
import { type ClubEventWithFit, eventEnd, eventPlace, fetchEventsWithFit, fitTag, formatRange } from '@/lib/api/events';
import { syncChallengeFromDevice } from '@/lib/api/fitness-challenge-sync';
import { useAuth } from '@/lib/auth/auth-context';
import { getAddJoinedEvents, setAddJoinedEvents } from '@/lib/calendar-prefs';
import { getErrorMessage } from '@/lib/errors';
import { getDeviceStepsBetween } from '@/lib/fitness-sync';
import { backfillStravaActivities, connectStrava, getStravaConnectionStatus, isStravaSupported } from '@/lib/strava';
import { supabase } from '@/lib/supabase';

import { EmberCta, GhostButton, onboardingStyles as os, StepHeading } from './onboarding-kit';
import { V2 } from './tokens';

// CORE-1 §D (mocks 19–23) — the onboarding "connect" step, replacing "Bring your stuff".
//
// One step, four faces: the list (19) → an inline success panel after each connect (20–22) →
// back to the list → "You're set" (23) on Continue. Every integration is FREE: nothing here reads
// Philoi+ and nothing may (CORE-1's one rule).
//
// Never a dead end: a connect that FAILED shows "Couldn't connect {name}. Try again or skip." with
// Retry, and Skip for now always leaves. Backing out is not a failure (audit A #5): a declined or
// dismissed Health / Calendar / Spotify sheet just returns to the list, the row still says Connect.
// Strava keeps the message, because its false can also be an exchange that didn't land.
//
// ⚠️ DROID-1 scope notes, so nobody reads more into this than is here:
//   · Calendar (22) lists this week's events that fit, from CORE-1 §A's events_fit_for_me (falls
//     back to the "no events yet" state when there are none, or the function isn't deployed). The
//     "Add events I join" switch is stored on the device (lib/calendar-prefs); the write path it
//     controls is src/lib/api/events.ts → event-calendar.
//   · Health (21) reads today's steps and the 7-day average only. Philoi doesn't read workouts from
//     Health Connect / Apple Health yet, so the mock's "N workouts this week" line is left out
//     rather than shown as a made-up 0.

const STRAVA_CONNECT_BUTTON = require('../../../assets/strava/connect-button/btn_strava_connect_with_orange_x2.png');
// The WHITE variant: Strava's guidelines pair it with dark backgrounds. The orange lockup's grey
// "POWERED BY" was illegible on these near-black screens (device audit D).
const STRAVA_POWERED_BY = require('../../../assets/strava/powered-by/api_logo_pwrdBy_strava_horiz_white.png');

type Key = 'calendar' | 'strava' | 'health' | 'spotify';
type Phase = { kind: 'list' } | { kind: 'success'; key: Key } | { kind: 'failed'; key: Key; detail: string | null } | { kind: 'set' };

const HEALTH_NAME = Platform.OS === 'ios' ? 'Apple Health' : 'Health Connect';
// Club events only exist with clubs on (CLUBS_ENABLED). With them off the calendar is the coach's
// view of your week, so its copy says that instead of promising events that never come.
const CALENDAR_BLURB = CLUBS_ENABLED
  ? 'See which club events fit your week, and add the ones you join'
  : 'Your coach plans around your classes and deadlines';
const NAME: Record<Key, string> = { calendar: 'Google Calendar', strava: 'Strava', health: HEALTH_NAME, spotify: 'Spotify' };

export function ConnectStep({ onNext }: { onNext: () => void }) {
  const strava = useStravaConnection();
  const fitness = useFitnessConnection();
  const calendar = useGoogleCalendarConnection();
  const spotify = useSpotifyConnection();
  const [phase, setPhase] = useState<Phase>({ kind: 'list' });
  const [busy, setBusy] = useState<Key | null>(null);
  // Strava's hook only learns of a connect made through it; this step runs its own sequence (so the
  // backfill can be awaited before the success panel reads it), so remember the result here.
  const [stravaLinked, setStravaLinked] = useState(false);
  const [stepGoal, setStepGoal] = useState<number | null>(null);

  const healthSupported = FITNESS_SYNC_ENABLED && (Platform.OS === 'ios' || Platform.OS === 'android');
  const connected: Record<Key, boolean> = {
    calendar: calendar.connected,
    strava: strava.connected || stravaLinked,
    health: fitness.connected,
    spotify: spotify.connected,
  };

  async function connect(key: Key) {
    setBusy(key);
    try {
      let ok = false;
      if (key === 'strava') {
        await connectStrava();
        // connectStrava's own return isn't trustworthy on Android (app/strava-auth.tsx finishes the
        // exchange) — ask the server, as useStravaConnection does.
        ok = (await getStravaConnectionStatus()).connected;
        if (ok) {
          setStravaLinked(true);
          await backfillStravaActivities();
        }
      } else if (key === 'health') {
        ok = await fitness.connect();
      } else if (key === 'calendar') {
        ok = await calendar.connect();
      } else {
        ok = await spotify.connect();
      }
      if (!ok) setPhase(key === 'strava' ? { kind: 'failed', key, detail: null } : { kind: 'list' });
      else setPhase(key === 'spotify' ? { kind: 'list' } : { kind: 'success', key });
    } catch (e) {
      setPhase({ kind: 'failed', key, detail: getErrorMessage(e, '') || null });
    } finally {
      setBusy(null);
    }
  }

  if (phase.kind === 'success') {
    const back = () => setPhase({ kind: 'list' });
    if (phase.key === 'strava') return <StravaConnected onNext={back} />;
    if (phase.key === 'health') return <HealthConnected onNext={back} onGoal={setStepGoal} />;
    return <CalendarConnected onNext={back} />;
  }

  if (phase.kind === 'set') {
    return <YoureSet connected={connected} stepGoal={stepGoal} showCalendar={calendar.supported} showSpotify={spotify.supported} onNext={onNext} />;
  }

  const row = (key: Key, icon: IconName, tint: string, blurb: string, unavailable = false) => (
    <ConnectRow
      key={key}
      icon={icon}
      tint={tint}
      name={NAME[key]}
      blurb={blurb}
      state={unavailable ? 'unavailable' : busy === key ? 'busy' : connected[key] ? 'connected' : 'idle'}
      strava={key === 'strava'}
      disabled={busy !== null}
      onConnect={() => void connect(key)}
    />
  );

  return (
    <>
      <StepHeading kicker="BRING YOUR STUFF" title="Connect what you already use" sub="All free. Skip any of them; you can connect later in Settings." />
      <View style={styles.list}>
        {calendar.supported ? row('calendar', 'calendar', '#4f9bff', CALENDAR_BLURB) : null}
        {row('strava', 'run', '#fc4c02', 'Runs and rides become lock-ins automatically', !isStravaSupported())}
        {row('health', 'heart', '#ff5fa2', 'Steps and workouts count toward your goals', !healthSupported)}
        {/* Only in builds that carry SPOTIFY_CLIENT_ID (src/lib/spotify.ts) — never production. */}
        {spotify.supported ? row('spotify', 'music', '#1db954', 'A listening-now chip and your lock-in anthem') : null}
      </View>

      {phase.kind === 'failed' ? (
        <View style={[os.card, styles.failed]} accessibilityLiveRegion="polite">
          <Text style={styles.failedText}>Couldn&apos;t connect {NAME[phase.key]}. Try again or skip.</Text>
          {phase.detail ? <Text style={styles.failedDetail}>{phase.detail}</Text> : null}
          <Pressable
            onPress={() => void connect(phase.key)}
            disabled={busy !== null}
            accessibilityRole="button"
            accessibilityLabel={`Retry ${NAME[phase.key]}`}
            style={styles.retry}>
            <Icon name="refresh" size={13} color={V2.ink} />
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        </View>
      ) : null}

      <EmberCta label="Continue" onPress={() => setPhase({ kind: 'set' })} disabled={busy !== null} style={styles.cta} />
      <GhostButton label="Skip for now" onPress={onNext} disabled={busy !== null} />
    </>
  );
}

// ───────────────────────────────────────── 19 · a row ─────────────────────────────────────────

function ConnectRow({
  icon,
  tint,
  name,
  blurb,
  state,
  strava,
  disabled,
  onConnect,
}: {
  icon: IconName;
  tint: string;
  name: string;
  blurb: string;
  state: 'connected' | 'idle' | 'busy' | 'unavailable';
  strava: boolean;
  disabled: boolean;
  onConnect: () => void;
}) {
  const idle = state === 'idle';
  return (
    <View style={[os.card, styles.row]}>
      <View style={styles.rowTop}>
        <View style={[styles.rowIcon, { backgroundColor: `${tint}22`, borderColor: `${tint}66` }]}>
          <Icon name={icon} size={18} color={tint} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.rowName}>{name}</Text>
          <Text style={styles.rowBlurb}>{blurb}</Text>
        </View>
        {state === 'busy' ? <ActivityIndicator color={V2.ember} /> : null}
        {state === 'connected' ? (
          <View style={[styles.pill, styles.pillOn]}>
            <Icon name="check" size={12} color={V2.onEmber} />
            <Text style={[styles.pillText, styles.pillTextOn]}>Connected</Text>
          </View>
        ) : null}
        {state === 'unavailable' ? (
          <View style={[styles.pill, styles.pillOff]}>
            <Text style={[styles.pillText, styles.pillTextOff]}>Unavailable</Text>
          </View>
        ) : null}
        {idle && !strava ? (
          <Pressable onPress={onConnect} disabled={disabled} accessibilityRole="button" accessibilityLabel={`Connect ${name}`} style={styles.pill}>
            <Text style={styles.pillText}>Connect</Text>
          </Pressable>
        ) : null}
      </View>
      {/* Strava's brand guidelines: the official "Connect with Strava" button, unaltered. */}
      {idle && strava ? (
        <Pressable onPress={onConnect} disabled={disabled} accessibilityRole="button" accessibilityLabel="Connect with Strava" style={styles.stravaBtnWrap}>
          <Image source={STRAVA_CONNECT_BUTTON} style={styles.stravaBtn} resizeMode="contain" />
        </Pressable>
      ) : null}
    </View>
  );
}

// ────────────────────────────────────── 20 · Strava connected ─────────────────────────────────────

type StravaRow = { id: string; goal_detail: string | null; created_at: string; duration_seconds: number | null; distance_m: number | null };

function StravaConnected({ onNext }: { onNext: () => void }) {
  const { session } = useAuth();
  const [rows, setRows] = useState<StravaRow[] | null>(null);

  useEffect(() => {
    if (!session) return;
    let live = true;
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    supabase
      .from('check_ins')
      .select('id, goal_detail, created_at, duration_seconds, distance_m')
      .eq('user_id', session.user.id)
      .eq('source', 'strava')
      .is('removed_at', null)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(5)
      .then(({ data }) => {
        if (live) setRows((data as StravaRow[] | null) ?? []);
      });
    return () => {
      live = false;
    };
  }, [session]);

  return (
    <>
      <StepHeading kicker="STRAVA CONNECTED" title="Your runs are lock-ins now" />
      {rows === null ? (
        <ActivityIndicator color={V2.ember} style={styles.loader} />
      ) : rows.length === 0 ? (
        <View style={[os.card, styles.panel]}>
          <Text style={styles.panelText}>Your next run or ride will show up here.</Text>
        </View>
      ) : (
        <>
          <Text style={styles.label}>Brought in from your last 7 days</Text>
          <View style={styles.list}>
            {rows.map((r) => (
              <View key={r.id} style={[os.card, styles.actRow]}>
                <Icon name="run" size={16} color="#fc4c02" />
                <View style={styles.flex}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {[r.goal_detail || 'Activity', r.distance_m ? `${(r.distance_m / 1000).toFixed(1)} km` : null].filter(Boolean).join(' · ')}
                  </Text>
                  <Text style={styles.rowBlurb}>
                    {[whenLabel(r.created_at), r.duration_seconds ? `${Math.round(r.duration_seconds / 60)} min` : null].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Text style={styles.tag}>Lock-in</Text>
              </View>
            ))}
          </View>
        </>
      )}
      <View style={[os.card, styles.note]}>
        <Icon name="lock" size={15} color={V2.legend} />
        <View style={styles.flex}>
          <Text style={styles.rowName}>Only you see your Strava details.</Text>
          <Text style={styles.rowBlurb}>Friends see that you locked in, not the run.</Text>
        </View>
      </View>
      <View style={[os.card, styles.note]}>
        <Icon name="refresh" size={15} color={V2.dim} />
        <Text style={[styles.rowBlurb, styles.flex]}>New activities show up on their own, usually within a minute of saving them in Strava.</Text>
      </View>
      <Image source={STRAVA_POWERED_BY} style={styles.poweredBy} resizeMode="contain" accessibilityLabel="Powered by Strava" />
      <EmberCta label="Next" onPress={onNext} style={styles.cta} />
    </>
  );
}

function whenLabel(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString(undefined, { weekday: 'short' });
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${day} ${time}`;
}

// ────────────────────────────────────── 21 · Health connected ─────────────────────────────────────

function HealthConnected({ onNext, onGoal }: { onNext: () => void; onGoal: (target: number) => void }) {
  const { session } = useAuth();
  const [today, setToday] = useState<number | null>(null);
  const [suggested, setSuggested] = useState<number>(8000);
  const [hasHistory, setHasHistory] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const weekAgo = new Date(midnight.getTime() - 7 * 86_400_000);
    Promise.allSettled([getDeviceStepsBetween(midnight, new Date()), getDeviceStepsBetween(weekAgo, midnight)]).then(([t, w]) => {
      if (!live) return;
      setToday(t.status === 'fulfilled' ? t.value : 0);
      const avg = w.status === 'fulfilled' ? w.value / 7 : 0;
      if (avg >= 500) {
        // The student's own last-7-day average, to the nearest 1,000 (CORE-1 §D.15).
        setSuggested(Math.max(1000, Math.round(avg / 1000) * 1000));
        setHasHistory(true);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  async function pick(target: number) {
    if (!session) return;
    setSaving(target);
    setError(null);
    try {
      // One daily steps goal at a time (0148's trigger enforces it anyway); an existing one counts.
      const existing = await findDuplicateActiveGoal({ userId: session.user.id, type: 'steps', period: 'day', label: null });
      if (!existing) {
        const created = await createChallenge({ userId: session.user.id, type: 'steps', label: null, target, unit: 'steps', period: 'day', autoTrack: true });
        // Start at today's true count, as every other create path does (0199).
        syncChallengeFromDevice(created).catch(() => {});
      }
      onGoal(existing?.target ?? target);
      onNext();
    } catch (e) {
      setError(getErrorMessage(e, 'Could not set that goal. You can add one later.'));
    } finally {
      setSaving(null);
    }
  }

  const bigger = suggested + 2000;
  return (
    <>
      <StepHeading kicker={`${HEALTH_NAME.toUpperCase()} ON`} title="Your steps count now" />
      <View style={[os.card, styles.panel]}>
        <Text style={styles.label}>Today so far</Text>
        {today === null ? <ActivityIndicator color={V2.ember} /> : <Text style={styles.big}>{today.toLocaleString()}</Text>}
        <Text style={styles.rowBlurb}>steps</Text>
      </View>
      <Text style={[styles.rowName, styles.goalAsk]}>Want a goal?</Text>
      <Text style={styles.rowBlurb}>
        {hasHistory ? `Your last week averaged about ${suggested.toLocaleString()} a day.` : 'Pick a daily target. You can change it anytime.'}
      </Text>
      <View style={styles.chips}>
        {[suggested, bigger].map((n) => (
          <Pressable key={n} onPress={() => void pick(n)} disabled={saving !== null} accessibilityRole="button" style={[styles.chip, n === suggested && styles.chipOn]}>
            {saving === n ? (
              <ActivityIndicator color={n === suggested ? V2.onEmber : V2.ink} size="small" />
            ) : (
              <Text style={[styles.chipText, n === suggested && styles.chipTextOn]}>{n.toLocaleString()} a day</Text>
            )}
          </Pressable>
        ))}
        <Pressable onPress={onNext} disabled={saving !== null} accessibilityRole="button" style={styles.chip}>
          <Text style={styles.chipText}>Not now</Text>
        </Pressable>
      </View>
      {error ? <Text style={os.error}>{error}</Text> : null}
      <Text style={[os.note, styles.readOnly]}>
        Philoi only reads steps, distance, active calories and workouts. It never writes to {HEALTH_NAME}.
      </Text>
    </>
  );
}

// ───────────────────────────────────── 22 · Calendar connected ────────────────────────────────────

function CalendarConnected({ onNext }: { onNext: () => void }) {
  if (!CLUBS_ENABLED) return <CalendarConnectedNoClubs onNext={onNext} />;
  return <CalendarConnectedEvents onNext={onNext} />;
}

/** Clubs off: no events to fit or join, so the panel says what the calendar does do. */
function CalendarConnectedNoClubs({ onNext }: { onNext: () => void }) {
  return (
    <>
      <StepHeading kicker="CALENDAR CONNECTED" title="Your coach can see your week" />
      <View style={[os.card, styles.panel]}>
        <Icon name="calendar" size={18} color="#4f9bff" />
        <Text style={styles.panelText}>Your coach plans around your classes and deadlines. Only you see your calendar.</Text>
      </View>
      <EmberCta label="Next" onPress={onNext} style={styles.cta} />
    </>
  );
}

function CalendarConnectedEvents({ onNext }: { onNext: () => void }) {
  const [addJoined, setAddJoined] = useState(true);
  // null = loading. This week's events that fit (fits or tight) from events_fit_for_me (CORE-1 §A.1).
  const [fitting, setFitting] = useState<ClubEventWithFit[] | null>(null);
  useEffect(() => {
    let live = true;
    getAddJoinedEvents().then((v) => {
      if (live) setAddJoined(v);
    });
    fetchEventsWithFit({ includeFit: true })
      .then((r) => {
        if (live) setFitting(r.events.filter((e) => e.fit && e.fit.fit !== 'clash').slice(0, 5));
      })
      .catch(() => {
        if (live) setFitting([]);
      });
    return () => {
      live = false;
    };
  }, []);
  const toggle = (v: boolean) => {
    setAddJoined(v);
    void setAddJoinedEvents(v);
  };
  return (
    <>
      <StepHeading
        kicker="CALENDAR CONNECTED"
        title={
          fitting && fitting.length > 0
            ? `${fitting.length} club event${fitting.length === 1 ? '' : 's'} fit${fitting.length === 1 ? 's' : ''} your week`
            : 'Events that fit your week'
        }
      />
      {fitting === null ? (
        <ActivityIndicator color={V2.ember} style={styles.loader} />
      ) : fitting.length === 0 ? (
        <View style={[os.card, styles.panel]}>
          <Icon name="calendar" size={18} color="#4f9bff" />
          <Text style={styles.panelText}>We&apos;ll show you what fits as clubs post events.</Text>
        </View>
      ) : (
        <View style={styles.list}>
          {fitting.map((e) => {
            const start = new Date(e.starts_at);
            const place = eventPlace(e);
            return (
              <View key={e.id} style={os.card}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {e.title}
                </Text>
                <Text style={styles.rowBlurb} numberOfLines={1}>
                  {e.club_name} · {start.toLocaleDateString(undefined, { weekday: 'short' })} {formatRange(start, e.ends_at ? eventEnd(e) : null)}
                </Text>
                {place ? (
                  <Text style={styles.rowBlurb} numberOfLines={1}>
                    {place}
                  </Text>
                ) : null}
                {e.fit ? <Text style={[styles.fitTag, { color: e.fit.fit === 'fits' ? '#5ee0a0' : V2.gold }]}>{fitTag(e.fit)}</Text> : null}
              </View>
            );
          })}
        </View>
      )}
      <View style={[os.card, styles.switchRow]}>
        <View style={styles.flex}>
          <Text style={styles.rowName}>Add events I join to my calendar</Text>
          <Text style={styles.rowBlurb}>Into a separate &quot;Philoi&quot; calendar. Never touches your others.</Text>
        </View>
        <Switch
          value={addJoined}
          onValueChange={toggle}
          trackColor={{ false: V2.line, true: V2.ember }}
          thumbColor={V2.ink}
          accessibilityLabel="Add events I join to my calendar"
        />
      </View>
      <EmberCta label="Next" onPress={onNext} style={styles.cta} />
    </>
  );
}

// ──────────────────────────────────────── 23 · You're set ────────────────────────────────────────

function YoureSet({
  connected,
  stepGoal,
  showCalendar,
  showSpotify,
  onNext,
}: {
  connected: Record<Key, boolean>;
  stepGoal: number | null;
  showCalendar: boolean;
  showSpotify: boolean;
  onNext: () => void;
}) {
  const { profile } = useAuth();
  const first = profile?.display_name?.trim().split(/\s+/)[0];
  // Mock 23: one plain-words line per integration, ticked when it's on. An unticked row keeps its
  // plain-words title and says where to turn it on. No cards, and no product-name rows.
  const lines: { key: Key; title: string; sub: string; off: string; show: boolean }[] = [
    { key: 'strava', title: 'Runs become lock-ins', sub: 'From Strava · only you see the details', off: 'Connect Strava in Settings', show: true },
    {
      key: 'health',
      title: stepGoal ? 'Steps count toward your goal' : 'Steps count toward your goals',
      sub: stepGoal ? `${stepGoal.toLocaleString()} a day · from ${HEALTH_NAME}` : `From ${HEALTH_NAME}`,
      off: `Connect ${HEALTH_NAME} in Settings`,
      show: true,
    },
    {
      key: 'calendar',
      title: CLUBS_ENABLED ? 'Events that fit, one tap to join' : 'Your coach plans around your week',
      sub: 'From Google Calendar',
      off: 'Connect Google Calendar in Settings',
      show: showCalendar,
    },
    {
      key: 'spotify',
      title: 'Your lock-in anthem',
      sub: 'From Spotify',
      off: 'You can add your anthem as a link on your profile',
      show: showSpotify,
    },
  ];
  const shown = lines.filter((l) => l.show);
  const anyOn = shown.some((l) => connected[l.key]);
  return (
    <>
      <View style={styles.setHead}>
        <FlameLogo size={44} />
        <Text style={styles.setTitle}>{first ? `You're set, ${first}` : "You're set"}</Text>
        <Text style={styles.setSub}>
          {anyOn ? "Here's what happens on its own now." : 'Connect any of these later in Settings and they run on their own.'}
        </Text>
      </View>
      <View style={styles.setList}>
        {shown.map((l) => {
          const on = connected[l.key];
          return (
            <View key={l.key} style={styles.setRow}>
              <View style={[styles.tick, on && styles.tickOn]}>{on ? <Icon name="check" size={12} color={V2.onEmber} /> : null}</View>
              <View style={styles.flex}>
                <Text style={[styles.rowName, !on && styles.rowNameOff]}>{l.title}</Text>
                <Text style={styles.rowBlurb}>{on ? l.sub : anyOn ? `Not connected · ${l.off.charAt(0).toLowerCase()}${l.off.slice(1)}` : l.off}</Text>
              </View>
            </View>
          );
        })}
      </View>
      <EmberCta label="Continue" onPress={onNext} style={styles.cta} />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  cta: { marginTop: 20 },
  loader: { marginTop: 24 },
  list: { marginTop: 14, gap: 10 },
  row: { gap: 10 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowIcon: { width: 40, height: 40, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  rowName: { fontFamily: Fonts.bodyBold, fontSize: 14.5, color: V2.ink },
  rowBlurb: { fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 15.5, color: V2.dim, marginTop: 2 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: V2.ember },
  pillOn: { backgroundColor: V2.ember2, borderColor: V2.ember2 },
  pillOff: { borderColor: V2.line },
  pillText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: V2.ink },
  pillTextOn: { color: V2.onEmber },
  pillTextOff: { color: V2.faint },
  stravaBtnWrap: { alignSelf: 'flex-start', marginLeft: 52 },
  // The x2 asset is 386×96; shown at its 1x size.
  stravaBtn: { width: 193, height: 48 },
  failed: { marginTop: 12, gap: 6, alignItems: 'center' },
  failedText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ink, textAlign: 'center' },
  failedDetail: { fontFamily: Fonts.body, fontSize: 11.5, color: V2.dim, textAlign: 'center' },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: V2.line },
  retryText: { fontFamily: Fonts.bodyBold, fontSize: 12, color: V2.ink },
  label: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, marginTop: 14, textTransform: 'uppercase' },
  panel: { marginTop: 14, alignItems: 'center', gap: 6, paddingVertical: 18 },
  panelText: { fontFamily: Fonts.body, fontSize: 13, color: V2.dim, textAlign: 'center' },
  actRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  setRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11 },
  rowNameOff: { color: V2.dim },
  setHead: { alignItems: 'center', marginTop: 28, gap: 8 },
  setTitle: { fontFamily: Fonts.black, fontSize: 26, color: V2.ink, textAlign: 'center', marginTop: 6 },
  setSub: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 19, color: V2.dim, textAlign: 'center' },
  setList: { marginTop: 24, gap: 16, paddingHorizontal: 4 },
  tag: { fontFamily: Fonts.bodyBold, fontSize: 11, color: V2.ember2 },
  fitTag: { fontFamily: Fonts.bodySemiBold, fontSize: 12, marginTop: 6 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 10 },
  poweredBy: { width: 130, height: 16, alignSelf: 'center', marginTop: 16 },
  big: { fontFamily: Fonts.black, fontSize: 40, color: V2.ink },
  goalAsk: { marginTop: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { minWidth: 72, alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card },
  chipOn: { backgroundColor: V2.ember2, borderColor: V2.ember2 },
  chipText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ink },
  chipTextOn: { color: V2.onEmber },
  readOnly: { marginTop: 18 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  tick: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: V2.faint, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: V2.ember, borderColor: V2.ember },
});
