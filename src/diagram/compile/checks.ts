/**
 * Checks over the scene and the compiled drawing: ids, positions, overlaps, crossings.
 */

import type {
  CompiledEdge,
  CompiledEnclosure,
  CompiledFrame,
  CompiledLabel,
  CompiledNode,
} from "../drawing.ts";
import {
  type Edge,
  type Element,
  Enclosure,
  elementOf,
  Grid,
  type Named,
  Node,
  type PointLike,
  type Route,
} from "../elements.ts";
import {
  clearingMove,
  contains,
  distance,
  inflate,
  overlap,
  pathLength,
  pointAlong,
  type Rect,
  round,
  segmentHitsRect,
  union,
  type Vec,
} from "../geometry.ts";
import { clearance, enclosure } from "../metrics.ts";
import type { Scene } from "../scene.ts";
import { SpatialIndex } from "./spatial-index.ts";
import type { Report } from "./text.ts";

/**
 * Settle ids in dependency order: shapes and containers, then those named after an owner, then
 * members, then edges. Explicit ids are fixed; derived ids get a numeric suffix when they collide.
 */
export function checkIds(scene: Scene, report: Report) {
  const taken = new Set<string>();
  const settle = (all: ReadonlyArray<{ id: string; explicitId: boolean }>) => {
    for (const el of all.filter((e) => e.explicitId)) {
      if (taken.has(el.id))
        report("DUPLICATE_ID", `Two elements use id "${el.id}". Rename one.`, [el.id]);
      taken.add(el.id);
    }
    for (const el of all.filter((e) => !e.explicitId)) {
      const base = el.id;
      for (let n = 2; taken.has(el.id); n++) el.id = `${base}-${n}`;
      taken.add(el.id);
    }
  };
  const derived = scene.derivedIds;
  const depth = (el: Named): number => {
    const owner = derived.get(el)?.owner;
    return owner ? 1 + depth(owner) : 0;
  };
  const named = (el: Named) => {
    const d = derived.get(el);
    if (d) el.id = `${d.owner.id}${d.suffix}`;
    return el;
  };
  const members = scene.nodes.filter((n) => n.membership);
  const shapes = [
    ...scene.nodes.filter((n) => !n.membership),
    ...scene.grids,
    ...scene.enclosures,
    ...scene.frames,
  ];
  const deepest = Math.max(0, ...shapes.map(depth));
  for (let level = 0; level <= deepest; level++)
    settle(shapes.filter((el) => depth(el) === level).map(named));
  for (const m of members) if (m.membership) m.id = `${m.membership.parent.id}.${m.membership.own}`;
  settle(members.map((m) => ({ id: m.id, explicitId: true })));
  for (const edge of scene.edges) if (!derived.has(edge)) edge.deriveId();
  settle(scene.edges.map(named));
}

/** Every element needs a position owner; all but the first without one are reported. */
export function checkPlaced(scene: Scene, report: Report) {
  const roots = [...scene.nodes, ...scene.grids].filter(
    (el) => !scene.owner.has(el) && !(el instanceof Node && el.membership),
  );
  const firstRoot = roots[0];
  if (roots.length > 1)
    report(
      "UNPLACED",
      `${roots
        .slice(1)
        .map((r) => r.id)
        .join(
          ", ",
        )} ${roots.length > 2 ? "have" : "has"} no position; placed at the origin over ${firstRoot?.id}. Add them to a row/column or place() them.`,
      roots.slice(1).map((r) => r.id),
    );
}

/** The fix for a label that overlaps something. */
const moveLabel = "with side, segment, along, or gap";

/** The drawn parts of a compiled diagram that the checks compare. */
export interface Drawn {
  nodes: CompiledNode[];
  edges: CompiledEdge[];
  enclosures: CompiledEnclosure[];
  frames: CompiledFrame[];
}

/**
 * The points an edge would take with another route form, and whether they fit: every leg kept,
 * and each end leg with an arrowhead long enough for it.
 */
export type Reroute = (edge: Edge, route: Route) => { points: Vec[]; fits: boolean };

/** Check the compiled drawing: accent overuse, overlaps, crossings, and enclosure intrusions. */
export function validate(scene: Scene, drawn: Drawn, reroute: Reroute, report: Report) {
  const { nodes, edges, enclosures, frames } = drawn;
  const accented = [...nodes, ...edges, ...enclosures, ...frames]
    .filter((element) => element.role === "accent" && !("passive" in element && element.passive))
    .map((element) => element.id);
  if (accented.length > 1)
    report(
      "ACCENT_OVERUSED",
      `${accented.join(", ")} all use the accent. Keep it on the one element that matters most.`,
      accented,
    );

  const nodeIndex = new SpatialIndex(nodes.map(rectsOf));
  for (const [i, j] of nodeIndex.pairs()) {
    const a = nodes[i] as CompiledNode;
    const b = nodes[j] as CompiledNode;
    if (a.passive || b.passive || (a.stepOnly && b.stepOnly)) continue;
    const marks = a.shape === "mark" && b.shape === "mark" && a.parent === b.parent;
    if ((a.parent || b.parent) && !marks) continue;
    const message = nodeOverlap(a, b);
    if (message) report("NODE_OVERLAP", message, [a.id, b.id]);
  }

  const titles = enclosures.map((e) =>
    e.titleRect ? inflate(e.titleRect, enclosure.titleClearance + 1) : undefined,
  );
  const titleIndex = new SpatialIndex(titles.map((t) => (t ? [t] : [])));

  const endOf = (p: PointLike) => {
    const el = elementOf(p);
    const ids = new Set(el ? [el.id] : []);
    if (el instanceof Node && el.membership) ids.add(el.membership.parent.id);
    return ids;
  };
  const routing = new Map<string, { edge: Edge; blocked: Blocked }>();
  scene.edges.forEach((edge, k) => {
    const compiled = edges[k];
    if (!compiled || compiled.passive) return;
    const from = endOf(edge.from);
    const to = endOf(edge.to);
    const self = elementOf(edge.from) !== undefined && elementOf(edge.from) === elementOf(edge.to);
    const last = compiled.points.length - 2;
    const bent = typeof edge.route === "object" && "bend" in edge.route && edge.route.bend !== 0;
    const accepts = (node: CompiledNode) => {
      if (node.shape === "mark" || node.passive) return false;
      if (compiled.stepOnly && node.stepOnly) return false;
      if (node.parent === undefined) return true;
      return [edge.from, edge.to].some((p) => {
        const el = elementOf(p);
        return el instanceof Node && el.membership?.parent.id === node.parent;
      });
    };
    const blocked: Blocked = (a, b) => {
      const hits = (rect: Rect | undefined) => rect !== undefined && segmentHitsRect(a, b, rect);
      const box = pointsBounds([a, b]) ?? zero;
      const node = (n: number) => nodes[n] as CompiledNode;
      return (
        nodeIndex.near(box).some((n) => accepts(node(n)) && rectsOf(node(n)).some(hits)) ||
        titleIndex
          .near(box)
          .some((k) => !(compiled.stepOnly && enclosures[k]?.stepOnly) && hits(titles[k]))
      );
    };
    routing.set(compiled.id, { edge, blocked });
    const checked = nodeIndex
      .near(pointsBounds(compiled.points) ?? zero)
      .map((n) => nodes[n] as CompiledNode)
      .filter(accepts);
    for (const node of checked) {
      const own = from.has(node.id) || to.has(node.id);
      const touches = (i: number) =>
        (own && (self || bent)) ||
        (i === 0 && from.has(node.id)) ||
        (i === last && to.has(node.id));
      for (let i = 0; i < compiled.points.length - 1; i++) {
        const a = compiled.points[i] as Vec;
        const b = compiled.points[i + 1] as Vec;
        const hit = touches(i) ? (node.labelRect ? [node.labelRect] : []) : rectsOf(node);
        const rect = hit.find((r) => segmentHitsRect(a, b, r));
        if (rect) {
          report(
            "EDGE_NODE_INTERSECTION",
            own && !touches(i)
              ? `${compiled.id} runs through its own end ${node.id}. Use a straight route or another route form.`
              : `${compiled.id} ${legName(compiled, i)} crosses ${node.id} (${spanOf(rect)}). ${routeHint(edge, compiled, i, rect, blocked, reroute, `move ${node.id}`)}`,
            [compiled.id, node.id],
          );
          break;
        }
      }
    }
  });

  const labels = edges.flatMap((e) => e.labels.map((l) => ({ edge: e, label: l })));
  const edgeIndex = new SpatialIndex(edges.map((e) => [pointsBounds(e.points) ?? zero]));
  for (const { edge, label } of labels) {
    for (const n of nodeIndex.near(label.rect)) {
      const node = nodes[n] as CompiledNode;
      if (node.passive || (edge.stepOnly && node.stepOnly)) continue;
      const o = rectsOf(node)
        .map((r) => overlap(r, label.rect))
        .find(Boolean);
      if (o)
        report(
          "LABEL_OVERLAP",
          `${edge.id} label "${textOf(label)}" overlaps ${node.id} by ${sizeOf(o)}. Move the label ${moveText(clearingMove(boundsOf(node), label.rect, clearance.label))} ${moveLabel}.`,
          [edge.id, node.id],
        );
    }
    for (const k of titleIndex.near(label.rect)) {
      const e = enclosures[k] as CompiledEnclosure;
      if (!e.titleRect || (edge.stepOnly && e.stepOnly)) continue;
      const o = overlap(e.titleRect, label.rect);
      if (o)
        report(
          "LABEL_OVERLAP",
          `${edge.id} label "${textOf(label)}" overlaps the title of ${e.id} by ${sizeOf(o)}. Move the label ${moveText(clearingMove(e.titleRect, label.rect, clearance.label))} ${moveLabel}, or move the title with titleCorner.`,
          [edge.id, e.id],
        );
    }
    for (const k of edgeIndex.near(label.rect)) {
      const other = edges[k] as CompiledEdge;
      if (other === edge || other.passive || (other.stepOnly && edge.stepOnly)) continue;
      for (let i = 0; i < other.points.length - 1; i++)
        if (segmentHitsRect(other.points[i] as Vec, other.points[i + 1] as Vec, label.rect)) {
          report(
            "LABEL_OVERLAP",
            `${edge.id} label "${textOf(label)}" is crossed by ${other.id} ${legName(other, i)}. ${labelClearOf(other, i, label.rect)}`,
            [edge.id, other.id],
          );
          break;
        }
    }
  }
  const labelIndex = new SpatialIndex(labels.map(({ label }) => [label.rect]));
  for (const [i, j] of labelIndex.pairs()) {
    const a = labels[i];
    const b = labels[j];
    if (!a || !b || (a.edge.stepOnly && b.edge.stepOnly)) continue;
    const o = overlap(a.label.rect, b.label.rect);
    if (o)
      report(
        "LABEL_OVERLAP",
        `Labels "${textOf(a.label)}" (${a.edge.id}) and "${textOf(b.label)}" (${b.edge.id}) overlap by ${sizeOf(o)}. Move "${textOf(b.label)}" ${moveText(clearingMove(a.label.rect, b.label.rect, clearance.label))}, or "${textOf(a.label)}" the other way, ${moveLabel}.`,
        [a.edge.id, b.edge.id],
      );
  }

  const apart = (e: CompiledEnclosure) => (other: { stepOnly?: true }) =>
    !(e.stepOnly && other.stepOnly);
  const titleHint: TitleHint = (edge, i, title) => {
    const known = routing.get(edge.id);
    return known
      ? routeHint(
          known.edge,
          edge,
          i,
          title,
          known.blocked,
          reroute,
          "move the title with titleCorner",
        )
      : undefined;
  };
  const near = <T>(items: T[], index: SpatialIndex, rect: Rect | undefined) =>
    rect ? index.near(rect).map((k) => items[k] as T) : [];
  enclosures.forEach((e, k) => {
    const crossing = near(edges, edgeIndex, titles[k]).filter(apart(e));
    for (const [message, ids] of titleCrossings(e, crossing, titleHint))
      report("ENCLOSURE_TITLE_CROSSED", message, ids);
  });
  scene.enclosures.forEach((e, k) => {
    const compiled = enclosures[k];
    if (!compiled) return;
    const members = new Set(memberIds(e));
    const close = near(nodes, nodeIndex, compiled.rect).filter(apart(compiled));
    for (const [message, ids] of intrusions(compiled, members, close))
      report("ENCLOSURE_INTRUSION", message, ids);
  });
}

/** The smallest rectangle around a route's points, or undefined for none. */
function pointsBounds(points: Vec[]): Rect | undefined {
  return union(points.map((p) => ({ ...p, width: 0, height: 0 })));
}

/** The rectangles a node paints: its shape, and its label when the label sits outside it. */
function rectsOf(node: CompiledNode): Rect[] {
  return node.labelRect ? [node.rect, node.labelRect] : [node.rect];
}

/** Everything a node paints, as one rectangle. */
function boundsOf(node: CompiledNode): Rect {
  return union(rectsOf(node)) ?? node.rect;
}

/** An overlap's size as a message gives it, such as "12 × 40". */
function sizeOf(o: { width: number; height: number }): string {
  return `${round(o.width)} × ${round(o.height)}`;
}

/** Where a rectangle spans, in whole units that still cover it, as a message gives it. */
function spanOf(r: Rect): string {
  const [x0, y0] = [Math.floor(r.x), Math.floor(r.y)];
  const [x1, y1] = [Math.ceil(r.x + r.width), Math.ceil(r.y + r.height)];
  return `x ${x0} to ${x1}, y ${y0} to ${y1}`;
}

/** A clearing move as a phrase, such as "right 28 or down 56". */
function moveText(move: ReturnType<typeof clearingMove>): string {
  return `${move.x.dir} ${move.x.by} or ${move.y.dir} ${move.y.by}`;
}

/** Whether a leg runs straight across or straight down: "x" for a vertical one. */
function legAxis(edge: CompiledEdge, i: number): "x" | "y" | undefined {
  const a = edge.points[i] as Vec;
  const b = edge.points[i + 1] as Vec;
  if (edge.radius === 0) return;
  if (Math.abs(a.x - b.x) < 0.01) return "x";
  if (Math.abs(a.y - b.y) < 0.01) return "y";
}

/** A leg of an edge as a message names it, with its line when it is straight across or down. */
function legName(edge: CompiledEdge, i: number): string {
  const axis = legAxis(edge, i);
  const at = edge.points[i] as Vec;
  return axis ? `segment ${i} at ${axis} = ${round(at[axis])}` : `segment ${i}`;
}

/** How far a label must move to clear the leg that crosses it, as the fix in a message. */
function labelClearOf(edge: CompiledEdge, i: number, label: Rect): string {
  const axis = legAxis(edge, i);
  if (!axis) return `Move the label ${moveLabel}.`;
  const line = (edge.points[i] as Vec)[axis];
  const start = axis === "x" ? label.x : label.y;
  const size = axis === "x" ? label.width : label.height;
  const after = Math.ceil(line + clearance.label - start);
  const before = Math.ceil(start + size - (line - clearance.label));
  const [forward, back] = axis === "x" ? ["right", "left"] : ["down", "up"];
  return `Move the label ${forward} ${after} or ${back} ${before} ${moveLabel}.`;
}

/** How many clearances further out a route hint tries, on each side, when nearer routes fail. */
const hintSteps = [0, 1, 2, 3, 4];

/**
 * The fix for an edge whose `leg` crosses `obstacle`: a `viaX` or `viaY` route that clears it and
 * is not `blocked`, or the route form to change, then `other`, the fix that moves the obstacle.
 */
function routeHint(
  edge: Edge,
  compiled: CompiledEdge,
  leg: number,
  obstacle: Rect,
  blocked: Blocked,
  reroute: Reroute,
  other: string,
): string {
  const r = edge.route;
  if (typeof r === "object" && "bend" in r && r.bend) return `Change its bend, or ${other}.`;
  if (typeof r === "object" && "loop" in r) return `Loop on another side, or ${other}.`;
  if (typeof r === "object" && "via" in r) return `Move the points of its via route, or ${other}.`;
  const g = clearance.edge;
  const wide = inflate(obstacle, g + 1);
  const clear = ({ points, fits }: ReturnType<Reroute>) =>
    fits &&
    points
      .slice(1)
      .every(
        (b, k) => !segmentHitsRect(points[k] as Vec, b, wide) && !blocked(points[k] as Vec, b),
      );
  const mid = pointsBounds(compiled.points) ?? obstacle;
  const sides = (low: number, high: number, center: number) =>
    [
      [Math.floor(low - g), -1],
      [Math.ceil(high + g), 1],
    ]
      .sort(([a = 0], [b = 0]) => Math.abs(a - center) - Math.abs(b - center))
      .map(([at = 0, dir = 1]) => hintSteps.map((n) => at + dir * n * g));
  const xs = sides(obstacle.x, obstacle.x + obstacle.width, mid.x + mid.width / 2);
  const ys = sides(obstacle.y, obstacle.y + obstacle.height, mid.y + mid.height / 2);
  const across = legAxis(compiled, leg) === "y";
  const tries: Array<["viaX" | "viaY", number[][]]> = across
    ? [
        ["viaY", ys],
        ["viaX", xs],
      ]
    : [
        ["viaX", xs],
        ["viaY", ys],
      ];
  for (const [key, sidesOf] of tries) {
    const fit = sidesOf.flatMap(
      (values) =>
        values.find((v) => clear(reroute(edge, key === "viaX" ? { viaX: v } : { viaY: v }))) ?? [],
    );
    if (fit.length)
      return `Route it with ${fit.map((v) => `{ ${key}: ${v} }`).join(" or ")}, or ${other}.`;
  }
  return `Route it around with { via: [points] }, or ${other}.`;
}

/** The overlap of two nodes and the move that parts them, as a message, or undefined. */
export function nodeOverlap(a: CompiledNode, b: CompiledNode): string | undefined {
  const o = rectsOf(a)
    .flatMap((r) => rectsOf(b).map((q) => overlap(r, q)))
    .find(Boolean);
  if (!o) return;
  if (a.shape === "mark" && b.shape === "mark")
    return `${a.id} and ${b.id} overlap by ${sizeOf(o)}. Mark text that does not overlap.`;
  const move = moveText(clearingMove(boundsOf(a), boundsOf(b), clearance.shape));
  return `${a.id} and ${b.id} overlap by ${sizeOf(o)}. Move ${b.id} ${move}, or ${a.id} the other way, to leave a ${clearance.shape}-unit gap.`;
}

/** Whether a segment from `a` to `b` hits a shape or title an edge must keep clear of. */
type Blocked = (a: Vec, b: Vec) => boolean;

/** The fix for an edge whose `leg` crosses an enclosure title, when one is known. */
export type TitleHint = (edge: CompiledEdge, leg: number, title: Rect) => string | undefined;

/** The edges that cross an enclosure's title, each as a message and the ids it is about. */
export function titleCrossings(
  e: CompiledEnclosure,
  edges: CompiledEdge[],
  hint?: TitleHint,
): Array<[string, string[]]> {
  const title = e.titleRect;
  if (!title) return [];
  const clear = inflate(title, enclosure.titleClearance + 1);
  return edges.flatMap((edge): Array<[string, string[]]> => {
    const i = edge.points
      .slice(1)
      .findIndex((b, k) => segmentHitsRect(edge.points[k] as Vec, b, clear));
    if (i < 0) return [];
    const fix = hint?.(edge, i, title) ?? "Move the title with titleCorner, or move the edge.";
    return [
      [
        `${edge.id} ${legName(edge, i)} crosses the title of ${e.id} (${spanOf(title)}). ${fix}`,
        [edge.id, e.id],
      ],
    ];
  });
}

/**
 * The shapes that are not members of an enclosure but overlap its boundary, each as a message
 * and the ids it is about. `members` holds the ids of the members, nested ones included.
 */
export function intrusions(
  e: CompiledEnclosure,
  members: ReadonlySet<string>,
  nodes: CompiledNode[],
): Array<[string, string[]]> {
  return nodes.flatMap((node): Array<[string, string[]]> => {
    if (members.has(node.id) || node.passive) return [];
    if (node.parent !== undefined && members.has(node.parent)) return [];
    const o = rectsOf(node)
      .filter((r) => !contains(r, e.rect))
      .map((r) => overlap(r, e.rect))
      .find(Boolean);
    if (!o) return [];
    const move = moveText(clearingMove(e.rect, boundsOf(node), clearance.shape));
    return [
      [
        `${node.id} is not a member of ${e.id} but overlaps its boundary by ${sizeOf(o)}. Move it ${move} to clear ${e.id}, or add it to the members.`,
        [node.id, e.id],
      ],
    ];
  });
}

/** How far apart two lines may be and still count as one. */
const collinear = 0.5;
/** The longest stretch two edges may share before they read as one line. */
const sharedLimit = 4;

/**
 * Report edges that share a stretch of line, compared on their routes before arrowheads cut them
 * back. A fork or a merge reads well: shared from the start or to the end, with both going on.
 */
export function checkOverlaps(edges: CompiledEdge[], routes: Vec[][], report: Report) {
  const boxes = edges.map((_, i) => inflate(pointsBounds(routes[i] ?? []) ?? zero, collinear));
  for (const [i, j] of new SpatialIndex(boxes.map((box) => [box])).pairs()) {
    const a = edges[i] as CompiledEdge;
    const b = edges[j] as CompiledEdge;
    if (a.passive || b.passive || (a.stepOnly && b.stepOnly)) continue;
    if (!touching(boxes[i] ?? zero, boxes[j] ?? zero)) continue;
    const shared = sharedStretch(routes[i] ?? [], routes[j] ?? []);
    if (shared > sharedLimit)
      report(
        "EDGE_OVERLAP",
        `${a.id} and ${b.id} run on top of each other for ${round(shared)} units, so they read as one line. Give one the route { bend: units }, attach one at a port(), or draw one edge with tail: "filled". Edges in one gutter can run apart, such as at g.gutterX(0).offset(8, 0).`,
        [a.id, b.id],
      );
  }
}

/** The longest stretch two routes share that is neither a fork nor a merge, or 0. */
function sharedStretch(a: Vec[], b: Vec[]): number {
  if (a.length < 2 || b.length < 2) return 0;
  const stretches: Array<{ length: number; onA: number[]; onB: number[] }> = [];
  let startA = 0;
  for (let i = 0; i < a.length - 1; i++) {
    const p = a[i] as Vec;
    const q = a[i + 1] as Vec;
    const legA = distance(p, q);
    const ux = (q.x - p.x) / (legA || 1);
    const uy = (q.y - p.y) / (legA || 1);
    const across = (v: Vec) => Math.abs((v.x - p.x) * uy - (v.y - p.y) * ux);
    const along = (v: Vec) => (v.x - p.x) * ux + (v.y - p.y) * uy;
    let startB = 0;
    for (let j = 0; j < b.length - 1; j++) {
      const r = b[j] as Vec;
      const t = b[j + 1] as Vec;
      const legB = distance(r, t);
      if (legA > 0 && legB > 0 && across(r) <= collinear && across(t) <= collinear) {
        const lo = Math.max(0, Math.min(along(r), along(t)));
        const hi = Math.min(legA, Math.max(along(r), along(t)));
        const onB = [startB + Math.abs(lo - along(r)), startB + Math.abs(hi - along(r))];
        if (hi - lo > sharedLimit)
          stretches.push({ length: hi - lo, onA: [startA + lo, startA + hi], onB });
      }
      startB += legB;
    }
    startA += legA;
  }
  if (stretches.length === 0) return 0;
  const lengthA = pathLength(a);
  const lengthB = pathLength(b);
  const parts = (common: number) =>
    common < Math.min(lengthA, lengthB) - collinear ? common + collinear : 0;
  const fork = parts(commonStart(a, b));
  const merge = parts(commonStart([...a].reverse(), [...b].reverse()));
  const shared = stretches.filter(
    ({ onA, onB }) =>
      !(Math.max(...onA, ...onB) <= fork) &&
      !(Math.min(...onA) >= lengthA - merge && Math.min(...onB) >= lengthB - merge),
  );
  return Math.max(0, ...shared.map((x) => x.length));
}

/** An empty rectangle at the origin, for a route with no points. */
const zero: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Whether two rectangles meet, edges included. */
function touching(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

/** How far two routes run together from their first points, in the same direction. */
function commonStart(a: Vec[], b: Vec[]): number {
  if (distance(a[0] as Vec, b[0] as Vec) > collinear) return 0;
  const end = Math.min(pathLength(a), pathLength(b));
  const cuts = new Set<number>([end]);
  for (const route of [a, b]) {
    let at = 0;
    for (let i = 0; i < route.length - 1; i++) {
      at += distance(route[i] as Vec, route[i + 1] as Vec);
      if (at < end) cuts.add(at);
    }
  }
  let common = 0;
  for (const at of [...cuts].sort((x, y) => x - y)) {
    if (distance(pointAlong(a, at), pointAlong(b, at)) > collinear) return common;
    common = at;
  }
  return common;
}

/** The direct members of every container, by id. Steps expand them recursively. */
export function groupsOf(scene: Scene): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  const add = (id: string, members: ReadonlyArray<{ id: string }>) => {
    groups[id] = [...(groups[id] ?? []), ...members.map((m) => m.id)];
  };
  for (const e of scene.enclosures) add(e.id, e.members);
  for (const s of scene.grids) add(s.id, s.children);
  for (const [container, members] of scene.groups) add(container.id, members);
  for (const node of scene.nodes) if (node.members.length) add(node.id, node.members);
  return groups;
}

/** The ids of an enclosure's members, with grids and nested enclosures expanded. */
function memberIds(e: Enclosure): string[] {
  const walk = (el: Element): string[] =>
    el instanceof Grid
      ? [el.id, ...el.children.flatMap(walk)]
      : el instanceof Enclosure
        ? [el.id, ...el.members.flatMap(walk)]
        : [el.id];
  return e.members.flatMap(walk);
}

/** An edge label on one line, as messages quote it. */
function textOf(label: CompiledLabel): string {
  return label.lines.map((l) => l.text).join(" ");
}
