import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Colors, Fonts, Radius } from '@/constants/theme';
import { brandColorFor, initialsFor, inkOn } from '@/lib/api/branding';
import { roomTimeAgo } from '@/lib/api/rooms';

// ONE VISUAL LANGUAGE FOR THE THREE GROUP KINDS (spec 27 §1). Wherever a Circle, a Room and a
// Campfire appear together (Search, a Circle's Rooms tab, browse lists) they read differently at a
// glance, and always the same way:
//
//   · Circle   — WHO. Purple, a rounded-square logo. "412 members · 38 posts this week". Join / Joined ✓.
//   · Room     — WHERE / WHEN, live. A green live dot + "N locked in", or "Quiet: last session 2h ago".
//                NEVER a member count. Lock in here / Enter.
//   · Campfire — accountability. An ember flame tile. Ask to join.
//
// The glyphs are app icons, never emoji. An emoji the owner picked for their circle or room is
// user content and is drawn as their logo; that is the only emoji here.

export const CIRCLE_PURPLE = Colors.legend;
export const CIRCLE_PURPLE_BG = 'rgba(185,139,255,0.14)';
/** The Discover kit's live green, so a "locked in" count reads the same on every surface. */
export const LIVE_GREEN = '#39D98A';
export const CAMPFIRE_EMBER = Colors.navEmber;
export const CAMPFIRE_EMBER_BG = 'rgba(255,122,47,0.14)';

// ── Circle ──────────────────────────────────────────────────────────────────────────────────────

/** The Circle's rounded-square logo: their uploaded logo, else their emoji, else initials. Purple ring. */
export function CircleLogo({
  id,
  name,
  emoji,
  logoUrl,
  brandColor,
  size = 40,
  ring = true,
}: {
  id: string;
  name: string;
  emoji?: string | null;
  logoUrl?: string | null;
  brandColor?: string | null;
  size?: number;
  ring?: boolean;
}) {
  const radius = Math.round(size * 0.3);
  const bg = logoUrl || emoji ? CIRCLE_PURPLE_BG : brandColorFor(id, brandColor);
  return (
    <View
      style={[
        styles.logo,
        { width: size, height: size, borderRadius: radius, backgroundColor: bg },
        ring && { borderWidth: size >= 48 ? 3 : 1.5, borderColor: CIRCLE_PURPLE },
      ]}
      accessible={false}>
      {logoUrl ? (
        <Image source={{ uri: logoUrl }} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
      ) : emoji ? (
        <Text style={{ fontSize: size * 0.48 }}>{emoji}</Text>
      ) : (
        <Text style={[styles.initials, { fontSize: size * 0.34, color: inkOn(bg) }]} numberOfLines={1}>
          {initialsFor(name)}
        </Text>
      )}
    </View>
  );
}

/** "412 members · 38 posts this week" — a Circle's one stat line. */
export function circleStatLine(memberCount: number, postsThisWeek?: number | null): string {
  const members = `${memberCount.toLocaleString()} ${memberCount === 1 ? 'member' : 'members'}`;
  if (postsThisWeek && postsThisWeek > 0) return `${members} · ${postsThisWeek} ${postsThisWeek === 1 ? 'post' : 'posts'} this week`;
  return members;
}

// ── Room ────────────────────────────────────────────────────────────────────────────────────────

/** A Room's tile: its emoji (owner-chosen) or the timer glyph, on the panel colour. */
export function RoomTile({ emoji, size = 36, live = false }: { emoji?: string | null; size?: number; live?: boolean }) {
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: Math.round(size * 0.3) }]} accessible={false}>
      {emoji ? <Text style={{ fontSize: size * 0.46 }}>{emoji}</Text> : <Icon name="timer" size={size * 0.5} color={Colors.ink} />}
      {live ? <View style={styles.tileLive} /> : null}
    </View>
  );
}

export function LiveDot({ size = 7, color = LIVE_GREEN }: { size?: number; color?: string }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

/**
 * A Room's live state. It ALWAYS shows one, and never a member count:
 *   "● 9 locked in" · "Quiet: last session 2h ago" · "Quiet right now".
 */
export function roomLiveText(lockedIn: number, lastActiveAt?: string | null): { live: boolean; text: string } {
  if (lockedIn > 0) return { live: true, text: `${lockedIn} locked in` };
  if (lastActiveAt) {
    const ago = roomTimeAgo(lastActiveAt);
    return { live: false, text: ago === 'now' ? 'Quiet: last session just now' : `Quiet: last session ${/^\d/.test(ago) ? `${ago} ago` : ago}` };
  }
  return { live: false, text: 'Quiet right now' };
}

export function RoomLiveLine({
  lockedIn,
  lastActiveAt,
  tail,
  size = 12,
}: {
  lockedIn: number;
  lastActiveAt?: string | null;
  /** Anything after the live state: " · KP322", " · Davis Centre". */
  tail?: string | null;
  size?: number;
}) {
  const s = roomLiveText(lockedIn, lastActiveAt);
  return (
    <View style={styles.liveLine}>
      {s.live ? <LiveDot /> : null}
      <Text style={[styles.liveText, { fontSize: size }]} numberOfLines={1}>
        <Text style={s.live ? styles.liveOn : styles.liveOff}>{s.text}</Text>
        {tail ? <Text style={styles.liveOff}>{` · ${tail}`}</Text> : null}
      </Text>
    </View>
  );
}

// ── Campfire ────────────────────────────────────────────────────────────────────────────────────

/** A Campfire's tile: always the ember flame (its own emoji, if any, rides beside the name instead). */
export function CampfireTile({ size = 36 }: { size?: number }) {
  return (
    <View style={[styles.tile, styles.campfireTile, { width: size, height: size, borderRadius: Math.round(size * 0.3) }]} accessible={false}>
      <Icon name="campfire" size={size * 0.52} color={CAMPFIRE_EMBER} />
    </View>
  );
}

// ── the one action per row ──────────────────────────────────────────────────────────────────────

/** A compact row action. `primary` is the ember call to action; `done` is the quiet "Joined ✓" state. */
export function KindPill({
  label,
  onPress,
  tone = 'primary',
  busy = false,
  disabled = false,
  accessibilityLabel,
  style,
}: {
  label: string;
  onPress?: () => void;
  tone?: 'primary' | 'quiet' | 'done';
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || busy || tone === 'done' || !onPress;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.pill,
        tone === 'primary' ? styles.pillPrimary : styles.pillQuiet,
        pressed && styles.pressed,
        disabled && styles.pillOff,
        style,
      ]}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      accessibilityLabel={accessibilityLabel ?? label}>
      {busy ? (
        <ActivityIndicator size="small" color={tone === 'primary' ? Colors.onEmber : Colors.ink} />
      ) : (
        <Text style={[styles.pillText, tone === 'primary' ? styles.pillTextPrimary : tone === 'done' ? styles.pillTextDone : null]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  logo: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initials: { fontFamily: Fonts.black },
  tile: { alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.spacePanel2 },
  tileLive: {
    position: 'absolute',
    right: -2,
    top: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: LIVE_GREEN,
    borderWidth: 2,
    borderColor: Colors.spaceBg,
  },
  campfireTile: { backgroundColor: CAMPFIRE_EMBER_BG },
  liveLine: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  liveText: { flexShrink: 1, fontFamily: Fonts.bodySemiBold },
  liveOn: { color: LIVE_GREEN },
  liveOff: { color: Colors.spaceDim },
  pill: {
    minWidth: 64,
    height: 32,
    paddingHorizontal: 14,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillPrimary: { backgroundColor: Colors.navEmber },
  pillQuiet: { backgroundColor: Colors.spacePanel2, borderWidth: 1, borderColor: Colors.spaceLine },
  pillOff: { opacity: 0.5 },
  pillText: { fontFamily: Fonts.bodyBold, fontSize: 12.5, color: Colors.ink },
  pillTextPrimary: { color: Colors.onEmber },
  pillTextDone: { color: Colors.muted },
  pressed: { opacity: 0.75 },
});
