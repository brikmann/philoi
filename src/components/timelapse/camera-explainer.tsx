import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/icon';
import { Colors, Fonts } from '@/constants/theme';

// TL-1 §1 / §6 · the in-app explanation shown BEFORE the system camera prompt, the one time
// Philoi asks. Android's own dialog ("Allow Philoi to take pictures and record video?") says
// nothing about why, so the §6 copy has to come first. "Not now" is a plain timer lock-in, never a
// blocked one (Apple 5.1.1), and nothing asks again on its own.
//
// An RN <Modal> is a dialog inside Philoi's own activity, so unlike the system prompt it does not
// background the app, and honest time never sees it.

export const CAMERA_EXPLAINER_COPY =
  'Philoi uses your camera to film a timelapse of your lock-in. Nothing is uploaded unless you post it.';

export function CameraExplainer({ onAnswer }: { onAnswer: (allow: boolean) => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => onAnswer(false)}>
      <View style={styles.scrim}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}>
          <View style={styles.badge}>
            <Icon name="camera" size={22} color={Colors.ink} />
          </View>
          <Text style={styles.title}>Film this lock-in?</Text>
          <Text style={styles.body}>{CAMERA_EXPLAINER_COPY}</Text>
          <Text style={styles.small}>No sound, ever. Say no and it’s a normal timer.</Text>
          <Pressable
            style={[styles.btn, styles.ember]}
            onPress={() => onAnswer(true)}
            accessibilityRole="button"
            accessibilityLabel="Allow camera">
            <Text style={styles.emberText}>Allow</Text>
          </Pressable>
          <Pressable
            style={[styles.btn, styles.ghost]}
            onPress={() => onAnswer(false)}
            accessibilityRole="button"
            accessibilityLabel="Not now, use a plain timer">
            <Text style={styles.ghostText}>Not now</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(5,3,12,0.72)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#0B0F1A',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 20,
    paddingTop: 22,
    alignItems: 'stretch',
  },
  badge: {
    alignSelf: 'center',
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  title: { textAlign: 'center', fontFamily: Fonts.black, fontSize: 18, color: Colors.ink, marginTop: 12 },
  body: { textAlign: 'center', fontFamily: Fonts.body, fontSize: 14, lineHeight: 20, color: Colors.ink, marginTop: 8 },
  small: { textAlign: 'center', fontFamily: Fonts.body, fontSize: 12, color: Colors.textTertiary, marginTop: 8 },
  btn: { borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 10 },
  ember: { backgroundColor: Colors.navEmber, marginTop: 18 },
  emberText: { fontFamily: Fonts.bodyExtraBold, fontSize: 14, color: '#2A1206' },
  ghost: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.04)' },
  ghostText: { fontFamily: Fonts.bodyExtraBold, fontSize: 13, color: Colors.ink },
});
