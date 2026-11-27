import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Fonts } from '@/constants/theme';
import { afterglowStatus, type AfterglowStatus } from '@/lib/afterglow';

// The composer's Afterglow switch (03 builds it, 07 places it). Enforces the time-gate on the client:
// outside Fri–Sun 20:00–04:00 it is disabled AND forced off, with the reason shown under it. It
// re-reads the clock every 30s so a composer left open across 8pm (or 4am) flips without remounting.
//
// Not the enforcement: the server must re-check the flag on write (see lib/afterglow.ts).

export const AFTERGLOW = { pink: '#ff8fc4', purple: '#b98bff', cyan: '#7ad0ff', ink: '#d9c7ff', dim: '#b7a9df' };

export function useAfterglowStatus(): AfterglowStatus {
  const [status, setStatus] = useState(() => afterglowStatus());
  useEffect(() => {
    const t = setInterval(() => setStatus(afterglowStatus()), 30_000);
    return () => clearInterval(t);
  }, []);
  return status;
}

export function AfterglowToggle({ value, onChange }: { value: boolean; onChange: (next: boolean) => void }) {
  const status = useAfterglowStatus();
  const on = status.open && value;

  // The window closed under an "on" switch: turn it off so a post can't carry a stale yes.
  useEffect(() => {
    if (!status.open && value) onChange(false);
  }, [status.open, value, onChange]);

  return (
    <Pressable
      onPress={() => status.open && onChange(!value)}
      disabled={!status.open}
      style={[styles.row, !status.open && styles.rowOff]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: !status.open }}
      accessibilityLabel="Add to Afterglow"
      accessibilityHint={status.open ? status.label : status.reason}>
      <View style={styles.moon}>
        <Ionicons name="moon" size={15} color={status.open ? AFTERGLOW.purple : '#6d6390'} />
      </View>
      <View style={styles.text}>
        <Text style={[styles.title, !status.open && styles.titleOff]}>Afterglow</Text>
        <Text style={styles.sub}>{status.open ? `${status.label} · consented faces only` : status.reason}</Text>
      </View>
      <Switch
        value={on}
        disabled={!status.open}
        onValueChange={onChange}
        trackColor={{ false: '#2E2348', true: AFTERGLOW.purple }}
        thumbColor={on ? '#fff' : '#8a80a8'}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(185,139,255,.4)',
    backgroundColor: 'rgba(185,139,255,.08)',
  },
  rowOff: { borderColor: '#2E2348', backgroundColor: 'rgba(26,18,48,.5)' },
  moon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(185,139,255,.14)',
  },
  text: { flex: 1, gap: 2 },
  title: { fontFamily: Fonts.bodyBold, fontSize: 14, color: '#f4f0ff' },
  titleOff: { color: '#9a8fbf' },
  sub: { fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 15, color: AFTERGLOW.dim },
});
