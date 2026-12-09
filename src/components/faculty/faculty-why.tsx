import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/icon';
import { V2 } from '@/components/identity-v2/tokens';
import { Fonts } from '@/constants/theme';
import { getErrorMessage } from '@/lib/errors';
import { facultyLabel, setMyPrivacyPrefs } from '@/lib/api/places-faculty';

// "WHY AM I SEEING THIS" (CORE-1 §C, mock 11). Every faculty-targeted club post carries the one line
// "Shown to you because you're in {Faculty} ›"; tapping it opens this plain explanation with a one-tap
// opt-out (profiles.faculty_targeting_opt_out) and a link to Settings → Privacy, where it can be turned
// back on. Faculty level only — there is no program-level targeting anywhere.

/** The line itself. Renders nothing for an event that isn't faculty-targeted. */
export function FacultyWhyLine({ facultyKey, onHidden }: { facultyKey: string | null; onHidden?: () => void }) {
  const [open, setOpen] = useState(false);
  const label = facultyLabel(facultyKey);
  if (!label) return null;
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={6}
        style={styles.line}
        accessibilityRole="button"
        accessibilityLabel={`Shown to you because you're in ${label}. Why you're seeing this`}>
        <Text style={styles.lineText} numberOfLines={1}>
          Shown to you because you’re in <Text style={styles.lineStrong}>{label}</Text>
        </Text>
        <Icon name="forward" size={12} color={V2.dim} />
      </Pressable>
      <FacultyWhySheet visible={open} facultyLabel={label} onClose={() => setOpen(false)} onHidden={onHidden} />
    </>
  );
}

export function FacultyWhySheet({
  visible,
  facultyLabel: label,
  onClose,
  onHidden,
}: {
  visible: boolean;
  facultyLabel: string;
  onClose: () => void;
  /** Called after the opt-out is saved, so the surface can drop faculty-targeted posts right away. */
  onHidden?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function hide() {
    setBusy(true);
    try {
      await setMyPrivacyPrefs({ facultyTargetingOptOut: true });
      onClose();
      onHidden?.();
    } catch (e) {
      Alert.alert('Couldn’t save that', getErrorMessage(e, 'Your setting didn’t change. Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel="Close" />
      <SafeAreaView edges={['bottom']} style={styles.sheet}>
        <View style={styles.grab} />
        <Text style={styles.title}>Why you’re seeing this</Text>
        <Text style={styles.body}>
          The club picked <Text style={styles.strong}>{label}</Text> students and Philoi matched it to your faculty. The
          club never sees who you are or who saw it, only a rounded count.
        </Text>
        <Pressable
          onPress={() => void hide()}
          disabled={busy}
          style={({ pressed }) => [styles.ghost, (pressed || busy) && styles.pressed]}
          accessibilityRole="button"
          accessibilityState={{ busy }}>
          <Text style={styles.ghostText}>{busy ? 'Saving…' : 'Hide posts targeted by faculty'}</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            onClose();
            router.push('/settings' as Href);
          }}
          hitSlop={8}
          style={styles.link}
          accessibilityRole="link">
          <Text style={styles.linkText}>Privacy settings</Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, alignSelf: 'flex-start' },
  lineText: { fontFamily: Fonts.body, fontSize: 12, color: V2.dim, flexShrink: 1 },
  lineStrong: { fontFamily: Fonts.bodyBold, color: V2.ink },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,3,12,0.55)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: V2.cardSolid,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: V2.line,
    paddingHorizontal: 20,
    paddingBottom: 18,
  },
  grab: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: V2.line, marginTop: 8, marginBottom: 14 },
  title: { fontFamily: Fonts.black, fontSize: 17, color: V2.ink },
  body: { fontFamily: Fonts.body, fontSize: 13.5, lineHeight: 20, color: V2.dim, marginTop: 6 },
  strong: { fontFamily: Fonts.bodyBold, color: V2.ink },
  ghost: {
    marginTop: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
    paddingVertical: 13,
    alignItems: 'center',
  },
  pressed: { opacity: 0.7 },
  ghostText: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  link: { alignSelf: 'center', paddingVertical: 12 },
  linkText: { fontFamily: Fonts.bodySemiBold, fontSize: 13, color: V2.ember2 },
});
