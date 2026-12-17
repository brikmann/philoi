import type { SupabaseClient } from '@supabase/supabase-js';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { FriendListeningBlock, LISTENING_GREEN } from '@/components/integrations/profile-integration-blocks';
import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { openDmThread, sendDm } from '@/lib/api/dm';
import { notifyFriendComing } from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import { walkEstimate } from '@/lib/campus-geo';
import { useLocationEngine } from '@/lib/location/engine';
import { startLockIn } from '@/lib/lockin-start';
import { supabase } from '@/lib/supabase';
import type { FitnessActivity, LockInCategory } from '@/types/database';

import { V2, V2_CATEGORY } from '../tokens';
import { fixtureNowPlaying, isFixtureUser } from './map-fixtures';
import { companionsLine, destination, firstName, lockinLine, type MapFriend } from './map-friends';

// THE FRIEND CARD (spec 23 §1–§2; mocks approved Dec 15). Opened from a bubble, the "Friends out now"
// strip, a place sheet, or an arrival push.
//
//   header    avatar (green ring while they live-share with you) · name · "● Live · near X" or
//             "At X · checked in 12m ago". Tap the name/avatar → profile; long-press → mute alerts.
//   activity  "Locked in · 1h 12m · KP322", else "With Sam and 2 others".
//   ping      a one-line "Ping Sam…" text box that sends a plain DM. Noah, 2026-12-16: a ping is
//             just a quick text: no "Where u at?" ask, and no canned lock-in nudge on this card
//             (the friends list keeps that one).
//   buttons   [Join] · Directions · Message
//             Join: they're locked in at a spot → start my lock-in there + tell them I'm coming.
//   walk      "About a 4 min walk · 320 m" from my own fresh fix (campus-geo.walkEstimate).
//   music     spec 24 §6b, mock C: while they play Spotify and share it, the avatar ring turns lime and
//             the "Listening now" block (profile-integration-blocks' FriendListeningBlock, the same one
//             their profile shows) sits under the header.
//
// Directions go to their LIVE point only while they share it with me; otherwise to the venue centroid.
// No rank UI here (Noah's rule): facts are streak, program, patron — all about them, none comparative.

const LIVE = '#35d07f';
const LOCKIN_CATEGORIES: readonly LockInCategory[] = ['study', 'deep_work', 'fitness'];

type Extra = { streak: number | null; patron: string | null; program: string | null };
type ActionState = 'idle' | 'busy' | 'sent' | 'error';

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 1) return 'just now';
  return m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

// patrons / programs are not in the generated Database types; read them through an untyped handle.
const db = supabase as unknown as SupabaseClient;

async function fetchExtra(f: MapFriend): Promise<Extra> {
  const [streak, patron, program] = await Promise.all([
    supabase
      .from('profiles')
      .select('current_streak')
      .eq('id', f.userId)
      .maybeSingle()
      .then((r) => (r.data?.current_streak as number | undefined) ?? null, () => null),
    f.patronKey
      ? db
          .from('patrons')
          .select('name')
          .eq('key', f.patronKey)
          .maybeSingle()
          .then((r) => (r.data?.name as string | undefined) ?? null, () => null)
      : Promise.resolve(null),
    f.programId
      ? db
          .from('programs')
          .select('name')
          .eq('id', f.programId)
          .maybeSingle()
          .then((r) => (r.data?.name as string | undefined) ?? null, () => null)
      : Promise.resolve(null),
  ]);
  return { streak, patron, program };
}

export function FriendQuickCard({
  friend,
  nearby,
  nearPlaceName,
  muted,
  listening = false,
  onToggleMute,
  onClose,
  onSelect,
}: {
  friend: MapFriend | null;
  nearby: MapFriend[];
  /** For a live friend who isn't checked in: the venue nearest their point. */
  nearPlaceName: string | null;
  muted: boolean;
  /** Playing on Spotify and sharing it with me: the lime ring. */
  listening?: boolean;
  onToggleMute: (friend: MapFriend, muted: boolean) => void;
  onClose: () => void;
  onSelect: (f: MapFriend) => void;
}) {
  const router = useRouter();
  const { profile } = useAuth();
  const engine = useLocationEngine();
  // Keyed by user id so swapping the subject (Nearby) never paints the previous person's facts or
  // button state: anything stored for another id simply reads as "not loaded yet".
  const [extraFor, setExtraFor] = useState<{ id: string; extra: Extra } | null>(null);
  const [actFor, setActFor] = useState<{ id: string; state: ActionState } | null>(null);
  const [muteAsk, setMuteAsk] = useState(false);
  const [draftFor, setDraftFor] = useState<{ id: string; text: string } | null>(null);
  const friendId = friend?.userId ?? null;

  useEffect(() => {
    if (!friend) return;
    let alive = true;
    fetchExtra(friend).then((e) => {
      if (alive) setExtraFor({ id: friend.userId, extra: e });
    });
    return () => {
      alive = false;
    };
  }, [friend]);

  const extra = extraFor && extraFor.id === friendId ? extraFor.extra : null;
  const act: ActionState = actFor && actFor.id === friendId ? actFor.state : 'idle';
  const setAct = (state: ActionState) => {
    if (friendId) setActFor({ id: friendId, state });
  };
  const draft = draftFor && draftFor.id === friendId ? draftFor.text : '';
  const setDraft = (text: string) => {
    if (friendId) setDraftFor({ id: friendId, text });
  };

  if (!friend) return null;
  const f = friend;
  const live = f.live != null;
  const tint = live ? LIVE : ((f.place && V2_CATEGORY[f.place.category as keyof typeof V2_CATEGORY]) ?? V2.legend);
  const others = nearby.filter((n) => n.userId !== f.userId);
  // Dev map fixtures (spec 24 §3a): a made-up friend. Nothing may be sent to or saved about them.
  const fixture = isFixtureUser(f.userId);

  // ── Join: only while they are locked in at a spot ──
  const lockCat = f.lockin?.category as LockInCategory | null | undefined;
  const canJoin = !!(f.lockin && f.place && lockCat && LOCKIN_CATEGORIES.includes(lockCat));

  function onJoin() {
    if (fixture) {
      setAct('error');
      return;
    }
    if (f.place && lockCat) {
      notifyFriendComing(f.userId, f.place.id).catch(() => {});
      const a = f.lockin?.activity;
      const activity: FitnessActivity | undefined = a === 'cardio' || a === 'strength' ? a : undefined;
      onClose();
      // No place: Join must not check you in where your friend is. Presence follows your GPS; the
      // "coming" notice above already tells them. Passing f.place.id moved Ava's presence to MC for
      // six minutes while her own screens said Davis Centre (spec 24, map pass).
      startLockIn(router, { category: lockCat, activity }, null);
    }
  }

  /** The quick ping: a plain DM, same thread as Message. Stays on the map; the box clears on send. */
  async function sendQuickPing() {
    const body = draft.trim();
    if (!body || act === 'busy') return;
    if (fixture) {
      setAct('error');
      return;
    }
    setAct('busy');
    try {
      const thread = await openDmThread(f.userId);
      await sendDm(thread, body);
      setDraft('');
      setAct('sent');
    } catch {
      setAct('error');
    }
  }

  const pingNote =
    act === 'sent'
      ? `Sent to ${firstName(f.name)}`
      : act === 'error'
        ? fixture
          ? 'Fixture friend: nothing sent'
          : "Couldn't send that. Try again."
        : null;

  const go = (path: '/dm/[friendId]' | '/friend-profile') => {
    if (fixture) {
      setAct('error');
      return;
    }
    onClose();
    if (path === '/dm/[friendId]') router.push({ pathname: '/dm/[friendId]', params: { friendId: f.userId } });
    else router.push({ pathname: '/friend-profile', params: { userId: f.userId } });
  };

  const sameProgram = Boolean(f.programId && profile?.program_id && f.programId === profile.program_id);
  const facts = [
    extra?.streak ? { key: 'streak', text: `${extra.streak}-day streak`, flame: true } : null,
    extra?.program ? { key: 'program', text: sameProgram ? `Same program · ${extra.program}` : extra.program, flame: false } : null,
    extra?.patron ? { key: 'patron', text: extra.patron, flame: false } : null,
  ].filter(Boolean) as { key: string; text: string; flame: boolean }[];

  const status = live
    ? `Live · ${f.place ? f.place.name : nearPlaceName ? `near ${nearPlaceName}` : 'on the move'}`
    : f.place && f.checkedInAt
      ? `At ${f.place.name} · checked in ${minutesAgo(f.checkedInAt)}`
      : '';
  const activity = f.lockin ? lockinLine(f.lockin) : companionsLine(f.companions);

  const dest = destination(f);
  const directionsLabel = dest ? `Directions to ${dest.label}` : null;
  const walk = dest && engine.precise ? walkEstimate(engine.fix, dest) : null;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      {/* The backdrop is a sibling behind the card, not its parent: wrapped in a Pressable labelled
          "Close", the whole card read as one VoiceOver element and Ping / Directions / Message were
          unreachable (spec 24, map pass). */}
      <KeyboardAvoidingView style={styles.scrim} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={styles.card}>
          <View style={styles.head}>
            <Pressable
              onPress={() => go('/friend-profile')}
              onLongPress={() => setMuteAsk(true)}
              accessibilityRole="button"
              accessibilityLabel={`${f.name}'s profile`}
              accessibilityHint="Long-press to mute arrival alerts">
              <View style={[styles.ring, { borderColor: listening ? LISTENING_GREEN : tint, shadowColor: listening ? LISTENING_GREEN : tint }]}>
                <MatchAvatar name={f.name} avatarUrl={f.avatarUrl} size={58} live={live} />
              </View>
            </Pressable>
            <View style={{ flex: 1 }}>
              <Pressable onPress={() => go('/friend-profile')} accessibilityRole="button">
                <Text style={styles.name} numberOfLines={1}>
                  {f.name}
                </Text>
                {f.handle ? <Text style={styles.handle}>@{f.handle}</Text> : null}
              </Pressable>
              {status ? (
                <View style={styles.atRow}>
                  <View style={[styles.dot, { backgroundColor: tint }]} />
                  <Text style={[styles.at, live && styles.atLive]} numberOfLines={1}>
                    {status}
                  </Text>
                </View>
              ) : null}
              {activity ? (
                <Text style={styles.activity} numberOfLines={1}>
                  {activity}
                </Text>
              ) : null}
            </View>
            {muted ? (
              <View style={styles.mutedTag} accessibilityLabel="Arrival alerts muted">
                <Icon name="bell" size={13} color={V2.dim} />
              </View>
            ) : null}
          </View>

          {/* Renders nothing unless friend_activity returned a song for them; a fixture friend plays the fixture's song. */}
          {listening ? (
            <FriendListeningBlock
              userId={f.userId}
              track={fixture ? (fixtureNowPlaying().get(f.userId) ?? null) : undefined}
              style={styles.listening}
            />
          ) : null}

          {facts.length > 0 ? (
            <View style={styles.facts}>
              {facts.map((x) => (
                <View key={x.key} style={styles.fact}>
                  {x.flame ? <Icon name="flame" size={12} color={V2.ember} /> : null}
                  <Text style={styles.factText} numberOfLines={1}>
                    {x.text}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.pingRow}>
            <TextInput
              value={draft}
              onChangeText={(t) => {
                setDraft(t);
                if (act === 'sent' || act === 'error') setAct('idle');
              }}
              placeholder={`Ping ${firstName(f.name)}…`}
              placeholderTextColor={V2.dim}
              style={styles.pingInput}
              maxLength={500}
              returnKeyType="send"
              submitBehavior="submit"
              onSubmitEditing={() => void sendQuickPing()}
              accessibilityLabel={`Quick message to ${f.name}`}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send"
              disabled={!draft.trim() || act === 'busy'}
              onPress={() => void sendQuickPing()}
              style={[styles.pingSend, !draft.trim() && styles.pingSendOff]}>
              <Icon name="send" size={16} color={V2.ctaInk} />
            </Pressable>
          </View>
          {pingNote ? <Text style={[styles.pingNote, act === 'error' && styles.pingNoteErr]}>{pingNote}</Text> : null}

          <View style={styles.actions}>
            {canJoin ? (
              <Pressable accessibilityRole="button" onPress={onJoin} style={[styles.action, styles.actionPrimary]}>
                <Icon name="bolt" size={16} color={V2.ctaInk} />
                <Text style={styles.actionPrimaryText} numberOfLines={1}>
                  Join
                </Text>
              </Pressable>
            ) : null}
            {dest && directionsLabel ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={directionsLabel}
                onPress={() => { onClose(); router.push({ pathname: '/directions', params: { userId: f.userId, name: firstName(f.name), label: dest.label, lat: String(dest.lat), lng: String(dest.lng) } }); }}
                style={styles.action}>
                <Icon name="compass" size={15} color={V2.ink} />
                <Text style={styles.actionText}>Directions</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" onPress={() => go('/dm/[friendId]')} style={styles.action}>
              <Icon name="chat" size={15} color={V2.ink} />
              <Text style={styles.actionText}>Message</Text>
            </Pressable>
          </View>

          {directionsLabel ? (
            <Text style={styles.walk} numberOfLines={2}>
              {walk ? `${walk}\n${directionsLabel}` : directionsLabel}
            </Text>
          ) : null}

          {others.length > 0 ? (
            <>
              <Text style={styles.nearbyLabel}>Nearby · {others.length}</Text>
              {others.slice(0, 6).map((n) => (
                <Pressable key={n.userId} onPress={() => onSelect(n)} style={styles.nearbyRow} accessibilityRole="button">
                  <MatchAvatar name={n.name} avatarUrl={n.avatarUrl} size={28} />
                  <Text style={styles.nearbyName} numberOfLines={1}>
                    {n.name}
                  </Text>
                  <Text style={styles.nearbyAt} numberOfLines={1}>
                    {n.live ? 'Live' : (n.place?.name ?? '')}
                  </Text>
                </Pressable>
              ))}
            </>
          ) : null}
        </View>
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={muteAsk}
        title={muted ? `Unmute ${firstName(f.name)}?` : `Mute ${firstName(f.name)}'s arrival alerts?`}
        body={
          muted
            ? `You'll hear when ${firstName(f.name)} gets to a spot again.`
            : `You won't get "${firstName(f.name)} just got to…" alerts. They aren't told, and you still see them on the map.`
        }
        confirmLabel={muted ? 'Unmute' : 'Mute'}
        destructive={false}
        onCancel={() => setMuteAsk(false)}
        onConfirm={() => {
          setMuteAsk(false);
          onToggleMute(f, !muted);
        }}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(5,3,12,0.6)', justifyContent: 'flex-end', padding: 12 },
  card: {
    backgroundColor: V2.cardSolid,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: V2.line,
    padding: 16,
    paddingBottom: 20,
  },
  head: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  ring: {
    borderWidth: 2,
    borderRadius: 34,
    padding: 2,
    shadowOpacity: 0.8,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  mutedTag: { alignSelf: 'flex-start', padding: 4, opacity: 0.8 },
  listening: { marginTop: 12 },
  name: { color: V2.ink, fontSize: 17, fontWeight: '800' },
  handle: { color: V2.dim, fontSize: 12.5, marginTop: 1 },
  atRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  at: { color: V2.ink, fontSize: 12.5, fontWeight: '700', flexShrink: 1 },
  atLive: { color: LIVE },
  activity: { color: V2.dim, fontSize: 12.5, fontWeight: '600', marginTop: 3 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  factText: { color: V2.dim, fontSize: 11.5, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  action: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  actionPrimary: { backgroundColor: V2.ember, borderColor: V2.ember },
  pingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  pingInput: {
    flex: 1,
    color: V2.ink,
    fontSize: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  pingSend: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: V2.ember,
  },
  pingSendOff: { opacity: 0.45 },
  pingNote: { color: V2.dim, fontSize: 12, fontWeight: '600', marginTop: 6 },
  pingNoteErr: { color: V2.ember },
  actionText: { color: V2.ink, fontSize: 13, fontWeight: '700' },
  actionPrimaryText: { color: V2.ctaInk, fontSize: 13, fontWeight: '800', flexShrink: 1 },
  walk: { color: V2.dim, fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 12, lineHeight: 17 },
  nearbyLabel: { color: V2.dim, fontSize: 10.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginTop: 16, marginBottom: 6 },
  nearbyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  nearbyName: { color: V2.ink, fontSize: 13, fontWeight: '600', flex: 1 },
  nearbyAt: { color: V2.dim, fontSize: 12, maxWidth: 140 },
});
