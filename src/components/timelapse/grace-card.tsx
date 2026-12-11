import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Fonts } from '@/constants/theme';
import { graceLine, onReturn } from '@/lib/timelapse/grace';

// TL-1 T4 · "Back in Philoi". Shown over the session screen when someone comes back to a lock-in
// that honest time paused. The countdown is live; when it reaches zero the session finishes at the
// paused time (onExpire), exactly as if they had stayed away.

export function GraceCard({
  pausedAtMs,
  busy,
  onResume,
  onFinish,
  onExpire,
}: {
  pausedAtMs: number;
  busy: boolean;
  onResume: () => void;
  onFinish: () => void;
  onExpire: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const state = onReturn(pausedAtMs, now);
  // Once only: the parent's finish handler isn't memoised, and a second stop is a failed stop.
  const expiredRef = useRef(false);
  useEffect(() => {
    if (state.kind !== 'expired' || expiredRef.current) return;
    expiredRef.current = true;
    onExpire();
  }, [state.kind, onExpire]);

  // A Modal, so it covers whichever lock-in layout is up (camera, timer or gym) the same way.
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onResume}>
    <View style={[StyleSheet.absoluteFill, styles.root]}>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 40 }]}>
        <Text style={styles.title}>Back in Philoi</Text>
        <Text style={styles.line}>{state.kind === 'grace' ? graceLine(state) : 'Finishing at the paused time…'}</Text>
        <Pressable
          style={[styles.btn, styles.ember]}
          onPress={onResume}
          disabled={busy || state.kind !== 'grace'}
          accessibilityRole="button"
          accessibilityLabel="Resume lock-in">
          <Text style={styles.emberText}>Resume</Text>
        </Pressable>
        <Pressable
          style={[styles.btn, styles.ghost]}
          onPress={onFinish}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Finish lock-in here">
          <Text style={styles.ghostText}>{busy ? 'Finishing…' : 'Finish here'}</Text>
        </Pressable>
      </View>
    </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Opaque (T4 mock): a translucent backdrop let the T3 clock and Pause/Finish show through and read doubled.
  root: { backgroundColor: '#0B0F1A', justifyContent: 'flex-end' },
  bottom: { paddingHorizontal: 16, alignItems: 'stretch' },
  title: { textAlign: 'center', fontFamily: Fonts.black, fontSize: 15, color: Colors.ink },
  line: { textAlign: 'center', fontFamily: Fonts.body, fontSize: 11.5, color: Colors.textTertiary, marginTop: 4 },
  btn: { borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 10 },
  ember: { backgroundColor: Colors.navEmber, marginTop: 12 },
  emberText: { fontFamily: Fonts.bodyExtraBold, fontSize: 14, color: '#2A1206' },
  ghost: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.04)' },
  ghostText: { fontFamily: Fonts.bodyExtraBold, fontSize: 13, color: Colors.ink },
});
