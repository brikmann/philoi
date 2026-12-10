import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { V2 } from '@/components/identity-v2/tokens';
import { Icon } from '@/components/ui/icon';
import { SPACE_GUTTER } from '@/components/ui/space-kit';
import { Fonts } from '@/constants/theme';

// THE INTEGRATION DETAIL-SCREEN PATTERN (CORE-1 §E.19, mocks 27–32), shared by Spotify, Google
// Calendar, Strava and Health so the four read as one family:
//   header card (name, status, last sync) → "what it's doing for you" rows with real data, each
//   tappable → the switches → one plain privacy line.

export function DetailHeaderCard({
  icon,
  iconBg,
  name,
  status,
  sub,
  on,
  busy = false,
  children,
}: {
  icon: ReactNode;
  iconBg: string;
  name: string;
  status: string;
  /** "Last sync 4 min ago" and the like. */
  sub?: string | null;
  on: boolean;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={detailStyles.card}>
      <View style={styles.headRow}>
        <View style={[styles.tile, { backgroundColor: iconBg }]}>{icon}</View>
        <View style={styles.flex}>
          <Text style={detailStyles.rowTitle}>{name}</Text>
          <Text style={detailStyles.rowSub} numberOfLines={1}>
            {status}
          </Text>
          {sub ? (
            <Text style={styles.sync} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
        {busy ? (
          <ActivityIndicator color={V2.ember} />
        ) : on ? (
          <View style={styles.onPill}>
            <Icon name="check" size={12} color="#3BD16F" />
            <Text style={styles.onText}>On</Text>
          </View>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function DetailSection({ children }: { children: string }) {
  return <Text style={styles.section}>{children.toUpperCase()}</Text>;
}

export type OutcomeTone = 'ok' | 'mid' | 'no';

/** One "what it's doing for you" row: title, detail line, and a short tag on the right. */
export function DetailRow({
  title,
  sub,
  tag,
  tone = 'ok',
  onPress,
  accessory,
}: {
  title: string;
  sub?: string | null;
  tag?: string | null;
  tone?: OutcomeTone;
  onPress?: () => void;
  accessory?: ReactNode;
}) {
  const body = (
    <>
      <View style={styles.flex}>
        <Text style={detailStyles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text style={detailStyles.rowSub} numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
      </View>
      {accessory}
      {tag ? <Text style={[styles.tag, tone === 'mid' ? styles.tagMid : tone === 'no' ? styles.tagNo : styles.tagOk]}>{tag}</Text> : null}
      {onPress ? <Icon name="forward" size={13} color={V2.faint} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={title}>
      {body}
    </Pressable>
  );
}

export function DetailSwitchRow({
  title,
  sub,
  value,
  onChange,
  disabled = false,
}: {
  title: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.switchRow}>
      <View style={styles.flex}>
        <Text style={detailStyles.rowTitle}>{title}</Text>
        {sub ? <Text style={detailStyles.rowSub}>{sub}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: V2.line, true: V2.ember }}
        thumbColor={V2.ink}
        accessibilityLabel={title}
      />
    </View>
  );
}

export function PrivacyLine({ children }: { children: ReactNode }) {
  return (
    <View style={styles.privacy}>
      <Icon name="lock" size={13} color={V2.dim} />
      <Text style={styles.privacyText}>{children}</Text>
    </View>
  );
}

/** "4 min ago" / "2h ago" / "3d ago". */
export function agoLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** "Tue 7:10am". */
export function dayTimeLabel(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const day = d.toLocaleDateString(undefined, { weekday: 'short' });
  const h = d.getHours();
  const m = d.getMinutes();
  return `${day} ${h % 12 || 12}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
}

export const detailStyles = StyleSheet.create({
  body: { paddingHorizontal: SPACE_GUTTER, paddingBottom: 40, gap: 12 },
  card: { padding: 14, borderRadius: 18, borderWidth: 1, borderColor: V2.line, backgroundColor: V2.card },
  rowTitle: { fontFamily: Fonts.bodyBold, fontSize: 14, color: V2.ink },
  rowSub: { fontFamily: Fonts.body, fontSize: 12, lineHeight: 16, color: V2.dim, marginTop: 2 },
  divider: { height: 1, backgroundColor: V2.line, marginVertical: 12 },
});

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.8 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  tile: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sync: { fontFamily: Fonts.body, fontSize: 11, color: V2.faint, marginTop: 2 },
  onPill: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  onText: { fontFamily: Fonts.bodySemiBold, fontSize: 12, color: '#3BD16F' },
  section: { fontFamily: Fonts.black, fontSize: 10.5, letterSpacing: 1, color: V2.dim, marginTop: 4, paddingHorizontal: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: V2.line,
    backgroundColor: V2.card,
  },
  tag: { fontFamily: Fonts.bodyBold, fontSize: 11.5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  tagOk: { color: '#3BD16F', backgroundColor: 'rgba(59,209,111,0.12)' },
  tagMid: { color: V2.gold, backgroundColor: 'rgba(255,209,102,0.12)' },
  tagNo: { color: V2.afterglow, backgroundColor: 'rgba(255,95,162,0.12)' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 4, paddingHorizontal: 2 },
  privacyText: { flex: 1, fontFamily: Fonts.body, fontSize: 11.5, lineHeight: 16, color: V2.dim },
});
