/**
 * Edge routing. An edge runs straight when nothing is in the way, else with right angles through
 * the grid's channels (gap middles), choosing the cheapest route by length, bends, and crossings
 * that passes no shape; short edges route first and every edge routes again around the rest.
 * Edges converging on one side of a target keep their straight lines when clear, so they meet in a
 * V. Opposite edges curve apart, self edges loop, and labels sit on the
 * longest leg.
 */
import type { Context, EdgeSpec } from "./context.ts";
import { center, chipRect, inflate, intersect, segmentHits } from "./geom.ts";
import { labelRect } from "./label-place.ts";
import { blocksEdges, clip } from "./shapes.ts";
import type { Rect, Scene, Shape, Side, Vec, Wire } from "./types.ts";
import { addWire, type WireSpec } from "./wires.ts";

const clearance = 8;
const bendCost = 36;
const overlapCost = 400;

/**
 * Route every edge into `scene.wires`, reporting ends that name no element. Short edges route
 * first, since they have the fewest ways around, and then every edge routes once more around all
 * the others, so no edge keeps a detour forced by one routed before it. The wires stay in
 * document order.
 */
export function routeEdges(scene: Scene, edges: EdgeSpec[], ctx: Context) {
  const byId = new Map(scene.shapes.map((s) => [s.id, s]));
  const pairs = new Set(edges.map((e) => `${e.from}|${e.to}`));
  const ends = new Map<EdgeSpec, [Shape, Shape]>();
  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    for (const [end, s] of [
      [e.from, a],
      [e.to, b],
    ] as const)
      if (!s)
        ctx.error(
          "unknown-id",
          `Edge ${e.id}: "${end}" is not an element.${ctx.near(end, byId.keys())}`,
          [e.id],
        );
    if (a && b) ends.set(e, [a, b]);
  }
  const span = (e: EdgeSpec) => {
    const [a, b] = ends.get(e) as [Shape, Shape];
    const [p, q] = [center(a.rect), center(b.rect)];
    return Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  };
  const routed = [...ends.keys()];
  const converging = fanIns(ends, pairs);
  const order = [...routed].sort((x, y) => span(x) - span(y));
  const kindWires = scene.wires.length;
  const wires = new Map<EdgeSpec, Wire>();
  for (const pass of [0, 1])
    for (const e of order) {
      if (pass) scene.wires.splice(scene.wires.indexOf(wires.get(e) as Wire), 1);
      const [a, b] = ends.get(e) as [Shape, Shape];
      wires.set(e, placeEdge(e, a, b, scene, edges, byId, pairs, converging.has(e), ctx));
    }
  scene.wires.splice(
    kindWires,
    Number.POSITIVE_INFINITY,
    ...routed.map((e) => wires.get(e) as Wire),
  );
}

/**
 * Edges that share a target with an edge from another source lying wholly on the same side of it,
 * such as two boxes above one. They meet at the target in a V when the straight lines are clear.
 * Edges that cannot run straight (a set route, bend, side, or opposite twin) take no part.
 */
function fanIns(ends: Map<EdgeSpec, [Shape, Shape]>, pairs: Set<string>): Set<EdgeSpec> {
  const groups = new Map<string, EdgeSpec[]>();
  for (const [e, [a, b]] of ends) {
    const fixed = e.route || e.bend !== undefined || e.exit || e.enter || a.sides || b.sides;
    if (a === b || fixed || pairs.has(`${e.to}|${e.from}`)) continue;
    for (const side of sidesOf(a.rect, b.rect)) {
      const key = `${b.id}|${side}`;
      groups.set(key, [...(groups.get(key) ?? []), e]);
    }
  }
  return new Set([...groups.values()].filter((g) => new Set(g.map((e) => e.from)).size > 1).flat());
}

/** The sides of `b` that the rect `a` lies wholly beyond: none, one, or two at a corner. */
function sidesOf(a: Rect, b: Rect): Side[] {
  const sides: Side[] = [];
  if (a.y + a.h <= b.y) sides.push("top");
  if (a.y >= b.y + b.h) sides.push("bottom");
  if (a.x + a.w <= b.x) sides.push("left");
  if (a.x >= b.x + b.w) sides.push("right");
  return sides;
}

/** Route one edge around what the scene holds now, and add its wire. */
function placeEdge(
  e: EdgeSpec,
  a: Shape,
  b: Shape,
  scene: Scene,
  edges: EdgeSpec[],
  byId: Map<string, Shape>,
  pairs: Set<string>,
  converge: boolean,
  ctx: Context,
): Wire {
  const points = route(e, a, b, scene, pairs.has(`${e.to}|${e.from}`), converge, () =>
    freeSide(a, edges, byId),
  );
  const spec: WireSpec = {
    id: e.id,
    points: points.pts,
    ends: [e.from, e.to],
    curve: points.curve,
    dashed: e.dashed,
    head: e.head,
    tail: e.tail,
    label: e.label,
    role: e.role,
    category: e.category,
    stepOnly: e.stepOnly,
  };
  return addWire(scene, ctx.ts, spec, (w, h) => labelRect(w, h, points.pts, points.curve, scene));
}

interface Route {
  pts: Vec[];
  curve?: boolean;
  /** Cost added on top of `costOf`, for a candidate off the preferred lanes. */
  extra?: number;
}

/** Cost of a lane nudged off a channel: above the 20 units of length it can save. */
const offLane = 30;

/**
 * The cheapest route for one edge: a loop for a self-edge, a curve when `bend` is set or the
 * edge has an opposite twin, else the best of a straight line and orthogonal routes through
 * the grid channels, by `costOf`. `exit`, `enter`, `route` and attachment sides limit the choice.
 */
function route(
  e: EdgeSpec,
  a: Shape,
  b: Shape,
  scene: Scene,
  opposite: boolean,
  converge: boolean,
  free: () => Side,
): Route {
  if (a === b) return loop(a, e.loop ?? free());
  const bend = e.bend ?? (opposite && !e.route ? 28 : undefined);
  if (bend !== undefined) return curve(a, b, bend);
  const obstacles = scene.shapes.filter(
    (s) =>
      s !== a &&
      s !== b &&
      blocksEdges(s) &&
      s.id !== a.parent &&
      s.id !== b.parent &&
      s.parent !== a.id &&
      s.parent !== b.id,
  );
  const sideOnly = a.sides || b.sides;
  const candidates: Route[] = [];
  const ca = center(a.rect);
  const cb = center(b.rect);
  const forcedSides = sideOnly || e.exit || e.enter;
  const forcedBend = e.route === "hv" || e.route === "vh";
  const crossCost = crossCostOf(scene);
  if (!forcedSides && !forcedBend) {
    const p = clip(a, cb);
    const q = clip(b, ca);
    // A fan-in keeps its straight line whenever nothing is in the way, so the edges meet in a V.
    if (
      converge &&
      costOf([p, q], obstacles, scene, false, crossCost) <= Math.hypot(q.x - p.x, q.y - p.y) + 1
    )
      return { pts: [p, q] };
    candidates.push({ pts: [p, q] });
  }
  if (e.route !== "straight") for (const c of orthogonal(a, b, scene, e)) candidates.push(c);
  let best: Route | undefined;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const diagonal = c.pts.length === 2 && !axisAligned(c.pts);
    const cost = costOf(c.pts, obstacles, scene, diagonal, crossCost) + (c.extra ?? 0);
    if (cost < bestCost) [best, bestCost] = [c, cost];
  }
  return best ?? { pts: [clip(a, cb), clip(b, ca)] };
}

const axisAligned = (pts: Vec[]) =>
  pts.every((p, i) => i === 0 || p.x === pts[i - 1]?.x || p.y === pts[i - 1]?.y);

/**
 * What a crossing costs, in units of route length: three quarters of the figure's width plus
 * height, so a route around the outside beats a crossing, as a person would draw it.
 */
function crossCostOf(scene: Scene): number {
  const xs = scene.channels.x;
  const ys = scene.channels.y;
  return xs.length && ys.length
    ? 0.75 * (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys))
    : 160;
}

function costOf(
  pts: Vec[],
  obstacles: Shape[],
  scene: Scene,
  diagonal: boolean,
  crossCost: number,
): number {
  let cost = (pts.length - 2) * bendCost;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1] as Vec;
    const q = pts[i] as Vec;
    // A diagonal costs up to 2.5 times its length at 45 degrees, so a clear elbow wins over a steep
    // slant, while a nearly level or upright line stays straight.
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const slant = diagonal ? Math.abs((2 * (q.x - p.x) * (q.y - p.y)) / (len * len)) : 0;
    cost += len * (1 + 1.5 * slant);
    // A stub shorter than an arrowhead reads as a glitch, not a bend.
    if (pts.length > 2 && len < 24) cost += 60;
    for (const s of obstacles) if (segmentHits(p, q, inflate(s.rect, clearance))) cost += 10_000;
    // A line through an enclosure's title chip hides the title.
    for (const f of scene.frames) {
      const r = chipRect(f);
      if (r && segmentHits(p, q, r)) cost += 2_000;
    }
    for (const w of scene.wires) {
      for (let j = 1; j < w.points.length; j++) {
        const a = w.points[j - 1] as Vec;
        const b = w.points[j] as Vec;
        // Touching at a leg's end, as wires leaving the same side do, is no crossing.
        const t = w.curve ? undefined : intersect(p, q, a, b);
        if (t !== undefined && t > 0.01 && t < 0.99) cost += crossCost;
        if (collinearOverlap(p, q, a, b)) cost += overlapCost;
      }
    }
  }
  return cost;
}

function collinearOverlap(p: Vec, q: Vec, a: Vec, b: Vec): boolean {
  const near = (u: number, v: number) => Math.abs(u - v) < 4;
  if (near(p.x, q.x) && near(a.x, b.x) && near(p.x, a.x))
    return (
      Math.min(Math.max(p.y, q.y), Math.max(a.y, b.y)) -
        Math.max(Math.min(p.y, q.y), Math.min(a.y, b.y)) >
      4
    );
  if (near(p.y, q.y) && near(a.y, b.y) && near(p.y, a.y))
    return (
      Math.min(Math.max(p.x, q.x), Math.max(a.x, b.x)) -
        Math.max(Math.min(p.x, q.x), Math.min(a.x, b.x)) >
      4
    );
  return false;
}

/**
 * Right-angle candidates as alternating coordinates: starting horizontally, [y0, x1, y2, ...];
 * vertically, [x0, y1, x2, ...]. The ends snap to the shapes' sides along the first and last legs.
 */
function orthogonal(
  a: Shape,
  b: Shape,
  scene: Scene,
  e: EdgeSpec,
): { pts: Vec[]; extra: number }[] {
  const A = a.rect;
  const B = b.rect;
  const ca = center(A);
  const cb = center(B);
  const near = (vs: number[], lo: number, hi: number) => {
    const mid = (lo + hi) / 2;
    const uniq = [...new Set(vs.map((v) => Math.round(v)))];
    return uniq.sort((u, v) => Math.abs(u - mid) - Math.abs(v - mid)).slice(0, 5);
  };
  // The nearest channels, and the outermost ones for routes around the whole figure.
  const outer = (vs: number[]) => (vs.length ? [Math.min(...vs), Math.max(...vs)] : []);
  const xs = [
    ...new Set([
      ...near(scene.channels.x, Math.min(ca.x, cb.x), Math.max(ca.x, cb.x)),
      ...outer(scene.channels.x),
    ]),
  ];
  const ys = [
    ...new Set([
      ...near(scene.channels.y, Math.min(ca.y, cb.y), Math.max(ca.y, cb.y)),
      ...outer(scene.channels.y),
    ]),
  ];
  // A lane 10 units off a channel lets two edges run side by side. It costs a little, more than
  // the length it saves, so an edge takes it only to avoid an overlap and lanes stay aligned.
  const nudge = (vs: number[]) =>
    vs.flatMap((v) => [
      [v, 0],
      [v + 10, offLane],
      [v - 10, offLane],
    ]);
  const out: { pts: Vec[]; extra: number }[] = [];
  const add = (startH: boolean, coords: number[], extra = 0) => {
    const pts = snap(a, b, startH, coords, e);
    if (pts) out.push({ pts, extra });
  };
  const oy = [Math.max(A.y, B.y), Math.min(A.y + A.h, B.y + B.h)] as const;
  const ox = [Math.max(A.x, B.x), Math.min(A.x + A.w, B.x + B.w)] as const;
  const hOk = !b.sides || b.sides.includes("left") || b.sides.includes("right");
  if (oy[1] - oy[0] > 8) add(true, [(oy[0] + oy[1]) / 2]);
  if (ox[1] - ox[0] > 8) add(false, [(ox[0] + ox[1]) / 2]);
  if (e.route !== "vh") add(true, [ca.y, cb.x]);
  if (e.route !== "hv") add(false, [ca.x, cb.y]);
  for (const [x, extra] of nudge(xs)) add(true, [ca.y, x as number, cb.y], extra);
  for (const [y, extra] of nudge(ys)) add(false, [ca.x, y as number, cb.x], extra);
  for (const x of xs)
    for (const y of ys) {
      add(true, [ca.y, x, y, cb.x]);
      add(false, [ca.x, y, x, cb.y]);
      if (hOk) for (const x2 of xs) add(true, [ca.y, x, y, x2, cb.y]);
    }
  return out;
}

/** Turn alternating coordinates into points whose ends sit on the shapes' sides, or reject them. */
function snap(
  a: Shape,
  b: Shape,
  startH: boolean,
  coords: number[],
  e: EdgeSpec,
): Vec[] | undefined {
  const pts: Vec[] = [];
  let h = startH;
  let x = 0;
  let y = 0;
  const first = coords[0] as number;
  const second = coords[1];
  const A = a.rect;
  const B = b.rect;
  // The start: on A's side that faces the second coordinate (or B for a single leg).
  if (h) {
    if (first < A.y || first > A.y + A.h) return undefined;
    const toward = second ?? B.x + B.w / 2;
    const side: Side = toward > A.x + A.w ? "right" : toward < A.x ? "left" : "top";
    if (side === "top" || !allowed(a, side, e.exit)) return undefined;
    [x, y] = [side === "right" ? A.x + A.w : A.x, first];
  } else {
    if (first < A.x || first > A.x + A.w) return undefined;
    const toward = second ?? B.y + B.h / 2;
    const side: Side = toward > A.y + A.h ? "bottom" : toward < A.y ? "top" : "left";
    if (side === "left" || !allowed(a, side, e.exit)) return undefined;
    [x, y] = [first, side === "bottom" ? A.y + A.h : A.y];
  }
  pts.push({ x, y });
  for (const c of coords.slice(1)) {
    if (h) x = c;
    else y = c;
    pts.push({ x, y });
    h = !h;
  }
  // The last leg runs along the axis `h` now names, into B's side.
  const last = pts[pts.length - 1] as Vec;
  if (h) {
    if (last.y < B.y || last.y > B.y + B.h) return undefined;
    const side: Side = last.x < B.x ? "left" : last.x > B.x + B.w ? "right" : "top";
    if (side === "top" || !allowed(b, side, e.enter)) return undefined;
    pts.push({ x: side === "left" ? B.x : B.x + B.w, y: last.y });
  } else {
    if (last.x < B.x || last.x > B.x + B.w) return undefined;
    const side: Side = last.y < B.y ? "top" : last.y > B.y + B.h ? "bottom" : "left";
    if (side === "left" || !allowed(b, side, e.enter)) return undefined;
    pts.push({ x: last.x, y: side === "top" ? B.y : B.y + B.h });
  }
  return simplify(pts);
}

const allowed = (s: Shape, side: Side, want?: string) =>
  (!want || want === side) && (!s.sides || s.sides.includes(side));

/** Do three points lie on one vertical or horizontal line? */
const collinear = (a: Vec, b: Vec, c: Vec) =>
  (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);

/** Drop zero-length legs and merge collinear ones. */
function simplify(pts: Vec[]): Vec[] {
  const out: Vec[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5) continue;
    const r = out[out.length - 2];
    if (q && r && collinear(r, q, p)) out.pop();
    out.push(p);
  }
  return out;
}

/** The side of `s` that the fewest of its other edges leave from, top first on a tie. */
function freeSide(s: Shape, edges: EdgeSpec[], byId: Map<string, Shape>): Side {
  const c = center(s.rect);
  const used: Record<Side, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const e of edges) {
    const other = e.from === s.id ? e.to : e.to === s.id ? e.from : undefined;
    const o = other && other !== s.id ? byId.get(other) : undefined;
    if (!o) continue;
    const d = { x: center(o.rect).x - c.x, y: center(o.rect).y - c.y };
    used[
      Math.abs(d.x) > Math.abs(d.y) ? (d.x > 0 ? "right" : "left") : d.y > 0 ? "bottom" : "top"
    ]++;
  }
  return (["top", "right", "bottom", "left"] as const).reduce((best, side) =>
    used[side] < used[best] ? side : best,
  );
}

function curve(a: Shape, b: Shape, bend: number): Route {
  const ca = center(a.rect);
  const cb = center(b.rect);
  const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
  // Left of the direction of travel, in screen coordinates.
  const n = { x: (cb.y - ca.y) / len, y: -(cb.x - ca.x) / len };
  const ctl = { x: (ca.x + cb.x) / 2 + n.x * bend * 2, y: (ca.y + cb.y) / 2 + n.y * bend * 2 };
  return { pts: [clip(a, ctl), ctl, clip(b, ctl)], curve: true };
}

/** A self-loop: out of `side` 12 units either side of its middle, 28 units out, and back. */
function loop(s: Shape, side: Side): Route {
  const [d, spread] = [28, 12];
  const out = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }[side] as [
    number,
    number,
  ];
  const c = center(s.rect);
  const m = { x: c.x + (out[0] * s.rect.w) / 2, y: c.y + (out[1] * s.rect.h) / 2 };
  // Along the side, then out from it: the loop's four corners.
  const corner = (t: number, o: number) => ({
    x: m.x + Math.abs(out[1]) * t + out[0] * o,
    y: m.y + Math.abs(out[0]) * t + out[1] * o,
  });
  return { pts: [corner(-spread, 0), corner(-spread, d), corner(spread, d), corner(spread, 0)] };
}
