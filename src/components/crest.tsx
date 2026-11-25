import Svg, { Defs, Ellipse, G, LinearGradient, Path, Stop } from 'react-native-svg';

// ── CAMPUS CREST (PHILOI_v2_DIRECTION §8) ──
//
// A universal, recolourable coat of arms: a laurel wreath hugging a shield with a star. One
// component for every school — only the two brand colours change (pulled by the campus-lore API).
// Generic heraldry so we never have to draw each mascot; it also nods to Philoi's Greek roots and
// puns on "Laurier". Geometry is authored in a 120×120 box and scales from the `size` prop.

type CrestProps = {
  /** School primary brand colour (e.g. Laurier purple). Fills the shield. */
  primary: string;
  /** School secondary brand colour (e.g. Laurier gold). Fills the laurel, star and shield rim. */
  secondary: string;
  /** Rendered side length in px. */
  size?: number;
};

// Mix a hex colour toward white (amt > 0) or black (amt < 0). Pure JS so the crest recolours at
// runtime from any two hex values without a colour-math dependency.
function shade(hex: string, amt: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 0xff;
  const g = (num >> 8) & 0xff;
  const b = num & 0xff;
  const t = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  const mix = (c: number) => Math.round((t - c) * p + c);
  const to2 = (c: number) => mix(c).toString(16).padStart(2, '0');
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

// Laurel leaves (left side); the right side is mirrored at render. [cx, cy, rx, ry, rotationDeg]
const LAUREL: [number, number, number, number, number][] = [
  [34, 96, 3.4, 6.6, 38],
  [27, 84, 3.4, 6.8, 26],
  [23, 70, 3.4, 7, 12],
  [22, 55, 3.4, 7, -2],
  [25, 40, 3.2, 6.6, -16],
  [32, 28, 3, 6, -30],
];

const SHIELD = 'M60 24 L88 33 V58 C88 80 75 93 60 100 C45 93 32 80 32 58 V33 Z';
const STAR = 'M60 44 l4.2 8.5 9.4 1.4-6.8 6.6 1.6 9.3L60 75l-8 4.3 1.6-9.3-6.8-6.6 9.4-1.4z';

export function Crest({ primary, secondary, size = 140 }: CrestProps) {
  const shieldLight = shade(primary, 0.28);
  const shieldDark = shade(primary, -0.35);
  const goldLight = shade(secondary, 0.4);
  const goldDark = shade(secondary, -0.12);

  return (
    <Svg width={size} height={size} viewBox="0 0 120 120">
      <Defs>
        <LinearGradient id="crestShield" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={shieldLight} />
          <Stop offset="1" stopColor={shieldDark} />
        </LinearGradient>
        <LinearGradient id="crestGold" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={goldLight} />
          <Stop offset="1" stopColor={goldDark} />
        </LinearGradient>
      </Defs>

      {/* laurel — left then mirrored right */}
      <G fill="url(#crestGold)">
        {LAUREL.map(([cx, cy, rx, ry, rot], i) => (
          <Ellipse key={`l${i}`} cx={cx} cy={cy} rx={rx} ry={ry} rotation={rot} originX={cx} originY={cy} />
        ))}
        {LAUREL.map(([cx, cy, rx, ry, rot], i) => {
          const mx = 120 - cx;
          return <Ellipse key={`r${i}`} cx={mx} cy={cy} rx={rx} ry={ry} rotation={-rot} originX={mx} originY={cy} />;
        })}
      </G>

      {/* shield + rim */}
      <Path d={SHIELD} fill="url(#crestShield)" stroke="url(#crestGold)" strokeWidth={3.2} />
      {/* star */}
      <Path d={STAR} fill="url(#crestGold)" />
    </Svg>
  );
}
