/** The SVG paths that animation scripts write, and what the recorder does to lines of points. */
import { between, boundsOf, curve, distance, type Vec } from "../../figure/curve.ts";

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
