import { MapScreenV2 } from '@/components/v2/map/map-screen';

// The v2 Map tab (P1 · 05 places + 06 friends). Only reachable when UI_V2 adds the tab to the bar
// ((tabs)/_layout.tsx, 01); with the flag off nothing links here.
export default function MapScreen() {
  return <MapScreenV2 />;
}
