/** Counts layout faults in a compiled diagram from its geometry alone, for the evals. */
import type { Scene } from "../../../src/diagram-next/types.ts";

/** Picture defects found from the drawn geometry alone. */
export interface Defects {
  crossings: number;
  edgeThroughShape: number;
  labelOverlap: number;
  /** Ends of edges that meet a side near its corner, on a side with room for them. */
  cornerEnds: number;
  /** Edges that leave an enclosure although both their ends are in it. */
  leavesFrame: number;
}

/** What the shared checker reads: drawn shapes, edges as polylines, and label boxes. */
export interface Geometry {
  shapes: Array<Box & { hasSides: boolean }>;
  frames: Box[];
  edges: Array<{ id: string; points: Array<{ x: number; y: number }> }>;
  labels: Box[];
}

export interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Kinds without straight sides that a line's end could be measured on. */
const SIDELESS = ["start", "end", "event", "decision", "actor", "text"];

/** What `countDefects` reads of a compiled diagram. */
export function geometryOf(scene: Scene): Geometry {
  return {
    shapes: scene.shapes
      .filter((s) => !s.passive)
      .map((s) => ({ id: s.id, ...s.rect, hasSides: !SIDELESS.includes(s.kind) })),
    frames: scene.frames.map((f) => ({ id: f.id, ...f.rect })),
    edges: scene.wires.map((w) => ({
      id: w.id,
      points: w.curve ? sampleCurve(w.points) : w.points,
    })),
    labels: scene.wires.flatMap((w) => (w.label ? [{ id: w.id, ...w.label.rect }] : [])),
  };
}

/** A quadratic curve's start, control, and end as a 12-leg polyline. */
function sampleCurve(p: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const [a, c, b] = p as [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  return Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const u = 1 - t;
    return {
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    };
  });
}

type Pt = { x: number; y: number };
const legs = (pts: Pt[]) => pts.slice(1).map((q, i) => [pts[i] as Pt, q] as const);

/** Whether p→q and r→s cross away from their ends. */
function crosses(p: Pt, q: Pt, r: Pt, s: Pt): boolean {
  const d = (q.x - p.x) * (s.y - r.y) - (q.y - p.y) * (s.x - r.x);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((r.x - p.x) * (s.y - r.y) - (r.y - p.y) * (s.x - r.x)) / d;
  const u = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}

const inside = (b: Box, p: Pt, pad = 0) =>
  p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

/** Whether p→q passes through the interior of b (inset 3 units). */
function through(p: Pt, q: Pt, b: Box): boolean {
  const r = { id: "", x: b.x + 3, y: b.y + 3, w: b.w - 6, h: b.h - 6 };
  if (r.w <= 0 || r.h <= 0) return false;
  for (let i = 1; i < 20; i++) {
    const t = i / 20;
    if (inside(r, { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })) return true;
  }
  return false;
}

const boxesOverlap = (a: Box, b: Box) =>
  a.x + 2 < b.x + b.w && b.x + 2 < a.x + a.w && a.y + 2 < b.y + b.h && b.y + 2 < a.y + a.h;

/** Whether an edge's end on the outline of `b` is within 12 units of a corner. Short sides have no room. */
function isNearCorner(p: Pt, b: Box): boolean {
  if (!inside(b, p, 3)) return false;
  const dx = Math.min(p.x - b.x, b.x + b.w - p.x);
  const dy = Math.min(p.y - b.y, b.y + b.h - p.y);
  const [along, side] = dy < dx ? [dx, b.w] : [dy, b.h];
  return Math.min(dx, dy) < 3 && side >= 48 && along < 12;
}

/**
 * Count crossings between edges that share no end, edges through shapes other than those at
 * their ends (and the records holding them), labels over shapes or other labels, ends at corners,
 * and edges that leave the enclosure of both their ends.
 */
export function countDefects(g: Geometry): Defects {
  let crossings = 0;
  let edgeThroughShape = 0;
  let labelOverlap = 0;
  const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) < 4;
  for (let i = 0; i < g.edges.length; i++)
    for (let j = i + 1; j < g.edges.length; j++) {
      const a = g.edges[i]?.points ?? [];
      const b = g.edges[j]?.points ?? [];
      const ends = [a[0], a[a.length - 1]];
      if (ends.some((e) => e && (near(e, b[0] as Pt) || near(e, b[b.length - 1] as Pt)))) continue;
      if (legs(a).some(([p, q]) => legs(b).some(([r, s]) => crosses(p, q, r, s)))) crossings++;
    }
  for (const e of g.edges) {
    const first = e.points[0];
    const last = e.points[e.points.length - 1];
    if (!first || !last) continue;
    const hit = g.shapes.some(
      (s) =>
        !inside(s, first, 2) &&
        !inside(s, last, 2) &&
        legs(e.points).some(([p, q]) => through(p, q, s)),
    );
    if (hit) edgeThroughShape++;
  }
  g.labels.forEach((l, i) => {
    if (
      g.shapes.some((s) => boxesOverlap(l, s)) ||
      g.labels.some((m, j) => j > i && boxesOverlap(l, m))
    )
      labelOverlap++;
  });
  const cornerEnds = g.edges
    .flatMap(({ points }) => [points[0], points.at(-1)])
    .filter((end) => end && g.shapes.some((s) => s.hasSides && isNearCorner(end, s))).length;
  const leavesFrame = g.edges.filter(({ points }) =>
    g.frames.some((f) => {
      const [first, last] = [points[0], points.at(-1)];
      if (!first || !last || !inside(f, first) || !inside(f, last)) return false;
      return points.some((point) => !inside(f, point));
    }),
  ).length;
  return { crossings, edgeThroughShape, labelOverlap, cornerEnds, leavesFrame };
}
