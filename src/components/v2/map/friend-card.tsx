import type { SupabaseClient } from '@supabase/supabase-js';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { nudgeToLockIn } from '@/lib/api/friends';
import { notifyFriendComing, pingWhereAt } from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import { walkEstimate } from '@/lib/campus-geo';
import { openDirections } from '@/lib/directions';
import { useLocationEngine } from '@/lib/location/engine';
import { startLockIn } from '@/lib/lockin-start';
import { supabase } from '@/lib/supabase';
import type { FitnessActivity, LockInCategory } from '@/types/database';

import { V2, V2_CATEGORY } from '../tokens';
import { companionsLine, destination, firstName, lockinLine, type MapFriend } from './map-friends';

// THE FRIEND CARD (spec 23 §1–§2; mocks approved Dec 15). Opened from a bubble, the "Friends out now"
// strip, a place sheet, or an arrival push.
//
//   header    avatar (green ring while they live-share with you) · name · "● Live · near X" or
//             "At X · checked in 12m ago". Tap the name/avatar → profile; long-press → mute alerts.
//   activity  "Locked in · 1h 12m · KP322", else "With Sam and 2 others".
//   buttons   [Join | Ping | Where u at?] · Directions · Message
//             Join: they're locked in at a spot → start my lock-in there + tell them I'm coming.
//             Ping: nudge_to_lock_in. Where u at?: not checked in anywhere → ping_where_at.
//   walk      "About a 4 min walk · 320 m" from my own fresh fix (campus-geo.walkEstimate).
//
// Directions go to their LIVE point only while they share it with me; otherwise to the venue centroid.
// No rank UI here (Noah's rule): facts are streak, program, patron — all about them, none comparative.

const LIVE = '#35d07f';
const LOCKIN_CATEGORIES: readonly LockInCategory[] = ['study', 'deep_work', 'fitness'];

type Extra = { streak: number | null; patron: string | null; program: string | null };
type ActionState = 'idle' | 'busy' | 'sent' | 'limited' | 'error';

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 1 ? 'just now' : `${m}m ago`;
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
  onToggleMute,
  onClose,
  onSelect,
}: {
  friend: MapFriend | null;
  nearby: MapFriend[];
  /** For a live friend who isn't checked in: the venue nearest their point. */
  nearPlaceName: string | null;
  muted: boolean;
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

  if (!friend) return null;
  const f = friend;
  const live = f.live != null;
  const tint = live ? LIVE : ((f.place && V2_CATEGORY[f.place.category as keyof typeof V2_CATEGORY]) ?? V2.legend);
  const others = nearby.filter((n) => n.userId !== f.userId);

  // ── which primary action ──
  const lockCat = f.lockin?.category as LockInCategory | null | undefined;
  const canJoin = !!(f.lockin && f.place && lockCat && LOCKIN_CATEGORIES.includes(lockCat));
  // A friend already sharing live with you is on your map; asking "Where u at?" is redundant.
  const primary: 'join' | 'ping' | 'where' = canJoin ? 'join' : f.place || live ? 'ping' : 'where';

  async function onPrimary() {
    setAct('busy');
    try {
      if (primary === 'join' && f.place && lockCat) {
        notifyFriendComing(f.userId, f.place.id).catch(() => {});
        const a = f.lockin?.activity;
        const activity: FitnessActivity | undefined = a === 'cardio' || a === 'strength' ? a : undefined;
        onClose();
        // No place: Join must not check you in where your friend is. Presence follows your GPS; the
        // "coming" notice above already tells them. Passing f.place.id moved Ava's presence to MC for
        // six minutes while her own screens said Davis Centre (spec 24, map pass).
        startLockIn(router, { category: lockCat, activity }, null);
        return;
      }
      if (primary === 'ping') {
        const r = await nudgeToLockIn(f.userId);
        setAct(r === 'rate_limited' ? 'limited' : 'sent');
      } else {
        const r = await pingWhereAt(f.userId);
        setAct(r === 'rate_limited' ? 'limited' : 'sent');
      }
    } catch {
      setAct('error');
    }
  }

  const sentLabel = primary === 'ping' ? 'Pinged' : 'Asked';
  const idleLabel = primary === 'join' ? 'Join' : primary === 'ping' ? 'Ping' : 'Where u at?';
  const primaryLabel =
    act === 'sent' ? sentLabel : act === 'limited' ? `${sentLabel} recently` : act === 'error' ? 'Retry' : idleLabel;
  const primaryIcon = act === 'sent' ? 'check' : primary === 'where' ? 'pin' : 'bolt';

  const go = (path: '/dm/[friendId]' | '/friend-profile') => {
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
      <View style={styles.scrim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={styles.card}>
          <View style={styles.head}>
            <Pressable
              onPress={() => go('/friend-profile')}
              onLongPress={() => setMuteAsk(true)}
              accessibilityRole="button"
              accessibilityLabel={`${f.name}'s profile`}
              accessibilityHint="Long-press to mute arrival alerts">
              <View style={[styles.ring, { borderColor: tint, shadowColor: tint }]}>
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

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={act === 'busy' || act === 'sent'}
              onPress={onPrimary}
              style={[styles.action, styles.actionPrimary]}>
              <Icon name={primaryIcon} size={16} color={V2.ctaInk} />
              <Text style={styles.actionPrimaryText} numberOfLines={1}>
                {primaryLabel}
              </Text>
            </Pressable>
            {dest && directionsLabel ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={directionsLabel}
                onPress={() => void openDirections(dest)}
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
      </View>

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
  actionText: { color: V2.ink, fontSize: 13, fontWeight: '700' },
  actionPrimaryText: { color: V2.ctaInk, fontSize: 13, fontWeight: '800', flexShrink: 1 },
  walk: { color: V2.dim, fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 12, lineHeight: 17 },
  nearbyLabel: { color: V2.dim, fontSize: 10.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginTop: 16, marginBottom: 6 },
  nearbyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  nearbyName: { color: V2.ink, fontSize: 13, fontWeight: '600', flex: 1 },
  nearbyAt: { color: V2.dim, fontSize: 12, maxWidth: 140 },
});
