import { Tabs } from 'expo-router';

import { UI_V2 } from '@/constants/feature-flags';
import { AutoCheckInHost } from '@/lib/location/auto-checkin-host';

// THE BOTTOM BAR (mock 331, connection-first): Home · Discover · 🔥 Lock In (raised center) · Chat · You.
// Connection is the chrome; ranking is something you choose to walk into, never implied by the bar.
// The drawer behind the top-right ☰ keeps everything else (components/nav/app-drawer.tsx).
//
// The bar itself is NOT drawn here any more (ui_pass2 §2): components/nav/global-footer.tsx mounts it
// once under the root navigator, so the same bar shows on drawer screens too. `tabBar` returns null.
//
// Discover is the `social` route (the Agora feed) — the file keeps its name because campfire "posts"
// buttons and installed builds deep-link /social?channel=…. Chat is the conversation hub that used
// to be the Social tab's second pane.
//
// Leaderboards and Challenges stay IN this group, off the bar (the footer only draws the five slots it
// names): pushes and every server-written route deep-link to /(tabs)/leaderboards and
// /(tabs)/challenges, and moving the files would break all of them. The board is reached from
// You → Standings; Challenges from the drawer.

// v4 shell (UI_V2, spec 21 §E — Instagram-style): Home · Map · [Lock in] · Messages · Profile, drawn
// by the same footer as a FLOATING pill (components/v2/shell/floating-tab-bar.tsx); every main screen
// carries ShellTopBar (＋ Post · title · bell). Home = `index`, Map = `map`, Lock in = `lock-in`,
// Messages = `chat`, Profile = `profile`. No route was renamed or removed:
//   · `board` (+ the `leaderboards` redirect) is off the bar — opened from Profile and from Lock in;
//   · `social` (Discover / search board) is opened from Home's search button;
//   · `lockin`, `leaderboards` and `challenges` stay registered so every old deep link still resolves.

export default function TabsLayout() {
  return (
    <>
      {/* Spec 21 B: foreground auto check-in + live-location posting on every screen (ref-counted with the Map). */}
      {UI_V2 ? <AutoCheckInHost /> : null}
    <Tabs
      tabBar={() => null}
      screenOptions={{
        headerShown: false,
        // THE BIG ONE for freezeOnBlur (see enableFreeze() in ../_layout.tsx). Every tab stays
        // mounted for the life of the app; blurred tabs stop rendering until they're looked at again.
        freezeOnBlur: true,
        // Transparent so the root <ScreenBackground> shows through — without a colour here the
        // scene falls back to react-navigation's default WHITE.
        sceneStyle: { backgroundColor: 'transparent' },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="social" options={{ title: UI_V2 ? 'Search' : 'Discover' }} />
      <Tabs.Screen name="lock-in" options={{ title: UI_V2 ? 'Lock in' : 'Lock In' }} />
      {/* Old addresses, kept so installed builds and server-written routes still land (redirect files). */}
      <Tabs.Screen name="lockin" options={{ href: null }} />
      <Tabs.Screen name="leaderboards" options={{ href: null }} />
      <Tabs.Screen name="chat" options={{ title: UI_V2 ? 'Messages' : 'Chat' }} />
      <Tabs.Screen name="profile" options={{ title: UI_V2 ? 'Profile' : 'You' }} />
      <Tabs.Screen name="board" options={{ title: UI_V2 ? 'Board' : 'Standings', href: null }} />
      <Tabs.Screen name="challenges" options={{ title: 'Challenges', href: null }} />
      {/* The Map is a real tab under UI_V2 (v4 shell). With the flag off the v1 bar never draws it. */}
      <Tabs.Screen name="map" options={UI_V2 ? { title: 'Map' } : { title: 'Map', href: null }} />
    </Tabs>
    </>
  );
}
