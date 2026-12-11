import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { Crest } from '@/components/crest';
import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/v2/tokens';
import type { CampfireMember } from '@/types/database';

import { useChatPresence } from './use-chat-presence';

// CAMPFIRE v2 · THE FIRE-CREST HEADER IDENTITY (agent 10). The block left of the campfire's top-bar
// buttons: the crest tinted to the fire's flame colour (bare — no emoji icons in chat chrome), the name, and
// a member avatar stack with how many are locked in / on campus right now. The presence counts are
// the same batched reads the chat list uses (get_presence + friends_on_map), never a new signal.

const STACK = 5;

export function CampfireIdentityV2({
  name,
  flame,
  members,
  memberCount,
  isOwner,
}: {
  name: string;
  /** The fire's equipped flame colour (useFlameRamp().mid). */
  flame: string;
  members: CampfireMember[];
  memberCount: number;
  isOwner: boolean;
}) {
  const presence = useChatPresence(members.map((m) => m.user_id));
  let locked = 0;
  let campus = 0;
  for (const p of presence.values()) {
    if (p.state === 'locked_in') locked += 1;
    else if (p.state === 'on_campus') campus += 1;
  }
  const line =
    locked > 0
      ? `${locked} locked in${campus > 0 ? ` · ${campus} on campus` : ''}`
      : campus > 0
        ? `${campus} on campus`
        : `${memberCount} ${memberCount === 1 ? 'member' : 'members'}`;

  return (
    <View style={styles.row}>
      <View style={styles.crest}>
        <Crest primary={flame} secondary={V2.gold} size={46} />
      </View>
      <View style={styles.text}>
        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {isOwner ? <Icon name="crown" size={14} color={V2.gold} /> : null}
        </View>
        <View style={styles.stackRow}>
          <View style={styles.stack}>
            {members.slice(0, STACK).map((m, i) => (
              <View key={m.user_id} style={[styles.face, i > 0 && styles.faceOverlap]}>
                {m.avatar_url ? (
                  <Image source={{ uri: m.avatar_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
                ) : (
                  <Text style={styles.initial}>{(m.display_name.trim()[0] ?? '?').toUpperCase()}</Text>
                )}
              </View>
            ))}
          </View>
          <Text style={[styles.line, locked > 0 && { color: V2.ember2 }]} numberOfLines={1}>
            {line}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 },
  crest: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  text: { flex: 1, minWidth: 0, gap: 3 },
  name: { color: V2.ink, fontSize: 16.5, fontWeight: '800', flexShrink: 1 },
  stackRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stack: { flexDirection: 'row' },
  face: {
    width: 20,
    height: 20,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: V2.bg,
    backgroundColor: V2.cardSolid,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faceOverlap: { marginLeft: -7 },
  initial: { color: V2.ink, fontSize: 9, fontWeight: '800' },
  line: { flexShrink: 1, color: V2.dim, fontSize: 12, fontWeight: '600' },
});
