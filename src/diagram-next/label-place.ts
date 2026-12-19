/**
 * Where a routed edge's label goes: beside a self-loop, outside a curve, or beside the longest
 * leg of a polyline, at the first spot clear of shapes, other labels, and enclosure borders.
 */
import { overlaps } from "./geom.ts";
import type { Rect, Scene, Vec } from "./types.ts";

/** Room above and below the text, against the lines the label sits beside. */
const lineRoom = 2;

/**
 * A `w` by `h` label's rectangle on the wire through `pts`: beside the middle of the longest leg,
 * or of a curve, clear of shapes if it can be.
 */
export function labelRect(
  w: number,
  textH: number,
  pts: Vec[],
  isCurve: boolean | undefined,
  scene: Scene,
): Rect {
  const h = textH + lineRoom;
  if (
    pts.length === 4 &&
    pts[0] &&
    pts[3] &&
    Math.hypot(pts[0].x - pts[3].x, pts[0].y - pts[3].y) < 30
  ) {
    const [, b, c] = pts as [Vec, Vec, Vec, Vec];
    const m = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
    const vertical = b.x === c.x;
    return vertical
      ? { x: m.x < pts[0].x ? m.x - w - 4 : m.x + 4, y: m.y - h / 2, w, h }
      : { x: m.x - w / 2, y: m.y < pts[0].y ? m.y - h - 2 : m.y + 2, w, h };
  }
  if (isCurve) {
    const [p, c, q] = pts as [Vec, Vec, Vec];
    // Outside the arc: from the chord's middle through the curve's middle, past the line.
    const m = { x: (p.x + 2 * c.x + q.x) / 4, y: (p.y + 2 * c.y + q.y) / 4 };
    const chord = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const len = Math.hypot(m.x - chord.x, m.y - chord.y) || 1;
    const u = { x: (m.x - chord.x) / len, y: (m.y - chord.y) / len };
    const reach = Math.abs(u.x) * (w / 2) + Math.abs(u.y) * (h / 2) + 3;
    const at = { x: m.x + u.x * reach, y: m.y + u.y * reach };
    return { x: at.x - w / 2, y: at.y - h / 2, w, h };
  }
  const legs = pts.slice(1).map((q, i) => [pts[i] as Vec, q] as const);
  legs.sort(
    ([a, b], [c, d]) => Math.hypot(d.x - c.x, d.y - c.y) - Math.hypot(b.x - a.x, b.y - a.y),
  );
  let first: Rect | undefined;
  // A label straddling an enclosure's border reads as part of it.
  const inside = (a: Rect, b: Rect) =>
    a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  const crossesFrame = (r: Rect) =>
    scene.frames.some((f) => overlaps(r, f.rect) && !inside(r, f.rect) && !inside(f.rect, r));
  // Legs from longest, spots from their middle outward, each side of the line.
  for (const [p, q] of legs)
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8])
      for (const flip of [false, true]) {
        const m = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        const vertical = Math.abs(q.x - p.x) < Math.abs(q.y - p.y);
        const r = vertical
          ? { x: flip ? m.x - 6 - w : m.x + 6, y: m.y - h / 2, w, h }
          : { x: m.x - w / 2, y: flip ? m.y + 2 : m.y - h - 2, w, h };
        first ??= r;
        const clear =
          // Unlike edges and checks, a label avoids text shapes too, if it can.
          !scene.shapes.some((s) => !s.passive && overlaps(r, s.rect)) &&
          !scene.wires.some((w) => w.label && overlaps(r, w.label.rect)) &&
          !crossesFrame(r);
        if (clear) return r;
      }
  return first ?? { x: 0, y: 0, w, h };
}
