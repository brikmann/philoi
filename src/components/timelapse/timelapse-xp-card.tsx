import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, G, Path, RadialGradient, Stop } from 'react-native-svg';

import { Icon } from '@/components/ui/icon';
import { Fonts } from '@/constants/theme';
import type { FlameRamp } from '@/lib/economy/flame-ramp';

// 22_FIX §C · the lock-in card over a timelapse (TIMELAPSE_XP_MOCK.html, phones 1–2):
// ● LOCKED IN · the label · the time · the orange XP pill · the place · philoi.app/{handle}, and on
// the end frame the pill's pop and the flame rays turning behind the card.
//
// This is the RN twin of the card the encoders draw natively on every frame
// (modules/timelapse-encoder, OverlayPainter). Sizes are the mock's, in units of s = frame width /
// 300 — keep all three in step. Used two ways: the in-app preview (over the clean clip, values from
// frames.ts overlayAt at the player's current time) and the Story sticker (static, final values).
// No rank anywhere on it.

export type XpCardInk = 'light' | 'dark' | 'flame';

export type XpCardProps = {
  /** Frame width / 300. */
  s: number;
  ink: XpCardInk;
  ramp: FlameRamp;
  label: string;
  time: string;
  /** Null hides the pill. */
  xp: number | null;
  place: string | null;
  handle: string | null;
  /** The pill's scale (1 = rest). */
  pop?: number;
  /** Rays rotation in degrees; null = off. */
  rays?: number | null;
};

const LIVE = '#35D07F';
const PILL = '#FF7A3D';
const TWILIGHT = '#140E22';

/** The ray disc's radius in s units: the mock's mask fades out at 62% of a 300-wide square's corner. */
const RAYS_R = (300 * 0.62 * Math.SQRT2) / 2;

export function XpCard(p: XpCardProps) {
  const { s } = p;
  const dark = p.ink === 'dark';
  const ink = dark ? TWILIGHT : '#FFFFFF';
  const sub = dark ? 'rgba(20,14,34,0.72)' : 'rgba(255,255,255,0.8)';
  const shadow = dark ? null : styles.shadow;
  return (
    <View style={styles.wrap} pointerEvents="none">
      <View>
        {p.rays != null ? <Rays s={s} deg={p.rays} color={p.ramp.mid} /> : null}
        <View
          style={[
            styles.card,
            {
              minWidth: 200 * s,
              paddingTop: 12 * s,
              paddingBottom: 13 * s,
              paddingHorizontal: 16 * s,
              borderRadius: 20 * s,
              borderWidth: Math.max(StyleSheet.hairlineWidth, s),
              backgroundColor: dark ? 'rgba(255,255,255,0.6)' : 'rgba(20,14,34,0.38)',
              borderColor: dark ? 'rgba(20,14,34,0.14)' : 'rgba(255,255,255,0.18)',
            },
          ]}>
          <View style={[styles.row, { gap: 6 * s, height: 9.5 * s * 1.45 }]}>
            <View style={{ width: 6 * s, height: 6 * s, borderRadius: 3 * s, backgroundColor: LIVE }} />
            <Text
              style={{
                fontFamily: Fonts.bodyExtraBold,
                fontSize: 9.5 * s,
                letterSpacing: 9.5 * s * 0.14,
                color: dark ? 'rgba(20,14,34,0.72)' : 'rgba(255,255,255,0.75)',
              }}>
              LOCKED IN
            </Text>
          </View>
          <Text
            numberOfLines={1}
            style={[shadow, { marginTop: 3 * s, fontFamily: Fonts.bodyBold, fontSize: 12 * s, lineHeight: 12 * s * 1.45, color: ink }]}>
            {p.label}
          </Text>
          <Text
            numberOfLines={1}
            style={[
              shadow,
              {
                marginTop: 2 * s,
                fontFamily: Fonts.black,
                fontSize: 38 * s,
                lineHeight: 38 * s * 1.05,
                letterSpacing: -38 * s * 0.02,
                fontVariant: ['tabular-nums'],
                color: p.ink === 'flame' ? p.ramp.mid : ink,
              },
            ]}>
            {p.time}
          </Text>
          {p.xp != null ? (
            <View
              style={[
                styles.row,
                styles.pill,
                {
                  marginTop: 7 * s,
                  gap: 5 * s,
                  paddingVertical: 5 * s,
                  paddingHorizontal: 11 * s,
                  borderRadius: 12 * s,
                  transform: [{ scale: p.pop ?? 1 }],
                },
              ]}
              accessibilityLabel={`${p.xp} XP`}>
              <Icon name="bolt" size={13 * s} color="#FFFFFF" />
              <Text style={{ fontFamily: Fonts.black, fontSize: 15 * s, color: '#FFFFFF', fontVariant: ['tabular-nums'] }}>
                +{p.xp.toLocaleString()} XP
              </Text>
            </View>
          ) : null}
          {p.place ? (
            <View style={[styles.row, { marginTop: 7 * s, gap: 4 * s }]}>
              <Icon name="pin" size={10 * s} color={sub} />
              <Text numberOfLines={1} style={{ fontFamily: Fonts.bodyBold, fontSize: 10.5 * s, color: sub }}>
                {p.place}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      {p.handle ? (
        <Text
          numberOfLines={1}
          style={[
            shadow,
            {
              marginTop: 6 * s,
              fontFamily: Fonts.bodyBold,
              fontSize: 10.5 * s,
              color: dark ? 'rgba(20,14,34,0.72)' : 'rgba(255,255,255,0.82)',
            },
          ]}>
          philoi.app/{p.handle}
        </Text>
      ) : null}
    </View>
  );
}

/** 18 wedges of 6° every 20°, the flame accent fading out from the centre, turned by `deg`. */
function Rays({ s, deg, color }: { s: number; deg: number; color: string }) {
  const r = RAYS_R * s;
  const size = r * 2;
  let d = '';
  for (let a = 0; a < 360; a += 20) {
    const a0 = ((a - 90) * Math.PI) / 180;
    const a1 = ((a - 84) * Math.PI) / 180;
    d += `M${r},${r}L${r + r * Math.cos(a0)},${r + r * Math.sin(a0)}A${r},${r} 0 0 1 ${r + r * Math.cos(a1)},${r + r * Math.sin(a1)}Z`;
  }
  return (
    <View pointerEvents="none" style={[styles.rays, { width: size, height: size, marginLeft: -r, marginTop: -r }]}>
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id="tl-rays" cx={r} cy={r} r={r} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={color} stopOpacity={0.35} />
            <Stop offset="0.29" stopColor={color} stopOpacity={0.35} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <G rotation={deg} origin={`${r}, ${r}`}>
          <Path d={d} fill="url(#tl-rays)" />
        </G>
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', backgroundColor: 'transparent' },
  card: { alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  pill: {
    backgroundColor: PILL,
    shadowColor: PILL,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  shadow: { textShadowColor: 'rgba(0,0,0,0.38)', textShadowOffset: { width: 0, height: 1.5 }, textShadowRadius: 4 },
  rays: { position: 'absolute', left: '50%', top: '50%' },
});
