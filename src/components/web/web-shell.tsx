import type { ReactNode } from 'react';

// Native: nothing to frame; the app is the whole screen. The web build swaps in web-shell.web.tsx,
// which centres the app in a phone-width column on desktop.
export function WebShell({ children }: { children: ReactNode }) {
  return children;
}
