import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ForestAvatar, ForestSheet, SheetRow } from '@/components/forests/forest-bits';
import { LIVE_GREEN, LiveDot, roomLiveText } from '@/components/forests/kinds';
import { LockinGoalPicker } from '@/components/lockin-goal-picker';
import { roomGradient } from '@/components/rooms/room-art';
import { RoomMembers } from '@/components/rooms/room-members';
import { Icon } from '@/components/ui/icon';
import { LinearGradient } from '@/components/ui/linear-gradient';
import { UiGlyph } from '@/components/ui/ui-glyph';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';
import { useGatedInterval } from '@/hooks/use-motion-active';
import { fetchActiveCircleLockIns } from '@/lib/api/lock-ins';
import { fetchRoomLive, type RoomEarlier, type RoomLockedIn } from '@/lib/api/live26';
import {
  fetchRoomGate,
  fetchRoomMessages,
  joinRoom,
  joinRoomMessage,
  roomTimeAgo,
  RoomsNotLiveError,
  type RoomGate,
  type RoomMessage,
} from '@/lib/api/rooms';
import { useActiveSession } from '@/lib/active-session-context';
import { useAuth } from '@/lib/auth/auth-context';
import { getErrorMessage } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import { formatDurationClock, formatSessionDuration } from '@/lib/format';

// A ROOM (spec 27 §1 — this replaces 26 §D). A Room answers WHERE / WHEN: it only matters while people
// are in it. So this is a LIVE screen, not a mini-circle:
//
//   · Header        the room, its spot and its course chip, and its live state: "● 9 locked in" or
//                   "Quiet: last session 2h ago". NEVER a member count (a Room is who's here, not who
//                   joined once).
//   · Locked in now an avatar grid, each with that person's elapsed timer, ticking.
//   · Lock in here  the big button. It starts an ordinary lock-in tagged to this room: the same goal
//                   picker every campfire uses (LockinGoalPicker with the room locked in), which pushes
//                   /lock-in/session with circleId = this room, so start_lock_in_session stamps
//                   lock_in_sessions.circle_id. A Room IS a `groups` row (0297), and the server only
//                   accepts a circle you're in, so a non-member joins first (open rooms in one tap).
//   · Session chat  the last few lines of # general, and a way into the full room chat.
//   · Earlier today sessions here that already ended.
//
// NO POSTS FEED and NO POST BUTTON. Sessions end up on people's Logs; posting happens from a session's
// done screen through the composer (lane = room, spec 26 §E).
//
// Data: get_room_live (0348) for the grid and Earlier today. On a server without it, the grid falls
// back to the room's active lock_in_sessions, which RLS shows to members only; Earlier today stays
// empty and says so quietly. Nothing is ever invented to fill the grid.
//
// A non-member of a code room never sees this screen: it bounces to the gate. On a server without
// 0297 it falls back to the legacy campfire screen.

const LIVE_POLL_MS = 20_000;
const CHAT_PREVIEW = 3;

type Live = { lockedIn: RoomLockedIn[]; earlier: RoomEarlier[]; placeLabel: string | null; full: boolean };

async function loadLive(roomId: string, isMember: boolean): Promise<Live> {
  const live = await fetchRoomLive(roomId).catch(() => null);
  if (live?.room) {
    return { lockedIn: live.locked_in, earlier: live.earlier_today, placeLabel: live.room.place_label, full: true };
  }
  // 0348 isn't on this server: the room's own active sessions (members can read them under RLS).
  if (!isMember) return { lockedIn: [], earlier: [], placeLabel: null, full: false };
  // Same rules as get_room_live: no paused sessions, nobody who has hidden their live status.
  const active = (await fetchActiveCircleLockIns(roomId).catch(() => [])).filter((r) => !r.session.paused);
  let hidden = new Set<string>();
  if (active.length > 0) {
    const { data } = await supabase
      .from('profiles')
      .select('id, show_live_status')
      .in(
        'id',
        active.map((r) => r.session.user_id),
      );
    hidden = new Set(((data ?? []) as { id: string; show_live_status: boolean | null }[]).filter((p) => p.show_live_status === false).map((p) => p.id));
  }
  const rows = active.filter((r) => !hidden.has(r.session.user_id));
  return {
    lockedIn: rows.map((r) => ({
      user_id: r.session.user_id,
      display_name: r.display_name,
      avatar: r.avatar_url,
      started_at: r.session.started_at,
    })),
    earlier: [],
    placeLabel: null,
    full: false,
  };
}

export default function RoomLiveScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const me = session?.user.id ?? null;
  const { session: activeSession } = useActiveSession();
  const [gate, setGate] = useState<RoomGate | null | undefined>(undefined);
  const [live, setLive] = useState<Live | null>(null);
  const [chat, setChat] = useState<RoomMessage[] | null>(null);
  const [joining, setJoining] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const runId = useRef(0);

  const refreshLive = useCallback(
    async (g: RoomGate) => {
      const run = runId.current;
      const [l, msgs] = await Promise.all([
        loadLive(g.room.id, g.is_member),
        g.is_member ? fetchRoomMessages(g.room.id, 'general', CHAT_PREVIEW).catch(() => null) : Promise.resolve(null),
      ]);
      if (run !== runId.current) return;
      setLive(l);
      setChat(msgs);
    },
    [],
  );

  const load = useCallback(async () => {
    if (!id) return;
    const run = (runId.current += 1);
    try {
      setError(null);
      const g = await fetchRoomGate(id);
      if (run !== runId.current) return;
      if (g && !g.is_member && g.room.join_policy === 'code') {
        router.replace({ pathname: '/room/[id]/code', params: { id } });
        return;
      }
      setGate(g);
      if (g) await refreshLive(g);
    } catch (e) {
      if (e instanceof RoomsNotLiveError) {
        router.replace({ pathname: '/group/[groupId]', params: { groupId: id } });
        return;
      }
      if (run !== runId.current) return;
      setError(getErrorMessage(e, 'Could not open this room.'));
      setGate((prev) => prev ?? null);
    }
  }, [id, router, refreshLive]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Paused off-screen and in the background (useGatedInterval): live state for a screen you're looking at.
  useGatedInterval(
    () => {
      if (gate) void refreshLive(gate);
    },
    LIVE_POLL_MS,
    Boolean(gate),
  );
  const ticking = (live?.lockedIn.length ?? 0) > 0;
  useGatedInterval(() => setNow(Date.now()), 1000, ticking);

  const joinThen = async (after: () => void) => {
    if (!gate) return;
    setJoining(true);
    try {
      const res = await joinRoom(gate.room.id);
      if (res.status === 'needs_code') {
        router.replace({ pathname: '/room/[id]/code', params: { id: gate.room.id } });
      } else if (res.status === 'joined' || res.status === 'already_member') {
        await load();
        after();
      } else {
        const msg = joinRoomMessage(res);
        if (msg) Alert.alert(gate.room.name, msg);
        void load();
      }
    } catch (e) {
      Alert.alert(gate.room.name, getErrorMessage(e, 'Could not join.'));
    } finally {
      setJoining(false);
    }
  };

  if (gate === undefined) {
    return (
      <SafeAreaView style={styles.safe}>
        <ActivityIndicator color={Colors.navEmber} style={{ marginTop: Spacing.six }} />
      </SafeAreaView>
    );
  }
  if (gate === null) {
    return (
      <SafeAreaView style={styles.safe}>
        <Chrome label="Back" onPress={() => router.back()}>
          <UiGlyph name="back" size={18} color={Colors.ink} />
        </Chrome>
        <Text style={styles.missing}>{error ?? "This room doesn't exist, or it's invite-only."}</Text>
      </SafeAreaView>
    );
  }

  const r = gate.room;
  // A private room you're not in (get_room_live answers room: null for it, and for a room whose owner
  // you've blocked): its name and nothing of what's inside, never a blank live screen.
  if (!gate.is_member && r.privacy === 'private') {
    return (
      <SafeAreaView style={styles.safe}>
        <Chrome label="Back" onPress={() => router.back()}>
          <UiGlyph name="back" size={18} color={Colors.ink} />
        </Chrome>
        <View style={styles.shut}>
          <Icon name="lock" size={28} color={Colors.spaceDim} />
          <Text style={styles.shutTitle}>{r.name}</Text>
          <Text style={styles.missing}>You can’t open this room. It’s invite-only: ask someone in it to add you.</Text>
        </View>
      </SafeAreaView>
    );
  }
  const isAdmin = gate.my_role === 'owner' || gate.my_role === 'moderator';
  const lockedIn = live?.lockedIn ?? [];
  const earlier = live?.earlier ?? [];
  const lastEnded = earlier.reduce<string | null>((max, e) => (!max || e.ended_at > max ? e.ended_at : max), null);
  const state = roomLiveText(lockedIn.length, lastEnded);
  const here = activeSession?.circleId === r.id;
  const elsewhere = Boolean(activeSession) && !here;

  const openChat = () => router.push({ pathname: '/room/[id]/chat', params: { id: r.id } });
  const openProfile = (userId: string) =>
    userId === me ? router.push('/profile') : router.push({ pathname: '/friend-profile', params: { userId } });

  // The one big action. What it says is what it does. The copy is plain data; the handler is a
  // separate function, so no render value carries a closure over this screen's refs.
  type CtaKind = 'here' | 'elsewhere' | 'member' | 'requested' | 'ask' | 'join';
  const ctaKind: CtaKind = here
    ? 'here'
    : elsewhere
      ? 'elsewhere'
      : gate.is_member
        ? 'member'
        : gate.has_pending_request
          ? 'requested'
          : r.privacy === 'gated'
            ? 'ask'
            : 'join';
  const CTA: Record<CtaKind, { label: string; sub: string; quiet: boolean; enabled: boolean }> = {
    here: { label: 'You’re locked in here', sub: 'Open your session', quiet: true, enabled: true },
    elsewhere: { label: 'Back to your session', sub: 'You’re locked in somewhere else. Finish that one to lock in here.', quiet: true, enabled: true },
    member: { label: 'Lock in here', sub: lockedIn.length > 0 ? `Join the ${lockedIn.length} here now` : 'Start a session in this room', quiet: false, enabled: true },
    requested: { label: 'Requested', sub: 'The room’s owner will let you in.', quiet: true, enabled: false },
    ask: { label: 'Ask to join', sub: 'This room lets people in by request.', quiet: false, enabled: true },
    join: { label: 'Lock in here', sub: 'Joins the room and starts your session', quiet: false, enabled: true },
  };
  const cta = CTA[ctaKind];
  function onCta() {
    if (ctaKind === 'here' || ctaKind === 'elsewhere') router.push('/lock-in/session');
    else if (ctaKind === 'member') setPickerOpen(true);
    else if (ctaKind === 'ask') void joinThen(() => {});
    else if (ctaKind === 'join') void joinThen(() => setPickerOpen(true));
  }

  return (
    <View style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* ── header: the spot, the course, the live state ── */}
        <LinearGradient colors={roomGradient(r.id)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.banner}>
          <SafeAreaView edges={['top']} style={styles.bannerBar}>
            <Chrome label="Back" onPress={() => (router.canGoBack() ? router.back() : router.navigate('/discover/rooms'))}>
              <UiGlyph name="back" size={18} color={Colors.ink} />
            </Chrome>
            {isAdmin ? (
              <Chrome label="Room options" onPress={() => setMenuOpen(true)}>
                <UiGlyph name="more" size={18} color={Colors.ink} />
              </Chrome>
            ) : null}
          </SafeAreaView>
        </LinearGradient>
        <View style={styles.head}>
          <View style={styles.crest}>
            {r.emoji ? <Text style={styles.crestText}>{r.emoji}</Text> : <Icon name="timer" size={28} color={Colors.ink} />}
            {state.live ? <View style={styles.crestLive} /> : null}
          </View>
          <View style={styles.headText}>
            <Text style={styles.name} numberOfLines={2}>
              {r.name}
            </Text>
            <View style={styles.liveRow} accessibilityLabel={state.text}>
              {state.live ? <LiveDot size={8} /> : null}
              <Text style={[styles.liveText, state.live && styles.liveOn]}>{state.text}</Text>
            </View>
          </View>
        </View>
        {live?.placeLabel || r.course_code || r.school ? (
          <View style={styles.chips}>
            {live?.placeLabel ? (
              <View style={styles.chip}>
                <Icon name="pin" size={12} color={Colors.navEmber2} />
                <Text style={styles.chipText} numberOfLines={1}>
                  {live.placeLabel}
                </Text>
              </View>
            ) : null}
            {r.course_code ? (
              <View style={styles.chip}>
                <Icon name="study" size={12} color={Colors.legend} />
                <Text style={styles.chipText}>{r.course_code}</Text>
              </View>
            ) : null}
            {r.school && !live?.placeLabel ? (
              <View style={styles.chip}>
                <Text style={styles.chipText} numberOfLines={1}>
                  {r.school}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* ── Lock in here ── */}
        <View style={styles.ctaWrap}>
          <Pressable
            onPress={onCta}
            disabled={!cta.enabled || joining}
            style={({ pressed }) => [styles.cta, cta.quiet && !here && styles.ctaQuiet, here && styles.ctaHere, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={cta.label}
            accessibilityHint={cta.sub}>
            {joining ? (
              <ActivityIndicator color={Colors.onEmber} />
            ) : (
              <>
                {here ? <LiveDot size={9} /> : <Icon name="flame" size={20} color={cta.quiet ? Colors.ink : Colors.onEmber} />}
                <Text style={[styles.ctaText, (cta.quiet || here) && styles.ctaTextQuiet]}>{cta.label}</Text>
              </>
            )}
          </Pressable>
          {cta.sub ? <Text style={styles.ctaSub}>{cta.sub}</Text> : null}
        </View>

        {/* ── Locked in now ── */}
        <Text style={styles.sec}>Locked in now</Text>
        {live === null ? (
          <ActivityIndicator color={Colors.navEmber} style={styles.loader} />
        ) : lockedIn.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Nobody’s locked in here right now</Text>
            <Text style={styles.emptyBody}>
              {gate.is_member || live.full
                ? 'Be the first. Whoever walks in next sees you here and can lock in beside you.'
                : 'Join the room to see who’s locked in.'}
            </Text>
          </View>
        ) : (
          <View style={styles.grid}>
            {lockedIn.map((p) => {
              const secs = Math.max(0, Math.floor((now - new Date(p.started_at).getTime()) / 1000));
              const name = p.display_name ?? 'Someone';
              return (
                <Pressable
                  key={p.user_id}
                  style={styles.person}
                  onPress={() => openProfile(p.user_id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${name}, locked in for ${formatSessionDuration(secs)}`}>
                  <View style={styles.personRing}>
                    <ForestAvatar name={name} url={p.avatar} size={50} />
                  </View>
                  <Text style={styles.personName} numberOfLines={1}>
                    {p.user_id === me ? 'You' : name.split(' ')[0]}
                  </Text>
                  <Text style={styles.personTime}>{formatDurationClock(secs)}</Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {/* ── Session chat ── */}
        <Text style={styles.sec}>Session chat</Text>
        {gate.is_member ? (
          <Pressable onPress={openChat} style={({ pressed }) => [styles.chatCard, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Open the room chat">
            {chat && chat.length > 0 ? (
              chat.map((m) => (
                <Text key={m.id} style={styles.chatLine} numberOfLines={1}>
                  <Text style={styles.chatName}>{(m.profiles?.display_name ?? 'Someone').split(' ')[0]} </Text>
                  {m.body ?? (m.attach_kind ? 'shared something' : '')}
                </Text>
              ))
            ) : (
              <Text style={styles.chatEmpty}>{chat === null ? 'The chat is loading.' : 'Quiet in here. Say what you’re working on.'}</Text>
            )}
            <Text style={styles.chatOpen}>Open chat ›</Text>
          </Pressable>
        ) : (
          <Text style={styles.quiet}>Join the room to chat with whoever’s locked in.</Text>
        )}

        {/* ── Earlier today ── */}
        <Text style={styles.sec}>Earlier today</Text>
        {earlier.length === 0 ? (
          <Text style={styles.quiet}>{live?.full ? 'No sessions have ended here yet today.' : 'Sessions that end here today show up here.'}</Text>
        ) : (
          earlier.map((e) => {
            const name = e.display_name ?? 'Someone';
            return (
              <Pressable
                key={`${e.user_id}:${e.started_at}`}
                style={styles.li}
                onPress={() => openProfile(e.user_id)}
                accessibilityRole="button"
                accessibilityLabel={`${name}, ${formatSessionDuration(e.duration_seconds)}, ended ${roomTimeAgo(e.ended_at)} ago`}>
                <ForestAvatar name={name} url={e.avatar} size={32} />
                <Text style={styles.liName} numberOfLines={1}>
                  {e.user_id === me ? 'You' : name}
                </Text>
                <Text style={styles.liMeta}>
                  {formatSessionDuration(e.duration_seconds)} · {roomTimeAgo(e.ended_at)}
                </Text>
              </Pressable>
            );
          })
        )}

        {isAdmin && rosterOpen ? (
          <>
            <View style={styles.rosterHead}>
              <Text style={styles.sec}>Members & roles</Text>
              <Pressable onPress={() => setRosterOpen(false)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Hide members">
                <Text style={styles.hide}>Hide</Text>
              </Pressable>
            </View>
            <RoomMembers roomId={r.id} myRole={gate.my_role} onChanged={() => void load()} />
          </>
        ) : null}
      </ScrollView>

      <LockinGoalPicker visible={pickerOpen} onClose={() => setPickerOpen(false)} lockedCircleId={r.id} lockedCircleName={r.name} />

      {/* Owner / moderator tools. No Post here: a Room has no feed (spec 27 §1). */}
      <ForestSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={r.name}>
        <SheetRow
          label="Manage room"
          onPress={() => {
            setMenuOpen(false);
            router.push({ pathname: '/room/[id]/manage', params: { id: r.id } });
          }}
        />
        <SheetRow
          label="Members & roles"
          onPress={() => {
            setMenuOpen(false);
            setRosterOpen(true);
          }}
        />
        <SheetRow label="Cancel" onPress={() => setMenuOpen(false)} />
      </ForestSheet>
    </View>
  );
}

function Chrome({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable onPress={onPress} style={styles.chrome} hitSlop={8} accessibilityRole="button" accessibilityLabel={label}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.spaceBg },
  scroll: { paddingBottom: 120 },
  pressed: { opacity: 0.8 },
  loader: { marginTop: Spacing.three },
  banner: { height: 128 },
  bannerBar: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: Spacing.three, paddingTop: 6 },
  chrome: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.scrimDeep,
    alignItems: 'center',
    justifyContent: 'center',
    margin: Spacing.two,
  },
  shut: { alignItems: 'center', marginTop: Spacing.five, paddingHorizontal: Spacing.four, gap: 6 },
  shutTitle: { fontFamily: Fonts.black, fontSize: 19, color: Colors.ink, textAlign: 'center' },
  missing: { margin: Spacing.four, fontFamily: Fonts.body, fontSize: 14, color: Colors.muted, textAlign: 'center' },
  head: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, paddingHorizontal: Spacing.three, marginTop: -28 },
  crest: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: Colors.spacePanel2,
    borderWidth: 3,
    borderColor: Colors.spaceBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  crestText: { fontSize: 30 },
  crestLive: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: LIVE_GREEN,
    borderWidth: 3,
    borderColor: Colors.spaceBg,
  },
  headText: { flex: 1, paddingBottom: 2 },
  name: { fontFamily: Fonts.black, fontSize: 21, color: Colors.ink },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  liveText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: Colors.spaceDim },
  liveOn: { color: LIVE_GREEN },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: Spacing.three, marginTop: 12 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.pill,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
    maxWidth: '100%',
  },
  chipText: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: Colors.ink },
  ctaWrap: { paddingHorizontal: Spacing.three, marginTop: Spacing.three, gap: 6 },
  cta: {
    height: 56,
    borderRadius: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.navEmber,
  },
  ctaQuiet: { backgroundColor: Colors.spacePanel2, borderWidth: 1, borderColor: Colors.spaceLine },
  ctaHere: { backgroundColor: 'rgba(57,217,138,0.12)', borderWidth: 1, borderColor: LIVE_GREEN },
  ctaText: { fontFamily: Fonts.black, fontSize: 16, color: Colors.onEmber },
  ctaTextQuiet: { color: Colors.ink },
  ctaSub: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim, textAlign: 'center' },
  sec: {
    fontFamily: Fonts.bodyBold,
    fontSize: 11.5,
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    color: Colors.spaceDim,
    marginTop: Spacing.four,
    marginBottom: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  quiet: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 18, color: Colors.spaceDim, paddingHorizontal: Spacing.three },
  emptyCard: {
    marginHorizontal: Spacing.three,
    padding: Spacing.three,
    borderRadius: 14,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: Colors.spaceLine,
    gap: 4,
  },
  emptyTitle: { fontFamily: Fonts.bodyBold, fontSize: 14, color: Colors.ink },
  emptyBody: { fontFamily: Fonts.body, fontSize: 12.5, lineHeight: 18, color: Colors.spaceDim },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, paddingHorizontal: Spacing.three },
  person: { width: 66, alignItems: 'center' },
  personRing: { padding: 2, borderRadius: 30, borderWidth: 2, borderColor: LIVE_GREEN },
  personName: { fontFamily: Fonts.bodySemiBold, fontSize: 11, color: Colors.ink, marginTop: 4, maxWidth: 66 },
  personTime: { fontFamily: Fonts.bodyBold, fontSize: 11, color: LIVE_GREEN, fontVariant: ['tabular-nums'] },
  chatCard: {
    marginHorizontal: Spacing.three,
    padding: 12,
    gap: 6,
    borderRadius: 14,
    backgroundColor: Colors.spacePanel,
    borderWidth: 1,
    borderColor: Colors.spaceLine,
  },
  chatLine: { fontFamily: Fonts.body, fontSize: 13, color: Colors.ink },
  chatName: { fontFamily: Fonts.bodyBold },
  chatEmpty: { fontFamily: Fonts.body, fontSize: 12.5, color: Colors.spaceDim },
  chatOpen: { fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.navEmber2 },
  li: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    marginHorizontal: Spacing.three,
    borderBottomWidth: 1,
    borderBottomColor: Colors.spaceLine,
  },
  liName: { flex: 1, fontFamily: Fonts.bodySemiBold, fontSize: 13.5, color: Colors.ink },
  liMeta: { fontFamily: Fonts.body, fontSize: 12, color: Colors.spaceDim },
  rosterHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: Spacing.three },
  hide: { fontFamily: Fonts.bodySemiBold, fontSize: 12.5, color: Colors.spaceDim, marginTop: Spacing.four },
});
