import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Colors } from '@/constants/theme';

// The app's screens are laid out for a phone. On a desktop browser they stretched edge to edge, so
// the web build frames them in a centred column instead: full width up to COLUMN_MAX (so mobile web
// is unchanged), and on anything wider the column sits over a darker twilight backdrop with a hairline
// edge. Every screen still draws its own background inside the column.
const COLUMN_MAX = 480;

export function WebShell({ children }: { children: ReactNode }) {
  return (
    <View style={styles.backdrop}>
      <View style={styles.column}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: '#07050E',
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: COLUMN_MAX,
    overflow: 'hidden',
    backgroundColor: Colors.cream,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(244, 240, 255, 0.08)',
  },
});
