import Svg, { Circle, Path } from 'react-native-svg';

// The four map buttons, converted 1:1 from philoi-v2-redesign/icons/map-*.svg (paths copied, not
// redrawn). `currentColor` in the outline files becomes the `color` prop; the "on" files keep their
// fixed Philoi accent (#ff7a3d) and white eyes.

const ACCENT = '#ff7a3d';
const ARROW = 'M20.2 3.8 3.9 10.6c-.7.3-.6 1.3.1 1.5l6.4 1.5 1.5 6.4c.2.7 1.2.8 1.5.1L20.2 3.8Z';
const GHOST = 'M5 20.5V10a7 7 0 0 1 14 0v10.5l-2.35-1.6-2.3 1.6-2.35-1.6-2.35 1.6-2.3-1.6L5 20.5Z';

type P = { size?: number; color?: string };

/** map-recenter.svg — outline arrow: the map has been panned away from you. */
export function MapRecenterIcon({ size = 24, color = '#000' }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d={ARROW} />
    </Svg>
  );
}

/** map-recenter-active.svg — filled accent arrow: the map is following you. */
export function MapRecenterActiveIcon({ size = 24 }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={ARROW} fill={ACCENT} stroke={ACCENT} strokeWidth={1.9} strokeLinejoin="round" />
    </Svg>
  );
}

/** map-ghost.svg — ghost outline: you are visible. */
export function MapGhostIcon({ size = 24, color = '#000' }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <Path d={GHOST} />
      <Circle cx={9.6} cy={10.4} r={1.1} fill={color} stroke="none" />
      <Circle cx={14.4} cy={10.4} r={1.1} fill={color} stroke="none" />
    </Svg>
  );
}

/** map-ghost-on.svg — filled accent ghost with white eyes: you are hidden. */
export function MapGhostOnIcon({ size = 24 }: P) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d={GHOST} fill={ACCENT} stroke={ACCENT} strokeWidth={1.9} strokeLinejoin="round" />
      <Circle cx={9.6} cy={10.4} r={1.25} fill="#ffffff" />
      <Circle cx={14.4} cy={10.4} r={1.25} fill="#ffffff" />
    </Svg>
  );
}
