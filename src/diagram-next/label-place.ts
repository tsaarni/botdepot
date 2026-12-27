/**
 * Where a routed edge's label goes: beside a self-loop, outside a curve, or beside the longest
 * leg of a polyline, at the spot that best clears shapes, other labels, enclosure borders, and wires.
 */
import { overlaps, segmentHits } from "./geom.ts";
import type { Rect, Scene, Vec, Wire } from "./types.ts";

/** Room above and below the text, against the lines the label sits beside. */
const lineRoom = 2;

/**
 * A `w` by `textH` label's rectangle on `wire`: beside the middle of the longest leg, or of a
 * curve, clear of shapes, of the `placed` labels, and of every wire if it can be.
 */
export function labelRect(
  w: number,
  textH: number,
  wire: Wire,
  scene: Scene,
  placed: Rect[],
): Rect {
  const pts = wire.points;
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
  if (wire.curve) {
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
  let best: Rect | undefined;
  let bestCost = Number.POSITIVE_INFINITY;
  // A label straddling an enclosure's border reads as part of it.
  const inside = (a: Rect, b: Rect) =>
    a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  const crossesFrame = (r: Rect) =>
    scene.frames.some((f) => overlaps(r, f.rect) && !inside(r, f.rect) && !inside(f.rect, r));
  // Legs from longest, spots from their middle outward, each side of the line.
  for (const [p, q] of legs)
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8])
      for (const flip of [false, true]) {
        const m = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        const r = besideLine(m, p, q, w, h, flip);
        const cost =
          // Unlike edges and checks, a label avoids text shapes too, if it can.
          (scene.shapes.some((s) => !s.passive && overlaps(r, s.rect)) ? 100 : 0) +
          (placed.some((l) => overlaps(r, l)) ? 100 : 0) +
          (crossesFrame(r) ? 10 : 0) +
          (scene.wires.some((o) => onWire(r, o)) ? 1 : 0);
        if (!cost) return r;
        if (cost < bestCost) [best, bestCost] = [r, cost];
      }
  return best ?? { x: 0, y: 0, w, h };
}

/**
 * A `w` by `h` rectangle that just clears the line through `p` and `q`, centered across from its
 * point `m`: above the line, or to the right of a steep one, and on the other side with `flip`.
 */
function besideLine(m: Vec, p: Vec, q: Vec, w: number, h: number, flip: boolean): Rect {
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const n = { x: (q.y - p.y) / len, y: -(q.x - p.x) / len };
  const isSteep = Math.abs(n.x) > Math.abs(n.y);
  const sign = (isSteep ? n.x > 0 : n.y < 0) === flip ? -1 : 1;
  // Text needs more room beside it (6) than above and below (2), where its line height leaves some.
  // At a slanted line only a corner comes near, and text leaves its corners empty: hardly any room.
  const gap = 6 * n.x ** 2 + 2 * n.y ** 2 - 6.5 * Math.abs(n.x * n.y);
  const reach = sign * ((Math.abs(n.x) * w) / 2 + (Math.abs(n.y) * h) / 2 + gap);
  return { x: m.x + n.x * reach - w / 2, y: m.y + n.y * reach - h / 2, w, h };
}

/** Whether a routed wire with straight legs runs through the label's rectangle. */
const onWire = (r: Rect, wire: Wire) =>
  !wire.curve &&
  !!wire.ends &&
  wire.points.some((q, i) => i > 0 && segmentHits(wire.points[i - 1] as Vec, q, r));
