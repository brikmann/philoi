import { PROVIDER_GOOGLE, type MapStyleElement } from 'react-native-maps';

// THE BASEMAP (spec 21 §A + Noah's overrides). Google on BOTH platforms, through this one constant:
// (b) Apple Maps on iOS would be `PROVIDER_DEFAULT` here, and Apple can't take a custom style.
export const MAP_PROVIDER = PROVIDER_GOOGLE;

// Google's own POI labels and business pins are hidden (our venues are the only pins), street names
// stay. LIGHT Snap-style is the default: cream land, white streets, yellow arterials, green parks,
// blue water. The dark style is the spec's "optional dark styling": ready, not switched on.

const HIDE_POI: MapStyleElement[] = [
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }] },
  { featureType: 'transit', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
];

export const LIGHT_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#f6f1e4' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#6b6457' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#fbf8f0' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#d9cfb8' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#efe8d6' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#f2ecdb' }] },
  ...HIDE_POI,
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#bfe3a6' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#e6dcc6' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#fff3c4' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#ffd86b' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#f2c14e' }] },
  { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#7a6330' }] },
  { featureType: 'road.local', elementType: 'labels.text.fill', stylers: [{ color: '#8a8272' }] },
  { featureType: 'transit.line', elementType: 'geometry', stylers: [{ color: '#e2d8c2' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#9fd3f5' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#4f86a8' }] },
];

export const DARK_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#1b1830' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7d74a8' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#120f22' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#2c2747' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#23203a' }] },
  ...HIDE_POI,
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#1d3a2d' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#38325a' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#2c2747' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#4a3f73' }] },
  { featureType: 'transit.line', elementType: 'geometry', stylers: [{ color: '#2c2747' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#14223a' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#4b5d86' }] },
];

export type MapTheme = 'light' | 'dark';
/** THE style switch. 'light' ships; 'dark' is ready but not on. */
export const MAP_THEME = 'light' as MapTheme;
export const MAP_STYLE: MapStyleElement[] = MAP_THEME === 'dark' ? DARK_MAP_STYLE : LIGHT_MAP_STYLE;

/** Chrome over the map follows the basemap: white @90% on light, the dark card on dark. */
export const MAP_CHROME =
  MAP_THEME === 'dark'
    ? { bg: 'rgba(24,20,36,0.82)', border: 'rgba(255,255,255,0.10)', ink: '#f4f1ff', dim: '#9b95b3', chipOn: '#ffffff', chipOnInk: '#111111' }
    : { bg: 'rgba(255,255,255,0.90)', border: 'rgba(17,12,32,0.10)', ink: '#1a1426', dim: '#6b6480', chipOn: '#1a1426', chipOnInk: '#ffffff' };
