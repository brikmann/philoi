import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import { shareLiveLocationWith } from '@/lib/api/live-location';
import { getLocationEngineSnapshot, refreshLocationSharing, requestLocation } from '@/lib/location/engine';

// The "Where u at?" DM card (spec 23 §4; dm_messages.kind 'where_at', written by ping_where_at).
//
//   Recipient: "Share for 1 hr" starts a live share to the SENDER ONLY (share_live_location_with,
//   60 min — 21 §C), then nudges the engine to start posting; "Not now" just closes it. No free text.
//   Sender: a quiet "You asked where they're at".
//
// A request older than 12 hours is shown without buttons: sharing your live point in answer to a
// question from yesterday is not what anyone meant.

const LIVE = '#35d07f';
const STALE_MS = 12 * 60 * 60_000;

type State = 'idle' | 'busy' | 'shared' | 'declined' | 'error' | 'noloc';

export function WhereAtCard({
  own,
  senderId,
  senderName,
  friendName,
  createdAt,
  onLongPress,
}: {
  own: boolean;
  senderId: string;
  senderName: string;
  /** The other person in the thread (for the sender's own copy). */
  friendName: string;
  createdAt: string;
  onLongPress?: () => void;
}) {
  const [state, setState] = useState<State>('idle');
  const first = (n: string) => n.trim().split(/\s+/)[0] || n;
  // Judged once, when the card first draws (a lazy initializer, so render stays pure).
  const [stale] = useState(() => Date.now() - new Date(createdAt).getTime() > STALE_MS);

  async function share() {
    setState('busy');
    try {
      // A share with location off is a promise nobody can keep: the card said "Sharing with Ava
      // for 1 hr" on a phone that had never granted location (2026-12-16 sim run). Ask first, and
      // only start the share once the OS says yes.
      if (getLocationEngineSnapshot().status !== 'granted') {
        await requestLocation();
        if (getLocationEngineSnapshot().status !== 'granted') {
          setState('noloc');
          return;
        }
      }
      await shareLiveLocationWith(senderId, 60);
      await refreshLocationSharing();
      setState('shared');
    } catch {
      setState('error');
    }
  }

  if (own) {
    return (
      <Pressable onLongPress={onLongPress} style={[styles.card, styles.cardOwn]} accessibilityRole="text">
        <View style={styles.row}>
          <Icon name="pin" size={15} color={V2.ember2} />
          <Text style={styles.title}>Where u at?</Text>
        </View>
        <Text style={styles.sub}>You asked {first(friendName)} to share their location.</Text>
      </Pressable>
    );
  }

  return (
    <Pressable onLongPress={onLongPress} style={styles.card} accessibilityRole="summary">
      <View style={styles.row}>
        <Icon name="pin" size={15} color={V2.ember2} />
        <Text style={styles.title}>{first(senderName)}: where u at?</Text>
      </View>
      {state === 'shared' ? (
        <View style={styles.row}>
          <View style={styles.liveDot} />
          <Text style={[styles.sub, { color: LIVE }]}>Sharing with {first(senderName)} for 1 hr</Text>
        </View>
      ) : state === 'declined' ? (
        <Text style={styles.sub}>Not now</Text>
      ) : state === 'noloc' ? (
        <>
          <Text style={styles.sub}>Turn on location for Philoi to share it. Nothing was shared.</Text>
          <View style={styles.buttons}>
            {/* The OS already said no to the in-app ask, so a second ask is usually a no-op. */}
            <Pressable onPress={() => void Linking.openSettings()} style={[styles.btn, styles.btnPrimary]} accessibilityRole="button">
              <Text style={styles.btnPrimaryText}>Open settings</Text>
            </Pressable>
          </View>
        </>
      ) : stale ? (
        <Text style={styles.sub}>This ask has expired.</Text>
      ) : (
        <>
          <Text style={styles.sub}>Only {first(senderName)} sees it, and it stops by itself after an hour.</Text>
          <View style={styles.buttons}>
            <Pressable
              onPress={() => void share()}
              disabled={state === 'busy'}
              style={[styles.btn, styles.btnPrimary]}
              accessibilityRole="button"
              accessibilityLabel={`Share your location with ${first(senderName)} for 1 hour`}>
              <Text style={styles.btnPrimaryText}>{state === 'error' ? 'Retry' : state === 'busy' ? 'Sharing…' : 'Share for 1 hr'}</Text>
            </Pressable>
            <Pressable
              onPress={() => setState('declined')}
              disabled={state === 'busy'}
              style={styles.btn}
              accessibilityRole="button">
              <Text style={styles.btnText}>Not now</Text>
            </Pressable>
          </View>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    maxWidth: 280,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.cardSolid,
    padding: 12,
    gap: 6,
  },
  cardOwn: { alignSelf: 'flex-end' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: V2.ink, fontSize: 14, fontWeight: '800' },
  sub: { color: V2.dim, fontSize: 12.5, lineHeight: 17 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: LIVE },
  buttons: { flexDirection: 'row', gap: 8, marginTop: 4 },
  btn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: V2.line,
  },
  btnPrimary: { backgroundColor: V2.ember, borderColor: V2.ember },
  btnText: { color: V2.ink, fontSize: 13, fontWeight: '700' },
  btnPrimaryText: { color: V2.ctaInk, fontSize: 13, fontWeight: '800' },
});
