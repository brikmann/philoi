import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';

import { Colors, Fonts } from '@/constants/theme';

/**
 * Spec 24 #11 (mock G) — the bio line under the handle, on your own profile and on anyone else's.
 *
 * Plain <Text> on purpose: RN never autolinks a Text, so a URL in a bio reads as words and is not
 * tappable — the rule, without a regex to keep in step. Renders nothing for a missing/blank bio.
 */
export function ProfileBio({ bio, style }: { bio: string | null | undefined; style?: StyleProp<TextStyle> }) {
  const text = bio?.trim();
  if (!text) return null;
  return (
    <Text style={[styles.bio, style]} accessibilityLabel={`Bio: ${text}`}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  bio: {
    marginTop: 6,
    fontFamily: Fonts.body,
    fontSize: 13,
    lineHeight: 18,
    color: Colors.ink,
  },
});
