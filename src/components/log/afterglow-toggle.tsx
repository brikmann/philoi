import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { Fonts } from '@/constants/theme';
import { afterglowStatus, type AfterglowStatus } from '@/lib/afterglow';

// The composer's Afterglow switch (03 builds it, 07 places it). Outside nightlife hours
// (lib/nightlife-hours.ts) it doesn't render at all (V4 §G), and it forces itself off as the
// window closes so a post can't carry a stale yes.
//
// Not the enforcement: the server re-checks the flag on write (see lib/afterglow.ts).

export const AFTERGLOW = { pink: '#ff8fc4', purple: '#b98bff', cyan: '#7ad0ff', ink: '#d9c7ff', dim: '#b7a9df' };

const RECHECK_MS = 30_000;

/**
 * The live window. Re-reads the clock every 30s and whenever the app comes back to the foreground,
 * so Afterglow appears at opening and disappears at closing without a restart. Keeps the previous
 * object while nothing changed, so consumers (the app-wide AfterglowModeProvider) don't re-render
 * on every tick.
 */
export function useAfterglowStatus(): AfterglowStatus {
  const [status, setStatus] = useState(() => afterglowStatus());
  useEffect(() => {
    const recheck = () =>
      setStatus((prev) => {
        const next = afterglowStatus();
        return next.open === prev.open && next.label === prev.label ? prev : next;
      });
    const t = setInterval(recheck, RECHECK_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') recheck();
    });
    return () => {
      clearInterval(t);
      sub.remove();
    };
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

  if (!status.open) return null;
  return (
    <Pressable
      onPress={() => onChange(!value)}
      style={styles.row}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Add to Afterglow"
      accessibilityHint={status.label}>
      <View style={styles.moon}>
        <Ionicons name="moon" size={15} color={AFTERGLOW.purple} />
      </View>
      <View style={styles.text}>
        <Text style={styles.title}>Afterglow</Text>
        <Text style={styles.sub}>{`${status.label} · consented faces only`}</Text>
      </View>
      <Switch
        value={on}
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
  sub: { fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 15, color: AFTERGLOW.dim },
});
