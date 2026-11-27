import { Ionicons } from '@expo/vector-icons';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { MatchAvatar } from '@/components/matchmaking/match-avatar';
import { nudgeToLockIn } from '@/lib/api/friends';
import type { FriendOnMap } from '@/lib/api/presence';
import { useAuth } from '@/lib/auth/auth-context';
import { venueDirectionsUrl } from '@/lib/campus-geo';
import { supabase } from '@/lib/supabase';

import { V2, V2_CATEGORY } from '../tokens';

// The friend quick card (06, FIX-E): avatar with flame badge + ring + live dot, where they are, the
// context you share (streak, same program), Ping · Message · Profile, and a quiet Directions link to
// their VENUE (the registry centroid friends_on_map returns, never anyone's GPS). Opened from a bubble,
// a friends row, or a place sheet. A bubble holding several friends opens the card on the first and
// lists the rest as "Nearby", each tappable to swap the card's subject. Ping is nudge_to_lock_in: a
// one-shot nudge (bell row + push), never a thread.

type Extra = { streak: number | null; patron: string | null; program: string | null };

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 1 ? 'just now' : `${m}m ago`;
}

// patrons / programs are not in the generated Database types; read them through an untyped handle.
const db = supabase as unknown as SupabaseClient;

async function fetchExtra(f: FriendOnMap): Promise<Extra> {
  const [streak, patron, program] = await Promise.all([
    supabase
      .from('profiles')
      .select('current_streak')
      .eq('id', f.user_id)
      .maybeSingle()
      .then((r) => (r.data?.current_streak as number | undefined) ?? null, () => null),
    f.patron_key
      ? db
          .from('patrons')
          .select('name')
          .eq('key', f.patron_key)
          .maybeSingle()
          .then((r) => (r.data?.name as string | undefined) ?? null, () => null)
      : Promise.resolve(null),
    f.program_id
      ? db
          .from('programs')
          .select('name')
          .eq('id', f.program_id)
          .maybeSingle()
          .then((r) => (r.data?.name as string | undefined) ?? null, () => null)
      : Promise.resolve(null),
  ]);
  return { streak, patron, program };
}

export function FriendQuickCard({
  friend,
  nearby,
  onClose,
  onSelect,
}: {
  friend: FriendOnMap | null;
  nearby: FriendOnMap[];
  onClose: () => void;
  onSelect: (f: FriendOnMap) => void;
}) {
  const router = useRouter();
  const { profile } = useAuth();
  // Keyed by user id so swapping the subject (Nearby) never paints the previous person's facts or
  // ping state: anything stored for another id simply reads as "not loaded yet".
  const [extraFor, setExtraFor] = useState<{ id: string; extra: Extra } | null>(null);
  const [pingFor, setPingFor] = useState<{ id: string; state: 'busy' | 'sent' | 'limited' | 'error' } | null>(null);
  const friendId = friend?.user_id ?? null;

  useEffect(() => {
    if (!friend) return;
    let alive = true;
    fetchExtra(friend).then((e) => {
      if (alive) setExtraFor({ id: friend.user_id, extra: e });
    });
    return () => {
      alive = false;
    };
  }, [friend]);

  const extra = extraFor && extraFor.id === friendId ? extraFor.extra : null;
  const ping = pingFor && pingFor.id === friendId ? pingFor.state : 'idle';
  const setPing = (state: 'busy' | 'sent' | 'limited' | 'error') => {
    if (friendId) setPingFor({ id: friendId, state });
  };

  if (!friend) return null;
  const tint = V2_CATEGORY[friend.category] ?? V2.legend;
  const others = nearby.filter((n) => n.user_id !== friend.user_id);

  async function onPing() {
    if (!friend) return;
    setPing('busy');
    try {
      const r = await nudgeToLockIn(friend.user_id);
      setPing(r === 'rate_limited' ? 'limited' : 'sent');
    } catch {
      setPing('error');
    }
  }

  const go = (path: '/dm/[friendId]' | '/friend-profile') => {
    onClose();
    if (path === '/dm/[friendId]') router.push({ pathname: '/dm/[friendId]', params: { friendId: friend.user_id } });
    else router.push({ pathname: '/friend-profile', params: { userId: friend.user_id } });
  };

  const sameProgram = Boolean(friend.program_id && profile?.program_id && friend.program_id === profile.program_id);
  const facts = [
    extra?.streak ? `🔥 ${extra.streak}-day streak` : null,
    extra?.program ? (sameProgram ? `Same program · ${extra.program}` : extra.program) : null,
    extra?.patron,
  ].filter(Boolean) as string[];

  const openDirections = () => {
    Linking.openURL(venueDirectionsUrl(Platform.OS, friend.lat, friend.lng, friend.place_name)).catch(() => {});
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={styles.card} onPress={() => {}}>
          <View style={styles.head}>
            <View style={[styles.ring, { borderColor: tint, shadowColor: tint }]}>
              <MatchAvatar name={friend.display_name} avatarUrl={friend.avatar_url} size={58} live />
              {extra?.streak ? (
                <View style={styles.flameBadge} accessibilityLabel={`${extra.streak}-day streak`}>
                  <Text style={styles.flameText}>🔥</Text>
                </View>
              ) : null}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>
                {friend.display_name}
              </Text>
              {friend.handle ? <Text style={styles.handle}>@{friend.handle}</Text> : null}
              <View style={styles.atRow}>
                <View style={[styles.dot, { backgroundColor: tint }]} />
                <Text style={styles.at} numberOfLines={1}>
                  at {friend.place_name} · checked in {minutesAgo(friend.updated_at)}
                </Text>
              </View>
            </View>
          </View>

          {facts.length > 0 ? (
            <View style={styles.facts}>
              {facts.map((f) => (
                <View key={f} style={styles.fact}>
                  <Text style={styles.factText} numberOfLines={1}>
                    {f}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={ping === 'busy' || ping === 'sent'}
              onPress={onPing}
              style={[styles.action, styles.actionPrimary]}>
              <Ionicons name={ping === 'sent' ? 'checkmark' : 'flash'} size={16} color={V2.ctaInk} />
              <Text style={styles.actionPrimaryText}>
                {ping === 'sent' ? 'Pinged' : ping === 'limited' ? 'Pinged recently' : ping === 'error' ? 'Retry' : 'Ping'}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => go('/dm/[friendId]')} style={styles.action}>
              <Ionicons name="chatbubble" size={15} color={V2.ink} />
              <Text style={styles.actionText}>Message</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => go('/friend-profile')} style={styles.action}>
              <Ionicons name="person" size={15} color={V2.ink} />
              <Text style={styles.actionText}>Profile</Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Directions to ${friend.place_name}`}
            onPress={openDirections}
            style={styles.directions}
            hitSlop={8}>
            <Ionicons name="navigate-outline" size={13} color={V2.dim} />
            <Text style={styles.directionsText}>Directions to {friend.place_name}</Text>
          </Pressable>

          {others.length > 0 ? (
            <>
              <Text style={styles.nearbyLabel}>Nearby · {others.length}</Text>
              {others.slice(0, 6).map((n) => (
                <Pressable key={n.user_id} onPress={() => onSelect(n)} style={styles.nearbyRow} accessibilityRole="button">
                  <MatchAvatar name={n.display_name} avatarUrl={n.avatar_url} size={28} />
                  <Text style={styles.nearbyName} numberOfLines={1}>
                    {n.display_name}
                  </Text>
                  <Text style={styles.nearbyAt} numberOfLines={1}>
                    {n.place_name}
                  </Text>
                </Pressable>
              ))}
            </>
          ) : null}
        </Pressable>
      </Pressable>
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
  flameBadge: {
    position: 'absolute',
    left: -4,
    bottom: -4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: V2.cardSolid,
    borderWidth: 1.5,
    borderColor: V2.ember,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flameText: { fontSize: 12 },
  directions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 12 },
  directionsText: { color: V2.dim, fontSize: 12, fontWeight: '600' },
  name: { color: V2.ink, fontSize: 17, fontWeight: '800' },
  handle: { color: V2.dim, fontSize: 12.5, marginTop: 1 },
  atRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  at: { color: V2.ink, fontSize: 12.5, fontWeight: '600', flexShrink: 1 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  fact: { borderRadius: 999, borderWidth: 1, borderColor: V2.line, paddingHorizontal: 10, paddingVertical: 4 },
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
  actionPrimaryText: { color: V2.ctaInk, fontSize: 13, fontWeight: '800' },
  nearbyLabel: { color: V2.dim, fontSize: 10.5, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginTop: 16, marginBottom: 6 },
  nearbyRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  nearbyName: { color: V2.ink, fontSize: 13, fontWeight: '600', flex: 1 },
  nearbyAt: { color: V2.dim, fontSize: 12, maxWidth: 140 },
});
