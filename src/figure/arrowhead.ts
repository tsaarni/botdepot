/** The barbed arrowhead of diagrams and animations: a tip, two barbs, and a notch that the line ends in. */
import type { Vec } from "./curve.ts";

/** Its length and width, and how far the notch reaches back, as a share of its length. */
const head = { length: 10, width: 8, notch: 0.72 };

/** `far` units behind `tip` on the way from `from`, and `side` units to the right of that way. */
function behind(tip: Vec, from: Vec, far: number, side: number): Vec {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const [ux, uy] = [(tip.x - from.x) / length, (tip.y - from.y) / length];
  return { x: tip.x - ux * far - uy * side, y: tip.y - uy * far + ux * side };
}

/** How long the head of a line of `length` units is; short lines get a smaller one. */
const headLength = (length: number): number => Math.min(head.length, length * 0.6);

/** The corners of the head at `tip` of a line of `length` units that comes from `from`: the tip, a barb, the notch, and the other barb. */
export function headCorners(
  tip: Vec,
  from: Vec,
  length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1,
): [Vec, Vec, Vec, Vec] {
  const own = headLength(length);
  return [
    tip,
    behind(tip, from, own, head.width / 2),
    behind(tip, from, own * head.notch, 0),
    behind(tip, from, own, -head.width / 2),
  ];
}

/** Where a line to `tip` ends, so that it never shows past its head. */
export function lineEnd(
  tip: Vec,
  from: Vec,
  kind: "filled" | "open" = "filled",
  length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1,
): Vec {
  return behind(tip, from, headLength(length) * (kind === "filled" ? 0.55 : 0.08), 0);
}
