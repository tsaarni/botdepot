/**
 * Edge routing. An edge runs straight when nothing is in the way, else with right angles through
 * the grid's channels (gap middles), choosing the cheapest route by length, bends, and crossings
 * that passes no shape; short edges route first and every edge routes again around the rest.
 * An edge attaches at the middle of a side, or beside it when another edge is in the way.
 * Edges that fan in or out on one side of a shape keep their straight lines when clear, so they form
 * a V. Opposite edges curve apart, self edges loop, and labels are placed once all edges are routed.
 */
import type { Context, EdgeSpec } from "./context.ts";
import { center, chipRect, inflate, intersect, segmentHits } from "./geom.ts";
import { labelRect } from "./label-place.ts";
import { attach, blocksEdges, clip } from "./shapes.ts";
import type { Rect, Scene, Shape, Side, Vec, Wire } from "./types.ts";
import { addWire, type WireSpec } from "./wires.ts";

/** The room a route keeps around shapes. */
export const clearance = 8;
const bendCost = 36;
/** Two lines on top of each other, or a bend on another line: it is unclear which way each goes. */
const overlapCost = 400;
/** Lines closer than this along each other read as one. */
const lineGap = 8;

/**
 * Route every edge into `scene.wires`, reporting ends that name no element. Short edges route
 * first, since they have the fewest ways around, and then every edge routes once more around all
 * the others, so no edge keeps a detour forced by one routed before it. The wires stay in
 * document order.
 */
export function routeEdges(scene: Scene, edges: EdgeSpec[], ctx: Context) {
  const byId = new Map(scene.shapes.map((s) => [s.id, s]));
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
  const routed = [...ends.keys()];
  const kindWires = scene.wires.length;
  const wires = placeEdges(scene, ends, routed, (e, { pts, curve }) => {
    const spec: WireSpec = {
      id: e.id,
      points: pts,
      ends: [e.from, e.to],
      curve,
      dashed: e.dashed,
      head: e.head,
      tail: e.tail,
      label: e.label,
      role: e.role,
      category: e.category,
      stepOnly: e.stepOnly,
    };
    // Only the label's size is known until every edge has its route.
    return addWire(scene, ctx.ts, spec, (w, h) => ({ x: 0, y: 0, w, h }));
  });
  scene.wires.splice(kindWires, Number.POSITIVE_INFINITY, ...wires);
  placeLabels(scene, wires);
}

/**
 * The wires of those `edges` that join a shape in `moved`, which has how far each moved, routed
 * around all others. The scene stays as it is.
 */
export function routeAgain(
  scene: Scene,
  edges: readonly EdgeSpec[],
  moved: ReadonlyMap<string, Vec>,
): Wire[] {
  const shapes = scene.shapes.map((s) => {
    const by = moved.get(s.id);
    return by ? { ...s, rect: { ...s.rect, x: s.rect.x + by.x, y: s.rect.y + by.y } } : s;
  });
  const byId = new Map(shapes.map((s) => [s.id, s]));
  const ends = new Map<EdgeSpec, [Shape, Shape]>();
  for (const e of edges) {
    const [a, b] = [byId.get(e.from), byId.get(e.to)];
    if (a && b) ends.set(e, [a, b]);
  }
  const routed = [...ends.keys()].filter((e) => moved.has(e.from) || moved.has(e.to));
  const ids = new Set(routed.map(({ id }) => id));
  const old = new Map(scene.wires.map((w) => [w.id, w]));
  const now = { ...scene, shapes, wires: scene.wires.filter(({ id }) => !ids.has(id)) };
  const wires = placeEdges(now, ends, routed, (e, { pts, curve }) => {
    const { curve: _, label, ...rest } = old.get(e.id) as Wire;
    const wire = {
      ...rest,
      points: pts,
      ...(curve && { curve }),
      ...(label && { label: { ...label } }),
    };
    now.wires.push(wire);
    return wire;
  });
  placeLabels(now, wires);
  return wires;
}

/**
 * Routes the edges `routed`, a subset of those in `ends`, and gives their wires in that order.
 * `add` makes a wire from a route and adds it to the scene.
 */
function placeEdges(
  scene: Scene,
  ends: Map<EdgeSpec, [Shape, Shape]>,
  routed: EdgeSpec[],
  add: (e: EdgeSpec, route: Route) => Wire,
): Wire[] {
  const byId = new Map(scene.shapes.map((s) => [s.id, s]));
  const edges = [...ends.keys()];
  const pairs = new Set(edges.map((e) => `${e.from}|${e.to}`));
  const fanned = fans(ends, pairs);
  const span = (e: EdgeSpec) => {
    const [a, b] = ends.get(e) as [Shape, Shape];
    const [p, q] = [center(a.rect), center(b.rect)];
    return Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  };
  const order = [...routed].sort((x, y) => span(x) - span(y));
  const wires = new Map<EdgeSpec, Wire>();
  for (const pass of [0, 1])
    for (const e of order) {
      if (pass) scene.wires.splice(scene.wires.indexOf(wires.get(e) as Wire), 1);
      const [a, b] = ends.get(e) as [Shape, Shape];
      const isOpposed = pairs.has(`${e.to}|${e.from}`);
      const way = route(e, a, b, scene, isOpposed, fanned.has(e), () => freeSide(a, edges, byId));
      wires.set(e, add(e, way));
    }
  return routed.map((e) => wires.get(e) as Wire);
}

/** Place the labels of the routed `wires`, clear of every wire and of the labels placed before. */
function placeLabels(scene: Scene, wires: Wire[]) {
  const placed = scene.wires.flatMap((w) => (w.label && !wires.includes(w) ? [w.label.rect] : []));
  for (const w of wires) {
    if (!w.label) continue;
    const { w: width, h } = w.label.rect;
    w.label.rect = labelRect(width, h, w, scene, placed);
    placed.push(w.label.rect);
  }
}

/**
 * Edges that share an end with an edge to or from another shape, both lying wholly on the same side
 * of it, such as two boxes above one. They form a V at the shared end when the straight lines are
 * clear. Edges that cannot run straight (a set route, bend, side, or opposite twin) take no part.
 */
function fans(ends: Map<EdgeSpec, [Shape, Shape]>, pairs: Set<string>): Set<EdgeSpec> {
  const groups = new Map<string, { edges: EdgeSpec[]; others: Set<Shape> }>();
  for (const [e, [a, b]] of ends) {
    const fixed = e.route || e.bend !== undefined || e.exit || e.enter || a.sides || b.sides;
    if (a === b || fixed || pairs.has(`${e.to}|${e.from}`)) continue;
    for (const [shared, other] of [
      [a, b],
      [b, a],
    ] as const)
      for (const side of sidesOf(other.rect, shared.rect)) {
        const key = `${shared.id}|${side}`;
        const group = groups.get(key) ?? { edges: [], others: new Set() };
        group.edges.push(e);
        group.others.add(other);
        groups.set(key, group);
      }
  }
  return new Set([...groups.values()].flatMap((g) => (g.others.size > 1 ? g.edges : [])));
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

interface Route {
  pts: Vec[];
  curve?: boolean;
  /** Cost added on top of `costOf`, for a candidate off the preferred lanes. */
  extra?: number;
}

/** Cost of a lane nudged off a channel: above the 20 units of length it can save. */
const offLane = 30;
/** How far beside the middle of a side an edge may attach. */
const portStep = 32;
/** Cost of an end beside the middle: above the length it can save, below two bends. */
const offPort = portStep + 4;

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
  fan: boolean,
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
  const related = a.parent === b.id || b.parent === a.id || (a.parent && a.parent === b.parent);
  // Only the first leg may touch the source, and only the last the target.
  const own = (s: Shape) =>
    related ? [] : scene.shapes.filter((o) => o === s || o.id === s.parent).map((o) => o.rect);
  const around: Around = {
    scene,
    obstacles,
    from: own(a),
    to: own(b),
    crossCost: crossCostOf(scene),
  };
  const sideOnly = a.sides || b.sides;
  const candidates: Route[] = [];
  const ca = center(a.rect);
  const cb = center(b.rect);
  const forcedSides = sideOnly || e.exit || e.enter;
  const forcedBend = e.route === "hv" || e.route === "vh";
  if (!forcedSides && !forcedBend) {
    const p = clip(a, cb);
    const q = clip(b, ca);
    // A fan keeps its straight line whenever nothing is in the way, so the edges form a V.
    if (fan && costOf([p, q], around, false) <= Math.hypot(q.x - p.x, q.y - p.y) + 1)
      return { pts: [p, q] };
    candidates.push({ pts: [p, q] });
  }
  if (e.route !== "straight") for (const c of orthogonal(a, b, scene, e)) candidates.push(c);
  let best: Route | undefined;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const diagonal = c.pts.length === 2 && !axisAligned(c.pts);
    const extra = c.extra ?? 0;
    const cost = costOf(c.pts, around, diagonal, bestCost - extra) + extra;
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

/** What a route is weighed against. */
interface Around {
  scene: Scene;
  /** Shapes no leg may pass. */
  obstacles: Shape[];
  /** The source and its record, which only the first leg may touch. */
  from: Rect[];
  /** The target and its record, which only the last leg may touch. */
  to: Rect[];
  crossCost: number;
}

/** The cost of a route. It stops counting at `limit`, so a result of `limit` or more is partial. */
function costOf(
  pts: Vec[],
  { scene, obstacles, from, to, crossCost }: Around,
  diagonal: boolean,
  limit = Number.POSITIVE_INFINITY,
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
  }
  for (let i = 1; i < pts.length && cost < limit; i++) {
    const p = pts[i - 1] as Vec;
    const q = pts[i] as Vec;
    for (const s of obstacles) if (segmentHits(p, q, inflate(s.rect, clearance))) cost += 10_000;
    if (i > 1) for (const r of from) if (segmentHits(p, q, r)) cost += 10_000;
    if (i < pts.length - 1) for (const r of to) if (segmentHits(p, q, r)) cost += 10_000;
    // A line through an enclosure's title chip hides the title.
    for (const f of scene.frames) {
      const r = chipRect(f);
      if (r && segmentHits(p, q, r)) cost += 2_000;
    }
    for (const w of scene.wires) {
      if (cost >= limit) break;
      for (let j = 1; j < w.points.length; j++) {
        const a = w.points[j - 1] as Vec;
        const b = w.points[j] as Vec;
        // Touching at a leg's end, as wires leaving the same side do, is no crossing.
        const t = w.curve ? undefined : intersect(p, q, a, b);
        if (t !== undefined && t > 0.01 && t < 0.99) cost += crossCost;
        if (collinearOverlap(p, q, a, b)) cost += overlapCost;
        else if (
          !w.curve &&
          ((i < pts.length - 1 && onLeg(q, a, b)) || (j < w.points.length - 1 && onLeg(b, p, q)))
        )
          cost += overlapCost;
      }
    }
  }
  return cost;
}

/** Whether `v` lies on the leg from `a` to `b`, or too close to it to tell. */
function onLeg(v: Vec, a: Vec, b: Vec): boolean {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = ((v.x - a.x) * dx + (v.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const k = Math.min(1, Math.max(0, t));
  return Math.hypot(v.x - a.x - k * dx, v.y - a.y - k * dy) < lineGap / 2;
}

function collinearOverlap(p: Vec, q: Vec, a: Vec, b: Vec): boolean {
  const near = (u: number, v: number) => Math.abs(u - v) < lineGap;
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
  // Just past each enclosure's title, for a line that enters through the enclosure's top.
  const pastTitles = scene.frames.flatMap((f) => {
    const r = chipRect(f);
    return r ? [Math.round(r.x + r.w + 12)] : [];
  });
  const xs = [
    ...new Set([
      ...near(scene.channels.x, Math.min(ca.x, cb.x), Math.max(ca.x, cb.x)),
      ...outer(scene.channels.x),
      ...pastTitles,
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
  // Straight along the stretch both shapes face, so parallel edges run side by side.
  if (oy[1] - oy[0] > 8) for (const [y, c] of ports(oy[0], oy[1] - oy[0])) add(true, [y], c);
  if (ox[1] - ox[0] > 8) for (const [x, c] of ports(ox[0], ox[1] - ox[0])) add(false, [x], c);
  const [fromX, fromY] = [ports(A.x, A.w), ports(A.y, A.h)];
  const [toX, toY] = [ports(B.x, B.w), ports(B.y, B.h)];
  const each = (
    from: Array<[number, number]>,
    to: Array<[number, number]>,
    put: (s: number, t: number, extra: number) => void,
  ) => {
    for (const [s, c] of from) for (const [t, d] of to) put(s, t, c + d);
  };
  if (e.route !== "vh") each(fromY, toX, (s, t, c) => add(true, [s, t], c));
  if (e.route !== "hv") each(fromX, toY, (s, t, c) => add(false, [s, t], c));
  each(fromY, toY, (s, t, c) => {
    for (const [x, extra] of nudge(xs)) add(true, [s, x as number, t], c + (extra as number));
  });
  each(fromX, toX, (s, t, c) => {
    for (const [y, extra] of nudge(ys)) add(false, [s, y as number, t], c + (extra as number));
  });
  for (const x of xs)
    for (const y of ys) {
      each(fromY, toX, (s, t, c) => add(true, [s, x, y, t], c));
      each(fromX, toY, (s, t, c) => add(false, [s, y, x, t], c));
      if (hOk)
        each(fromY, toY, (s, t, c) => {
          for (const x2 of xs) add(true, [s, x, y, x2, t], c);
        });
    }
  return out;
}

/**
 * Where edges may attach along a side that starts at `lo` and is `size` long, each with its extra
 * cost: the middle, then a spot either side of it when they are far enough apart to tell.
 */
function ports(lo: number, size: number): Array<[number, number]> {
  const mid = lo + size / 2;
  const d = Math.min(size / 4, portStep);
  if (d < lineGap) return [[mid, 0]];
  return [
    [mid, 0],
    [mid - d, offPort],
    [mid + d, offPort],
  ];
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
  // A bend this close to the shape would run along its side.
  const gap = (p?: Vec, q?: Vec) => (p && q ? Math.abs(p.x - q.x) + Math.abs(p.y - q.y) : 0);
  if (pts.length > 2 && Math.min(gap(pts[0], pts[1]), gap(pts.at(-2), pts.at(-1))) < clearance)
    return undefined;
  const out = simplify(pts);
  // A slanted or round outline lies inside the rectangle's side.
  const n = out.length;
  if (n > 1) {
    out[0] = attach(a, out[0] as Vec, out[1] as Vec);
    out[n - 1] = attach(b, out[n - 1] as Vec, out[n - 2] as Vec);
  }
  return out;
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
