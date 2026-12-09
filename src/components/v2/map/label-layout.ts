// Map label collision (B1 §8). Pure: no React, no layout reads, so it is easy to reason about and
// cheap enough to rerun whenever the map settles on a new zoom/pan.
//
// Rule: candidates are taken in priority order (busiest first); each one tries its candidate boxes
// in order and takes the first that stays inside `bounds` and overlaps neither a reserved zone nor a
// label already placed. A candidate with no box that fits gets no label (its pin and count still
// draw — that's the caller's job).

export type Rect = { x: number; y: number; w: number; h: number };

export type LabelCandidate = {
  id: string;
  /** Higher wins. Ties keep input order (sort is stable). */
  priority: number;
  /** Positions to try, in preference order (e.g. right of the pin, then left). */
  boxes: Rect[];
};

/** id → index into that candidate's `boxes` for every label that got placed. */
export type LabelPlacement = Map<string, number>;

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function inside(r: Rect, bounds: Rect): boolean {
  return r.x >= bounds.x && r.y >= bounds.y && r.x + r.w <= bounds.x + bounds.w && r.y + r.h <= bounds.y + bounds.h;
}

/** Grow a rect by `m` on every side (a reserved zone's breathing room). */
export function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 };
}

/**
 * Rough width of a single-line label. No text measurement on RN without a render pass, so this
 * leans wide (bold glyphs average ~0.6em) — overestimating only drops a label that might have fit,
 * underestimating would let two overlap.
 */
export function estimateTextWidth(text: string, fontSize: number, em = 0.62): number {
  return Math.ceil(text.length * fontSize * em);
}

export function placeLabels(candidates: LabelCandidate[], bounds: Rect, reserved: Rect[]): LabelPlacement {
  const placed: Rect[] = [];
  const out: LabelPlacement = new Map();
  const order = [...candidates].sort((a, b) => b.priority - a.priority);
  for (const c of order) {
    for (let i = 0; i < c.boxes.length; i++) {
      const box = c.boxes[i];
      if (!inside(box, bounds)) continue;
      if (reserved.some((z) => rectsOverlap(box, z))) continue;
      if (placed.some((p) => rectsOverlap(box, p))) continue;
      placed.push(box);
      out.set(c.id, i);
      break;
    }
  }
  return out;
}
