/**
 * The outlines of drawn shapes as SVG path data. The web app's views and the picture writer
 * draw with the same functions, so a shape looks the same in both.
 */
import type { Rect, Vec } from "./geometry.ts";
import { cylinderCap, fragment, shapes } from "./metrics.ts";

/** A polyline whose bends are rounded by up to `radius`. */
export function roundedPath(points: Vec[], radius: number): string {
  const first = points[0];
  if (!first) return "";
  let d = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1] as Vec;
    const at = points[i] as Vec;
    const next = points[i + 1] as Vec;
    const inLen = Math.hypot(at.x - prev.x, at.y - prev.y);
    const outLen = Math.hypot(next.x - at.x, next.y - at.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 0.5) {
      d += `L${at.x} ${at.y}`;
      continue;
    }
    const a = { x: at.x - ((at.x - prev.x) / inLen) * r, y: at.y - ((at.y - prev.y) / inLen) * r };
    const b = {
      x: at.x + ((next.x - at.x) / outLen) * r,
      y: at.y + ((next.y - at.y) / outLen) * r,
    };
    d += `L${a.x} ${a.y}Q${at.x} ${at.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1] as Vec;
  return `${d}L${last.x} ${last.y}`;
}

/** Points as the `points` attribute of a polygon or polyline. */
export function pointList(points: Vec[]): string {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

/** A horizontal line across a rectangle at `y`, such as a record's title divider. */
export function rule(r: Rect, y: number): string {
  return `M${r.x} ${y}H${r.x + r.width}`;
}

/** Straight segments, such as a record's hairlines between cells. */
export function segments(lines: Array<[Vec, Vec]>): string {
  return lines.map(([a, b]) => `M${a.x} ${a.y}L${b.x} ${b.y}`).join("");
}

/** A timeline value's band: a rectangle whose two ends come to a point. */
export function band(r: Rect, slant: number): Vec[] {
  const k = Math.min(slant, r.width / 2);
  const mid = r.y + r.height / 2;
  const right = r.x + r.width;
  const bottom = r.y + r.height;
  return [
    { x: r.x, y: mid },
    { x: r.x + k, y: r.y },
    { x: right - k, y: r.y },
    { x: right, y: mid },
    { x: right - k, y: bottom },
    { x: r.x + k, y: bottom },
  ];
}

/** Lines that rise to the right at 45 degrees, `gap` apart, cut to a rectangle: a hatch. */
export function hatch(r: Rect, gap: number): Array<[Vec, Vec]> {
  const right = r.x + r.width;
  const bottom = r.y + r.height;
  const lines: Array<[Vec, Vec]> = [];
  for (let start = r.x - r.height + gap; start < right; start += gap) {
    const from = start < r.x ? { x: r.x, y: bottom - (r.x - start) } : { x: start, y: bottom };
    const end = start + r.height;
    const to = end > right ? { x: right, y: r.y + (end - right) } : { x: end, y: r.y };
    if (to.x - from.x > 0.5) lines.push([from, to]);
  }
  return lines;
}

/** A cylinder's caps: the ellipse of the top cap, and the center of the bottom curve. */
function cylinderCaps(r: Rect) {
  const ry = cylinderCap(r.width);
  const rx = r.width / 2;
  return { cx: r.x + rx, top: r.y + ry, bottom: r.y + r.height - ry, rx, ry };
}

/** A cylinder: its body with the bottom curve, and the ellipse of its top cap. */
export function cylinder(r: Rect) {
  const { cx, top, bottom, rx, ry } = cylinderCaps(r);
  const { x, width: w } = r;
  return {
    body: `M${x} ${top}A${rx} ${ry} 0 0 1 ${x + w} ${top}V${bottom}A${rx} ${ry} 0 0 1 ${x} ${bottom}Z`,
    cap: { cx, cy: top, rx, ry },
  };
}

/** A queue's caps: the ellipse of its right cap, and the center of its left curve. */
function queueCaps(r: Rect) {
  const rx = cylinderCap(r.height);
  const ry = r.height / 2;
  return { left: r.x + rx, right: r.x + r.width - rx, cy: r.y + ry, rx, ry };
}

/** A queue, a cylinder on its side: its body with the left curve, and its right cap. */
export function queue(r: Rect) {
  const { left, right, cy, rx, ry } = queueCaps(r);
  const { y, height: h } = r;
  return {
    body: `M${left} ${y}H${right}A${rx} ${ry} 0 0 1 ${right} ${y + h}H${left}A${rx} ${ry} 0 0 1 ${left} ${y}Z`,
    cap: { cx: right, cy, rx, ry },
  };
}

/** An input or output's parallelogram, as points: its top edge shifted right by the slant. */
export function parallelogram(r: Rect): Vec[] {
  const { x, y, width: w, height: h } = r;
  const s = shapes.io.slant;
  return [
    { x: x + s, y },
    { x: x + w, y },
    { x: x + w - s, y: y + h },
    { x, y: y + h },
  ];
}

/**
 * A document's wavy bottom as one cubic curve, from its bottom-right corner to its bottom-left.
 * It crosses the bottom line at the middle, rises on the right half, and dips on the left half.
 */
function wave(r: Rect): [Vec, Vec, Vec, Vec] {
  const { x, y, width: w, height: h } = r;
  const k = shapes.doc.wave * 2 * Math.sqrt(3);
  return [
    { x: x + w, y: y + h },
    { x: x + (2 * w) / 3, y: y + h - k },
    { x: x + w / 3, y: y + h + k },
    { x, y: y + h },
  ];
}

/** A document: a page whose bottom is a wave. */
export function page(r: Rect): string {
  const { x, y, width: w } = r;
  const [, c1, c2, end] = wave(r);
  return `M${x} ${y}H${x + w}V${r.y + r.height}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}Z`;
}

/** How much wider and taller a stack of replicas is than the shape in front. */
export function stackRoom(replicas = 1): number {
  return (replicas - 1) * shapes.stack.offset;
}

/**
 * The rectangles of a stack of replicas, from the one at the back to the one in front. Each one
 * behind sits up and to the right of the one before. One replica is the rectangle itself.
 */
export function stack(r: Rect, replicas = 1): Rect[] {
  const o = shapes.stack.offset;
  const extra = stackRoom(replicas);
  return Array.from({ length: replicas }, (_, i) => ({
    x: r.x + extra - i * o,
    y: r.y + i * o,
    width: r.width - extra,
    height: r.height - extra,
  }));
}

/** A stick figure: its head as a circle, and its body, arms, and legs as one path. */
export function actor(r: Rect) {
  const cx = r.x + r.width / 2;
  const y = r.y;
  return {
    head: { cx, cy: y + 6.5, r: 5.5 },
    body: `M${cx} ${y + 12}V${y + 22}M${cx - 8} ${y + 15.5}H${cx + 8}M${cx} ${y + 22}L${cx - 6.5} ${y + 30}M${cx} ${y + 22}L${cx + 6.5} ${y + 30}`,
  };
}

/** A closed polygon as path data. */
function closed(points: Vec[]): string {
  return `${points.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join("")}Z`;
}

/** A note's outline: a rectangle with its top-right corner cut by the fold. */
function noteOutline(r: Rect): Vec[] {
  const { x, y, width: w, height: h } = r;
  const f = shapes.note.fold;
  return [
    { x, y },
    { x: x + w - f, y },
    { x: x + w, y: y + f },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

/** A note: its outline with the top-right corner cut, and the folded corner. */
export function note(r: Rect) {
  const { x, y, width: w } = r;
  const f = shapes.note.fold;
  return { body: closed(noteOutline(r)), fold: `M${x + w - f} ${y}V${y + f}H${x + w}` };
}

/** A decision's diamond, as polygon points. */
export function diamond(r: Rect): Vec[] {
  const { x, y, width: w, height: h } = r;
  return [
    { x: x + w / 2, y },
    { x: x + w, y: y + h / 2 },
    { x: x + w / 2, y: y + h },
    { x, y: y + h / 2 },
  ];
}

/** Where a warning badge sits: on the element's top-right corner. */
export function badgeCenter(r: Rect): Vec {
  return { x: r.x + r.width - 2, y: r.y + 2 };
}

/** The exclamation mark inside a warning badge centered at `c`. */
export function badgeMark(c: Vec): string {
  return `M${c.x} ${c.y - 3.5}V${c.y + 0.5}M${c.x} ${c.y + 3.2}V${c.y + 3.3}`;
}

/** A sequence fragment's operator tab, with its slanted lower-right corner. */
export function fragmentTab(r: Rect): string {
  const s = fragment.slant;
  return `M${r.x} ${r.y}H${r.x + r.width}V${r.y + r.height - s}L${r.x + r.width - s} ${r.y + r.height}H${r.x}Z`;
}

/** A rectangle grown by `pad` on every side; a negative pad shrinks it. */
export function outline(r: Rect, pad: number): Rect {
  return { x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad };
}
