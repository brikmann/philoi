import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

// The story sticker's opt-in flexes (mock 279 panel 2). Local prefs, not profile columns: they only
// ever shape an image this device renders, and a migration would be paying the ledger's
// coordination cost for three booleans nobody else reads.
//
// FIX-K retired the backdrop choice and the rank flex. Older builds stored `backdrop` and
// `showRank` under the same key; the loader simply never reads them, so no migration is needed.

export type StickerPrefs = {
  showStreak: boolean;
  showCampus: boolean;
  /** Gym only — the exercise list with PR flags. Ignored for any other session. */
  showExercises: boolean;
};

/** Every flex OFF by default — momentum, not a flex. The people who earned one switch it on. */
export const DEFAULT_STICKER_PREFS: StickerPrefs = {
  showStreak: false,
  showCampus: false,
  showExercises: false,
};

const KEY = 'philoi.storySticker.prefs.v1';

async function loadStickerPrefs(): Promise<StickerPrefs> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return DEFAULT_STICKER_PREFS;
    const parsed = JSON.parse(raw) as Partial<StickerPrefs>;
    return {
      showStreak: parsed.showStreak === true,
      showCampus: parsed.showCampus === true,
      showExercises: parsed.showExercises === true,
    };
  } catch {
    return DEFAULT_STICKER_PREFS;
  }
}

export function useStickerPrefs(): [StickerPrefs, (patch: Partial<StickerPrefs>) => void] {
  const [prefs, setPrefs] = useState<StickerPrefs>(DEFAULT_STICKER_PREFS);

  useEffect(() => {
    let cancelled = false;
    void loadStickerPrefs().then((p) => {
      if (!cancelled) setPrefs(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback((patch: Partial<StickerPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  return [prefs, update];
}

// ── SHARE-1 · the last ink per overlay template ─────────────────────────────────────────────────
//
// "Remember their last choice per template." Only the ink is remembered. The Location toggle is
// deliberately NOT stored anywhere: it starts off on every share, and turning it on is a fresh,
// deliberate act each time (SHARE-1 §4b).

export type OverlayInk = 'light' | 'dark' | 'flame';

const INK_KEY = 'philoi.shareOverlay.ink.v1';

function isInk(v: unknown): v is OverlayInk {
  return v === 'light' || v === 'dark' || v === 'flame';
}

/** `inks[template]` is the last ink chosen for that template (undefined = never chosen). */
export function useOverlayInkPrefs(): [Partial<Record<string, OverlayInk>>, (template: string, ink: OverlayInk) => void] {
  const [inks, setInks] = useState<Partial<Record<string, OverlayInk>>>({});

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(INK_KEY)
      .then((raw) => {
        if (cancelled || !raw) return;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const clean: Partial<Record<string, OverlayInk>> = {};
        for (const [k, v] of Object.entries(parsed ?? {})) if (isInk(v)) clean[k] = v;
        setInks((prev) => ({ ...clean, ...prev }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const remember = useCallback((template: string, ink: OverlayInk) => {
    setInks((prev) => {
      const next = { ...prev, [template]: ink };
      AsyncStorage.setItem(INK_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  return [inks, remember];
}
