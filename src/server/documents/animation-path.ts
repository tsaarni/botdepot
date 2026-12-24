/** Geometry of an animation's stage: points along lines and curves, and the SVG paths that scripts write. */
import type { Vec } from "../../diagram-next/types.ts";

/** Opposite corners of what is around a thing. */
export interface Bounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function boundsOf(points: readonly Vec[]): Bounds {
  const bounds = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  for (const { x, y } of points) {
    bounds.x1 = Math.min(bounds.x1, x);
    bounds.y1 = Math.min(bounds.y1, y);
    bounds.x2 = Math.max(bounds.x2, x);
    bounds.y2 = Math.max(bounds.y2, y);
  }
  return bounds;
}

const distance = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);
const between = (a: Vec, b: Vec, share: number): Vec => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y + (b.y - a.y) * share,
});

/**
 * The control point of a curve from `a` to `b` whose middle is `bend` units left of the straight
 * line, as `bend` curves an edge of a diagram.
 */
export function control(a: Vec, b: Vec, bend: number): Vec {
  const length = distance(a, b) || 1;
  return {
    x: (a.x + b.x) / 2 + ((b.y - a.y) / length) * bend * 2,
    y: (a.y + b.y) / 2 - ((b.x - a.x) / length) * bend * 2,
  };
}

/** The point at the share `t` of the curve from `a` to `b` with the control point `k`. */
export function curvePoint(a: Vec, k: Vec, b: Vec, t: number): Vec {
  return between(between(a, k, t), between(k, b, t), t);
}

/** The curve as `parts` straight pieces; one piece when it is straight. */
export function curve(a: Vec, k: Vec, b: Vec, parts = 24): Vec[] {
  const middle = between(a, b, 0.5);
  if (distance(k, middle) < 0.01) return [a, b];
  return Array.from({ length: parts + 1 }, (_, i) => curvePoint(a, k, b, i / parts));
}

/** A polyline with its corners rounded as the renderer of diagrams does. */
export function roundCorners(points: readonly Vec[], radius: number): Vec[] {
  return points.flatMap((p, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    if (!before || !after) return [p];
    const [back, on] = [distance(p, before), distance(p, after)];
    const r = Math.min(radius, back / 2, on / 2);
    if (!r) return [p];
    return curve(between(p, before, r / back), p, between(p, after, r / on), 4);
  });
}

/** `parts + 1` points at even distances along the polyline `points`. */
export function sample(points: readonly Vec[], parts: number): Vec[] {
  const [first] = points;
  if (!first) return [];
  const lengths = points.slice(1).map((p, i) => distance(points[i] as Vec, p));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let piece = 0;
  let passed = 0;
  return Array.from({ length: parts + 1 }, (_, i) => {
    const at = (total * i) / parts;
    while (piece < lengths.length - 1 && passed + (lengths[piece] as number) < at) {
      passed += lengths[piece] as number;
      piece += 1;
    }
    const [a, b] = [points[piece] as Vec, points[piece + 1] ?? first];
    return between(a, b, Math.min(1, (at - passed) / (lengths[piece] || 1)));
  });
}

/** `points` without those that lie on the way between their neighbors. */
export function straighten(points: readonly Vec[]): Vec[] {
  const kept: Vec[] = [];
  for (const [i, p] of points.entries()) {
    const [a, b] = [kept.at(-1), points[i + 1]];
    const detour = a && b ? distance(a, p) + distance(p, b) - distance(a, b) : 1;
    if (detour > 0.001) kept.push(p);
  }
  return kept;
}

/** How many numbers each command of an SVG path takes. */
const ARGUMENTS: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

/**
 * Reads the SVG path `d`: `data` is the same path written with absolute coordinates, and `points`
 * are its ends and the control points around its curves. Undefined for anything that is not a path
 * or has no length.
 */
export function readPath(d: string): { data: string; points: Vec[] } | undefined {
  let place = 0;
  const next = (pattern: RegExp) => {
    pattern.lastIndex = place;
    const found = pattern.exec(d);
    if (!found) return undefined;
    place = pattern.lastIndex;
    return found[1] as string;
  };
  const points: Vec[] = [];
  const data: string[] = [];
  let at: Vec = { x: 0, y: 0 };
  let start = at;
  let command = "";
  while (/[^\s,]/.test(d.slice(place))) {
    const letter = next(/[\s,]*([a-z])/iy);
    // More pairs after a move are lines, and nothing can follow a close.
    if (letter) command = letter;
    else if (/m/i.test(command)) command = command === "M" ? "L" : "l";
    else if (/z/i.test(command)) return;
    const name = command.toUpperCase();
    const count = ARGUMENTS[name];
    if (count === undefined || (!data.length && name !== "M")) return;
    const own = Array.from({ length: count }, (_, k) =>
      // The flags of an arc need no space after them.
      Number(next(name === "A" && (k === 3 || k === 4) ? /[\s,]*([01])/y : NUMBER) ?? Number.NaN),
    );
    if (!own.every((value) => Math.abs(value) < 10_000)) return;
    const from = command === name ? { x: 0, y: 0 } : at;
    const values = own.map((value, k) => {
      if (name === "A" && k < 5) return value;
      const isY = name === "V" || (name !== "H" && (name === "A" ? k === 6 : k % 2 === 1));
      return coordinate(value + (isY ? from.y : from.x));
    });
    data.push(name + values.join(" "));
    if (name === "Z") at = start;
    else {
      const last = values.at(-1) as number;
      at = {
        x: name === "V" ? at.x : name === "H" ? last : (values.at(-2) as number),
        y: name === "H" ? at.y : last,
      };
      if (name === "C" || name === "S" || name === "Q")
        for (let k = 0; k < values.length - 2; k += 2)
          points.push({ x: values[k] as number, y: values[k + 1] as number });
    }
    points.push(at);
    if (name === "M") start = at;
  }
  const { x1, y1, x2, y2 } = boundsOf(points);
  return points.length > 1 && x2 - x1 + (y2 - y1) > 0 ? { data: data.join(""), points } : undefined;
}

const NUMBER = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy;

/** A number for the stage, to a hundredth of a unit. */
export const coordinate = (value: number) => Math.round(value * 100) / 100;
