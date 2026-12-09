import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { View } from 'react-native';

// Cloudflare Turnstile for the web front door (WEB-2 §4: bot protection on sign-up, sign-in and
// reset). Imported by web files only.
//
// Off until EXPO_PUBLIC_TURNSTILE_SITE_KEY is set: with no key there is no widget and no token, and
// the auth calls go without one. Turn on Supabase Auth → Bot protection (Turnstile) only AFTER the
// key is in the build — with protection on and no widget, every sign-in and sign-up is refused.
//
// The token is single use: callers reset() after each auth call, pass or fail.

export const TURNSTILE_SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY ?? '';
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  const w = window as unknown as { turnstile?: TurnstileApi };
  if (w.turnstile) return Promise.resolve(w.turnstile);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.onload = () => (w.turnstile ? resolve(w.turnstile) : reject(new Error('turnstile missing')));
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error('turnstile failed to load'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

export function useTurnstile() {
  const enabled = TURNSTILE_SITE_KEY.length > 0;
  const [token, setToken] = useState<string | null>(null);
  const widgetId = useRef<string | null>(null);
  const domId = `ts-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    loadScript()
      .then((api) => {
        const el = document.getElementById(domId);
        if (cancelled || !el || widgetId.current) return;
        widgetId.current = api.render(el, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: 'dark',
          size: 'flexible',
          callback: (t: string) => setToken(t),
          'expired-callback': () => setToken(null),
          'error-callback': () => setToken(null),
        });
      })
      .catch(() => setToken(null));
    return () => {
      cancelled = true;
      const w = window as unknown as { turnstile?: TurnstileApi };
      if (widgetId.current && w.turnstile) w.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [enabled, domId]);

  const reset = useCallback(() => {
    setToken(null);
    const w = window as unknown as { turnstile?: TurnstileApi };
    if (widgetId.current && w.turnstile) w.turnstile.reset(widgetId.current);
  }, []);

  const element = enabled ? <View nativeID={domId} style={{ minHeight: 65 }} /> : null;
  return { enabled, token, reset, element };
}
