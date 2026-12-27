/**
 * Edge routing. An edge runs straight when nothing is in the way, else with right angles through
 * the grid's channels (gap middles), choosing the cheapest route by length, bends, and crossings
 * that passes no shape; short edges route first and every edge routes again around the rest.
 * An edge attaches at the middle of a side, or beside it when another edge is in the way, and not
 * near a corner if it can: a slanted line between two shapes keeps its ends off the corners. An
 * edge at a drawn group ends at the group's border, clear of its title.
 * Edges that fan in or out on one side of a shape keep their straight lines when clear, so they form
 * a V. Opposite edges curve apart, self edges loop, and labels are placed once all edges are routed.
 */
import type { Context, EdgeSpec } from "./context.ts";
import { cornerRoom, type End, endsOf, holds, sharedX, straightLines } from "./edge-ends.ts";
import {
  center,
  chipRect,
  curvePoints,
  inflate,
  intersect,
  segmentHits,
  sideAlong,
} from "./geom.ts";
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
 * Route every edge into `scene.wires`, reporting ends that an edge cannot have. Short edges route
 * first, since they have the fewest ways around, and then every edge routes once more around all
 * the others, so no edge keeps a detour forced by one routed before it. The wires stay in
 * document order.
 */
export function routeEdges(scene: Scene, edges: EdgeSpec[], ctx: Context) {
  const shapes = new Set(scene.shapes.map((s) => s.id));
  // Only shapes and groups: a sequence's fragments are frames too, and take no edges.
  const byId = new Map([...endsOf(scene)].filter(([id]) => shapes.has(id) || ctx.isGroup(id)));
  const ends = new Map<EdgeSpec, [End, End]>();
  for (const e of edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    for (const [end, s] of [
      [e.from, a],
      [e.to, b],
    ] as const)
      if (!s) reportEnd(end, e, scene, ctx, byId.keys());
    if (!a || !b) continue;
    const [outer, inner] = holds(scene, b.id, a.id) ? [b, a] : [a, b];
    if (outer.group && (a === b || holds(scene, outer.id, inner.id)))
      ctx.error(
        "edge-in-group",
        `Edge ${e.id} connects the group "${outer.id}" to ${a === b ? "itself" : `"${inner.id}" inside it`}. Connect it to something outside the group, or connect two nodes inside it.`,
        [e.id],
      );
    else ends.set(e, [a, b]);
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

/** Report the end `end` of `e`, which is no shape or drawn group. */
function reportEnd(end: string, e: EdgeSpec, scene: Scene, ctx: Context, known: Iterable<string>) {
  // A group that is in no grid has no contents in the scene, and needs a place, not a title.
  if (ctx.isGroup(end) && scene.groups[end])
    ctx.error(
      "group-not-drawn",
      `Edge ${e.id}: the group "${end}" has no border to connect to. Give it a "title", or connect a node inside it.`,
      [e.id, end],
    );
  else
    ctx.error("unknown-id", `Edge ${e.id}: "${end}" is not an element.${ctx.near(end, known)}`, [
      e.id,
    ]);
}

/**
 * The wires of those `edges` that join a shape or group in `moved`, which has how far each moved,
 * routed around all others. The scene stays as it is.
 */
export function routeAgain(
  scene: Scene,
  edges: readonly EdgeSpec[],
  moved: ReadonlyMap<string, Vec>,
): Wire[] {
  const shift = <T extends { id: string; rect: Rect }>(s: T): T => {
    const by = moved.get(s.id);
    return by ? { ...s, rect: { ...s.rect, x: s.rect.x + by.x, y: s.rect.y + by.y } } : s;
  };
  const [shapes, frames] = [scene.shapes.map(shift), scene.frames.map(shift)];
  const byId = endsOf({ ...scene, shapes, frames });
  const ends = new Map<EdgeSpec, [End, End]>();
  for (const e of edges) {
    const [a, b] = [byId.get(e.from), byId.get(e.to)];
    if (a && b) ends.set(e, [a, b]);
  }
  const routed = [...ends.keys()].filter((e) => moved.has(e.from) || moved.has(e.to));
  const ids = new Set(routed.map(({ id }) => id));
  const old = new Map(scene.wires.map((w) => [w.id, w]));
  const now = { ...scene, shapes, frames, wires: scene.wires.filter(({ id }) => !ids.has(id)) };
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
  ends: Map<EdgeSpec, [End, End]>,
  routed: EdgeSpec[],
  add: (e: EdgeSpec, route: Route) => Wire,
): Wire[] {
  const byId = endsOf(scene);
  const edges = [...ends.keys()];
  const pairs = new Set(edges.map((e) => `${e.from}|${e.to}`));
  const fanned = fans(ends, pairs);
  const span = (e: EdgeSpec) => {
    const [a, b] = ends.get(e) as [End, End];
    const [p, q] = [center(a.rect), center(b.rect)];
    return Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  };
  const order = [...routed].sort((x, y) => span(x) - span(y));
  const wires = new Map<EdgeSpec, Wire>();
  for (const pass of [0, 1])
    for (const e of order) {
      if (pass) scene.wires.splice(scene.wires.indexOf(wires.get(e) as Wire), 1);
      const [a, b] = ends.get(e) as [End, End];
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
function fans(ends: Map<EdgeSpec, [End, End]>, pairs: Set<string>): Set<EdgeSpec> {
  const groups = new Map<string, { edges: EdgeSpec[]; others: Set<End> }>();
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
/** Cost of an end within `cornerRoom` of a corner: above two bends, so a short jog or a slight slant wins. */
const cornerCost = 120;
/** Cost of an end beside the middle: above the length it can save, below two bends. */
const offPort = portStep + 4;

/**
 * The cheapest route for one edge: a loop for a self-edge, a curve when `bend` is set or the
 * edge has an opposite twin, else the best of a straight line and orthogonal routes through
 * the grid channels, by `costOf`. A curve that would run into a group it ends at is not used. `exit`, `enter`, `route` and attachment sides limit the choice.
 */
function route(
  e: EdgeSpec,
  a: End,
  b: End,
  scene: Scene,
  opposite: boolean,
  fan: boolean,
  free: () => Side,
): Route {
  if (a === b) return loop(a, e.loop ?? free());
  const isTwin = opposite && !e.route;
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
  const curved = e.bend !== undefined ? curve(a, b, e.bend) : isTwin && twinCurve(a, b, obstacles);
  if (curved) return curved;
  const related = a.parent === b.id || b.parent === a.id || (a.parent && a.parent === b.parent);
  // Only the first leg may touch the source, and only the last the target.
  const own = (s: End) =>
    related ? [] : [s, ...scene.shapes.filter((o) => o.id === s.parent)].map((o) => o.rect);
  const atGroup = a.group || b.group;
  const around: Around = {
    scene,
    obstacles,
    from: own(a),
    to: own(b),
    ...(atGroup && { chips: [a, b].flatMap(({ group }) => group?.chip ?? []) }),
    crossCost: crossCostOf(scene),
  };
  const sideOnly = a.sides || b.sides;
  const candidates: Route[] = [];
  const lines = straightLines(a, b);
  const forcedSides = sideOnly || e.exit || e.enter;
  const forcedBend = e.route === "hv" || e.route === "vh";
  if (!forcedSides && !forcedBend) {
    // A fan keeps its straight line whenever nothing is in the way, so the edges form a V.
    for (const pts of lines) {
      const [p, q] = pts;
      if (fan && costOf(pts, around, false) <= Math.hypot(q.x - p.x, q.y - p.y) + 1) return { pts };
      candidates.push({ pts });
    }
  }
  // Asked to run straight, an edge at a group can still be level or upright, off the group's middle.
  if (e.route !== "straight" || atGroup)
    for (const c of orthogonal(a, b, scene, e))
      if (e.route !== "straight" || c.pts.length === 2) candidates.push(c);
  let best: Route | undefined;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const diagonal = c.pts.length === 2 && !axisAligned(c.pts);
    const extra = (c.extra ?? 0) + cornerCostOf(c.pts, a, b);
    const cost = costOf(c.pts, around, diagonal, bestCost - extra) + extra;
    if (cost < bestCost) [best, bestCost] = [c, cost];
  }
  return best ?? { pts: lines[0] as [Vec, Vec] };
}

/** What it costs that a route starts or ends at a corner; nothing at a small shape. */
function cornerCostOf(pts: Vec[], a: End, b: End): number {
  // A quarter along a short side is as far as a slanted line's end is kept from a corner.
  const isNear = (at: number, size: number) =>
    Math.min(at, size - at) < Math.min(cornerRoom, size / 4) - 0.01;
  const isAtCorner = (v: Vec, { rect: { x, y, w, h } }: End) =>
    Math.min(w, h) > 2 * cornerRoom && isNear(v.x - x, w) && isNear(v.y - y, h);
  const ends = [isAtCorner(pts[0] as Vec, a), isAtCorner(pts[pts.length - 1] as Vec, b)];
  return ends.filter(Boolean).length * cornerCost;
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
  /** For an edge at a group: around the titles of its groups, which no leg may touch. */
  chips?: Rect[];
  crossCost: number;
}

/** The cost of a route. It stops counting at `limit`, so a result of `limit` or more is partial. */
function costOf(
  pts: Vec[],
  { scene, obstacles, from, to, chips, crossCost }: Around,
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
    if (chips) {
      for (const r of chips) if (segmentHits(p, q, r)) cost += 2_000;
      for (const f of scene.frames) if (sideAlong(p, q, f.rect)) cost += overlapCost;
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
function orthogonal(a: End, b: End, scene: Scene, e: EdgeSpec): { pts: Vec[]; extra: number }[] {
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
  const hOk = !b.sides || b.sides.includes("left") || b.sides.includes("right");
  // Straight along the stretch both shapes face, so parallel edges run side by side.
  if (oy[1] - oy[0] > 8) for (const [y, c] of ports(oy[0], oy[1] - oy[0])) add(true, [y], c);
  for (const [lo, hi] of sharedX(a, b))
    if (hi - lo > 8) for (const [x, c] of ports(lo, hi - lo)) add(false, [x], c);
  const [fromX, fromY] = [portsX(a), ports(A.y, A.h)];
  const [toX, toY] = [portsX(b), ports(B.y, B.h)];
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

/** Where edges may attach along the top and bottom of `s`: for a group, also beside its title. */
function portsX(s: End): Array<[number, number]> {
  const { x, w } = s.rect;
  const { chip } = s.group ?? {};
  const all = ports(x, w);
  return chip ? [...all, [(chip.x + chip.w + x + w) / 2, offPort]] : all;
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

/** How deep behind a group's border a curve heads, which sets how far apart two curves end. */
const curveDepth = 23;

/** A curve from `a` to `b`, or undefined when it would run into a group it ends at, or its title. */
function curve(a: End, b: End, bend: number): Route | undefined {
  for (const [p, q] of straightLines(a, b)) {
    const reach = curveDepth / (Math.hypot(q.x - p.x, q.y - p.y) || 1);
    const behind = (u: Vec, v: Vec) => ({
      x: u.x + (u.x - v.x) * reach,
      y: u.y + (u.y - v.y) * reach,
    });
    const ca = a.group ? behind(p, q) : center(a.rect);
    const cb = b.group ? behind(q, p) : center(b.rect);
    const len = Math.hypot(cb.x - ca.x, cb.y - ca.y) || 1;
    // Left of the direction of travel, in screen coordinates.
    const n = { x: (cb.y - ca.y) / len, y: -(cb.x - ca.x) / len };
    const ctl = { x: (ca.x + cb.x) / 2 + n.x * bend * 2, y: (ca.y + cb.y) / 2 + n.y * bend * 2 };
    const pts: [Vec, Vec, Vec] = [clip(a, ctl, ca), ctl, clip(b, ctl, cb)];
    const keepOut = [a, b].flatMap(({ rect, group }) =>
      group ? [inflate(rect, -1), ...(group.chip ? [group.chip] : [])] : [],
    );
    const way = keepOut.length ? curvePoints(pts, 16) : [];
    if (!keepOut.some((r) => way.some((v, i) => i > 0 && segmentHits(way[i - 1] as Vec, v, r))))
      return { pts, curve: true };
  }
  return undefined;
}

/** How far opposite edges bend apart, the preferred first. */
const twinBends = [28, 34, 40, 46, 52];
/** The smallest angle, as a sine, at which a curve's arrowhead stands clear of the side it meets. */
const steepEnough = Math.sin((38 * Math.PI) / 180);

/**
 * The flattest curve for one of two opposite edges that meets both sides steeply enough, or else
 * the one with the least bend. More bend is not worth it when the curve then runs into a shape.
 */
function twinCurve(a: End, b: End, obstacles: Shape[]): Route | undefined {
  const isClear = ({ pts }: Route) => {
    const way = curvePoints(pts as [Vec, Vec, Vec], 16);
    return !obstacles.some(({ rect }) =>
      way.some((v, i) => i > 0 && segmentHits(way[i - 1] as Vec, v, inflate(rect, clearance))),
    );
  };
  const curves = twinBends.flatMap((bend) => curve(a, b, bend) ?? []);
  const steep = curves.find(({ pts: [p, ctl, q] }) =>
    [
      [p, a],
      [q, b],
    ].every(([v, end]) => sineAt(v as Vec, ctl as Vec, (end as End).rect) >= steepEnough),
  );
  return steep && isClear(steep) ? steep : curves[0];
}

/** The sine of the angle between the line from `from` to `v` and the side of `r` nearest to `v`. */
function sineAt(v: Vec, from: Vec, r: Rect): number {
  const len = Math.hypot(v.x - from.x, v.y - from.y) || 1;
  const toUpright = Math.min(Math.abs(v.x - r.x), Math.abs(v.x - r.x - r.w));
  const toLevel = Math.min(Math.abs(v.y - r.y), Math.abs(v.y - r.y - r.h));
  return Math.abs(toLevel < toUpright ? v.y - from.y : v.x - from.x) / len;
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
