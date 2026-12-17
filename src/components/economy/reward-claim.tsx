import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { View } from 'react-native';

import { fireLightTap, fireXpTick } from '@/lib/reward-feedback';

// ══════════════════════════════════════════════════════════════════════════════════════════════
// CLAIMING A SETTLEMENT'S XP — one row, one tap.
//
// 🔒 PRESENTATION ONLY. NOTHING HERE GRANTS ANYTHING. grant_reward paid at settlement, usually
// while the app was shut; "claiming" here acknowledges what already landed. A claim that awarded on
// tap would pay twice for one settlement, which is the bug the settlement watcher's header exists to
// warn about.
// ══════════════════════════════════════════════════════════════════════════════════════════════

/**
 * When to take the geometry again, after the reveal's entrance has finished moving.
 *
 * The reveals build in with a back-eased scale, which is a transform on the very box the hero sits
 * in. `measureInWindow` reports the view where it IS, so a single measurement on the first frame
 * captures the hero mid-build and aims the ray anchor a few points off. Measuring twice — once
 * immediately, once nothing is moving — keeps it true.
 */
const SETTLED_REMEASURE_MS = 560;

/** What a settlement can pay that a row hands back. XP ticks in place; it has no flight. */
export type RewardClaimKind = 'xp';

/** How long an XP claim is left standing before a reveal with nothing else left closes itself. */
const XP_SETTLE_MS = 780;

type Point = { x: number; y: number };

type RewardClaimOptions = {
  /** XP the settlement paid. 0 leaves nothing to claim. */
  xp?: number;
  /** Run when the XP row is claimed — a screen with a bar hangs its fill off this. */
  onXpClaimed?: () => void;
  /** Close the reveal. Called after the last claim has settled. */
  onDone: () => void;
};

/**
 * Drives per-row claiming and hands back what the reveals need to draw it, plus the hero geometry
 * the full-bleed rays anchor on.
 */
export function useRewardClaim({ xp = 0, onXpClaimed, onDone }: RewardClaimOptions) {
  const rootRef = useRef<View>(null);
  const originRef = useRef<View>(null);

  const kinds = useMemo<RewardClaimKind[]>(() => (xp > 0 ? ['xp'] : []), [xp]);

  const [claimed, setClaimed] = useState<Partial<Record<RewardClaimKind, boolean>>>({});
  const [geo, setGeo] = useState<{ from: Point; root: Point } | null>(null);

  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // `claim` fires from row taps and the footer; reading state in there would read a stale closure.
  // State is what renders; these refs are what decides. Mirrored in effects, never during render.
  const claimedRef = useRef(claimed);
  const kindsRef = useRef(kinds);
  useEffect(() => {
    kindsRef.current = kinds;
  }, [kinds]);

  // `onDone` and `onXpClaimed` are inline arrows at the call sites — held in refs so the settle
  // timer does not have to be torn down each time the parent re-renders.
  const doneRef = useRef(onDone);
  const onXpRef = useRef(onXpClaimed);
  useEffect(() => {
    doneRef.current = onDone;
    onXpRef.current = onXpClaimed;
  }, [onDone, onXpClaimed]);

  useEffect(
    () => () => {
      for (const t of timers.current) clearTimeout(t);
    },
    []
  );

  // Measured in window coordinates and rebased onto the root: where the hero sits (the rays' anchor)
  // and where the root sits (so the full-bleed rays can escape the safe-area wrappers).
  const measure = useCallback(() => {
    rootRef.current?.measureInWindow((ox, oy) => {
      originRef.current?.measureInWindow((fx, fy, fw, fh) => {
        setGeo({ from: { x: fx + fw / 2 - ox, y: fy + fh / 2 - oy }, root: { x: ox, y: oy } });
      });
    });
  }, []);

  useEffect(() => {
    const id = requestAnimationFrame(measure);
    const settled = setTimeout(measure, SETTLED_REMEASURE_MS);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(settled);
    };
  }, [measure]);

  const dismiss = useCallback(() => {
    doneRef.current();
  }, []);

  const remaining = useMemo(() => kinds.filter((k) => !claimed[k]), [kinds, claimed]);
  const allClaimed = kinds.length > 0 && remaining.length === 0;

  const claimKind = useCallback(
    (kind: RewardClaimKind) => {
      if (claimedRef.current[kind] || !kindsRef.current.includes(kind)) return;
      fireLightTap();
      claimedRef.current = { ...claimedRef.current, [kind]: true };
      setClaimed(claimedRef.current);
      fireXpTick();
      onXpRef.current?.();
      if (kindsRef.current.every((k) => claimedRef.current[k])) {
        timers.current.push(setTimeout(dismiss, XP_SETTLE_MS));
      }
    },
    [dismiss]
  );

  /** The footer: take everything still on the table, or close when there is nothing. */
  const claimAll = useCallback(() => {
    const left = kindsRef.current.filter((k) => !claimedRef.current[k]);
    if (left.length === 0) {
      dismiss();
      return;
    }
    for (const k of left) claimKind(k);
  }, [claimKind, dismiss]);

  const ctaLabel = remaining.length > 1 ? 'Claim all' : remaining.length === 1 ? 'Claim' : 'Done';

  /** A row's own control, or undefined once that row has been taken. */
  const claimFor = useCallback(
    (kind: RewardClaimKind, label = 'Claim') =>
      claimed[kind] || !kinds.includes(kind) ? undefined : { label, onPress: () => claimKind(kind) },
    [claimed, kinds, claimKind]
  );

  return {
    /** Put these on the root and on the hero the rays anchor on. */
    rootRef,
    originRef,
    /** Where the hero sits inside the root — what the full-screen rays anchor on. */
    heroAnchor: geo?.from ?? null,
    /** The root's origin in window coordinates, for the rays' full-bleed layer. */
    rootOffset: geo?.root ?? null,
    kinds,
    claimed,
    remaining,
    allClaimed,
    claimFor,
    ctaLabel,
    onCta: claimAll,
    dismiss,
    /** Measure the hero again, for a hero whose anchor mounts after the reveal does. */
    remeasure: measure,
  };
}
