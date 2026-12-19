/**
 * Plane geometry on points, rectangles, and segments, shared by layout, routing, checks, and
 * rendering. Also where an enclosure's title chip sits, which routing avoids and rendering draws.
 */
import { chip } from "./style.ts";
import type { Frame, Rect, Vec } from "./types.ts";

export const center = (r: Rect): Vec => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** `r` grown by `d` on every side; a negative `d` shrinks it. */
export const inflate = (r: Rect, d: number): Rect => ({
  x: r.x - d,
  y: r.y - d,
  w: r.w + 2 * d,
  h: r.h + 2 * d,
});

/** Whether two rectangles share area; touching edges do not count. */
export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Parameter t along p→q where it crosses segment a→b, if it does. */
export function intersect(p: Vec, q: Vec, a: Vec, b: Vec): number | undefined {
  const d = (q.x - p.x) * (b.y - a.y) - (q.y - p.y) * (b.x - a.x);
  if (Math.abs(d) < 1e-9) return undefined;
  const t = ((a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x)) / d;
  const u = ((a.x - p.x) * (q.y - p.y) - (a.y - p.y) * (q.x - p.x)) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : undefined;
}

/** Whether segment p→q passes through rectangle r. */
export function segmentHits(p: Vec, q: Vec, r: Rect): boolean {
  const inside = (v: Vec) => v.x > r.x && v.x < r.x + r.w && v.y > r.y && v.y < r.y + r.h;
  if (inside(p) || inside(q)) return true;
  const c = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
  return c.some((v, i) => intersect(p, q, v, c[(i + 1) % 4] as Vec) !== undefined);
}

/** Where an enclosure's title chip is drawn, or undefined when it has none. */
export function chipRect(f: Frame): Rect | undefined {
  if (!f.title || !f.titleW || f.tab) return undefined;
  return { x: f.rect.x + chip.inset, y: f.rect.y - chip.h / 2, w: f.titleW, h: chip.h };
}
