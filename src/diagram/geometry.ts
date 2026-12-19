/** Plain geometry in SVG user units: x grows rightward, y grows downward. */

/** A point or a direction. */
export interface Vec {
  x: number;
  y: number;
}

/** An axis-aligned rectangle from its top-left corner. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A side of a rectangle, where ports sit and edges attach. */
export type Side = "top" | "bottom" | "left" | "right";

/** The named points on a rectangle that elements expose, such as `el.topLeft`. */
export const ANCHORS = [
  "center",
  "top",
  "bottom",
  "left",
  "right",
  "topLeft",
  "topRight",
  "bottomLeft",
  "bottomRight",
] as const;
/** The name of one of the `ANCHORS`. */
export type AnchorName = (typeof ANCHORS)[number];

/** The smallest rectangle that covers every given one, or undefined for none. */
export function union(rects: Rect[]): Rect | undefined {
  if (rects.length === 0) return;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Round to hundredths, the precision a compiled drawing keeps. */
export function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Every number in a value rounded to hundredths, the precision a compiled drawing keeps. */
export function rounded<T>(value: T): T {
  if (typeof value === "number") return round(value) as T;
  if (Array.isArray(value)) return value.map(rounded) as T;
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rounded(v)])) as T;
  return value;
}
