// CUSTOM APP ICON — one of the four Philoi+ cosmetics (launch FIX-J).
//
// The switch is native: iOS setAlternateIconName / Android activity-alias, via the
// expo-alternate-app-icons module (config plugin in app.config.ts declares the variants and bundles
// the art from assets/images/app-icons/). It rides a native build — on a binary built before the
// package was added, `requireOptionalNativeModule` returns null, `appIconSupported()` is false, and
// the Locker shows the tiles as a preview only.
//
// We reach the native module directly rather than importing the package's JS: the JS entry calls
// requireNativeModule (which THROWS without the native side), and this module must load safely on
// every installed binary.
//
// Device-scoped by nature: the home-screen icon belongs to this install, so the choice lives on the
// phone (the OS remembers it across launches), not on the profile. Philoi+ gates choosing one; a
// lapsed member keeps whatever icon is on their phone until they change it — the OS owns it.

import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

type AlternateIconsModule = {
  supportsAlternateIcons: boolean;
  setAlternateAppIcon(name: string | null): Promise<string | null>;
  getAppIconName(): string | null;
};

const native = Platform.OS === 'web' ? null : requireOptionalNativeModule<AlternateIconsModule>('ExpoAlternateAppIcons');

export type AppIconKey = 'default' | 'cosmic' | 'volt' | 'toxic' | 'moonlight';

export type AppIconOption = {
  key: AppIconKey;
  name: string;
  /** Flame ramp for the in-app preview tile: tip → base, matching the bundled art. */
  top: string;
  bottom: string;
  /** Free (the stock icon) or Philoi+. */
  plus: boolean;
};

/** Keys match the plugin entries in app.config.ts (the plugin PascalCases them natively; setAppIcon
 *  does the same). Order = Locker grid order. */
export const APP_ICONS: AppIconOption[] = [
  { key: 'default', name: 'Ember', top: '#F7BC5E', bottom: '#EC8A35', plus: false },
  { key: 'cosmic', name: 'Cosmic', top: '#D9A6FF', bottom: '#7B2FF7', plus: true },
  { key: 'volt', name: 'Volt', top: '#9BF6FF', bottom: '#009ED8', plus: true },
  { key: 'toxic', name: 'Toxic', top: '#D4F76A', bottom: '#2FB34A', plus: true },
  { key: 'moonlight', name: 'Moonlight', top: '#FFFFFF', bottom: '#B9AED8', plus: true },
];

/** True only on a binary that carries the native module AND a device that allows alternates. */
export function appIconSupported(): boolean {
  return Boolean(native?.supportsAlternateIcons);
}

export function currentAppIcon(): AppIconKey {
  if (!native) return 'default';
  try {
    const name = native.getAppIconName()?.toLowerCase() ?? null;
    return (APP_ICONS.find((i) => i.key === name)?.key ?? 'default') as AppIconKey;
  } catch {
    return 'default';
  }
}

/**
 * Switch the home-screen icon. Resolves to the key now active. iOS shows its own system alert;
 * Android may restart the activity. Throws when the binary can't switch (caller shows "next build").
 */
export async function setAppIcon(key: AppIconKey): Promise<AppIconKey> {
  if (!native || !native.supportsAlternateIcons) {
    throw new Error('Custom app icons arrive with the next app update.');
  }
  // The plugin registers names PascalCased (iOS asset "Cosmic", Android alias ".MainActivityCosmic")
  // and the native setter takes them verbatim.
  await native.setAlternateAppIcon(key === 'default' ? null : key.charAt(0).toUpperCase() + key.slice(1));
  return currentAppIcon();
}
