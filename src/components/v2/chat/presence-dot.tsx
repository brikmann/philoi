import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { V2 } from '@/components/v2/tokens';

import type { ChatPresence, ChatPresenceState } from './use-chat-presence';

// The live-on-campus dot (10). One colour per presence tier, highest wins:
//   locked in → ember · on campus (checked in at a venue) → green · online → soft green.
// No dot at all for anyone else. An empty ring would only say "offline", which nobody needs told.

const DOT: Record<Exclude<ChatPresenceState, null>, string> = {
  locked_in: V2.ember,
  on_campus: '#3ddc84',
  online: 'rgba(61,220,132,0.55)',
};

export function PresenceDot({
  presence,
  size = 12,
  style,
}: {
  presence: ChatPresence | undefined;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const state = presence?.state;
  if (!state) return null;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[
        styles.dot,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: DOT[state] },
        state === 'locked_in' && styles.glow,
        style,
      ]}
    />
  );
}

export function PresenceText({ line, presence }: { line: string | null; presence: ChatPresence | undefined }) {
  if (!line) return null;
  const live = presence?.state === 'locked_in' || presence?.state === 'on_campus';
  return (
    <Text style={[styles.line, live && { color: presence?.state === 'locked_in' ? V2.ember2 : '#7be3a8' }]} numberOfLines={1}>
      {line}
    </Text>
  );
}

const styles = StyleSheet.create({
  dot: { borderWidth: 2, borderColor: V2.bg },
  glow: { shadowColor: V2.ember, shadowOpacity: 0.8, shadowRadius: 5, shadowOffset: { width: 0, height: 0 }, elevation: 3 },
  line: { color: V2.dim, fontSize: 12, fontWeight: '600' },
});
