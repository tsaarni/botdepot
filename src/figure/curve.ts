/** Points along lines and curves. */

export interface Vec {
  x: number;
  y: number;
}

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

export const distance = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y);
export const between = (a: Vec, b: Vec, share: number): Vec => ({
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
