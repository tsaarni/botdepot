/** Pointers, braces, and notes of an animation: how large they are, how they are drawn, and where a note is clear. */

import { readingWidth } from "../../diagram-next/style.ts";
import { headCorners, lineEnd } from "../../figure/arrowhead.ts";
import { type Bounds, between, sample, type Vec } from "../../figure/curve.ts";
import type { PointerItem, Side } from "../../figure/recording.ts";
import { looks } from "./animation-looks.ts";

/** How far an arrow and a brace reach from what they are at, without the label. */
const DEPTH = { arrow: 17, brace: 10 };
/** Between that and the label, above or below it and beside it. */
const LABEL_GAP = { vertical: 2, horizontal: 5 };
/** The least width of an arrow. */
const ARROW_WIDTH = 10;
/** The most room for the words of a note in a line. */
export const NOTE_WIDTH = 210;
/** The shortest brace. */
export const LEAST_SPAN = 20;

const isVertical = (side: Side) => side === "above" || side === "below";
const depthOf = (span: number | undefined) => (span === undefined ? DEPTH.arrow : DEPTH.brace);

/** The size of a pointer with a label `width` wide, 0 for none. */
export function pointerSize(side: Side, width: number, span?: number): { w: number; h: number } {
  const along = span ?? ARROW_WIDTH;
  const depth = depthOf(span);
  const { height } = looks.pointer;
  return isVertical(side)
    ? { w: Math.max(along, width), h: depth + (width && LABEL_GAP.vertical + height) }
    : {
        w: depth + (width && LABEL_GAP.horizontal + width),
        h: Math.max(along, width && height),
      };
}

/** The parts of a pointer, from its center: the path of its line, the corners of its head, and the middle of its label. */
export function pointerDrawing({ side, span, w, h }: PointerItem): {
  d: string;
  head: string;
  label: Vec;
} {
  /** `along` counts from the middle, and `out` from the end at the thing. */
  const at = (along: number, out: number): Vec =>
    ({
      above: { x: along, y: h / 2 - out },
      below: { x: along, y: out - h / 2 },
      left: { x: w / 2 - out, y: along },
      right: { x: out - w / 2, y: along },
    })[side];
  const depth = depthOf(span);
  const far = isVertical(side) ? h : w;
  const gap = isVertical(side) ? LABEL_GAP.vertical : LABEL_GAP.horizontal;
  const label = at(0, (depth + gap + far) / 2);
  const pair = ({ x, y }: Vec) => `${round(x)} ${round(y)}`;
  if (span === undefined) {
    const [tip, end] = [at(0, 0), at(0, depth)];
    return {
      d: `M${pair(end)}L${pair(lineEnd(tip, end))}`,
      head: headCorners(tip, end).map(pair).join(" "),
      label,
    };
  }
  const [half, r] = [span / 2, depth / 2];
  const p = (along: number, out: number) => pair(at(along, out));
  return {
    d: `M${p(-half, 0)}Q${p(-half, r)} ${p(r - half, r)}L${p(-r, r)}Q${p(0, r)} ${p(0, depth)}Q${p(0, r)} ${p(r, r)}L${p(half - r, r)}Q${p(half, r)} ${p(half, 0)}`,
    head: "",
    label,
  };
}
const round = (value: number) => Math.round(value * 100) / 100;

/** What a note has to keep clear of. */
export interface Surroundings {
  /** What it must not cover. */
  solid: Bounds[];
  /** Areas around other things, which it had better not lie across. */
  areas: Bounds[];
  /** The lines and edges. */
  ways: Vec[][];
}

/** Between the thing and its note, the nearest first. */
const DISTANCES = [20, 32, 48, 72, 100, 140, 200];
/** What a note keeps free around itself. */
const MARGIN = 6;
/** The least width of a figure, which a note may use without making it wider. */
const FIGURE_WIDTH = 640;
/** What it costs, in units of distance, to lie on a line, and to have its own line go through something. */
const COST = { crossing: 60, through: 200 };

/**
 * The center of a note `w` by `h` about something at `target`, which is a part of `whole`, such as a
 * line of its code. It is the nearest place on any side, or on `side`, that covers nothing; next to
 * that, it avoids lying on lines and making the figure wider, above all wider than a chat shows. Without such a place, it covers little.
 */
export function clearPlace(
  target: Bounds,
  whole: Bounds,
  { w, h }: { w: number; h: number },
  { solid, areas, ways }: Surroundings,
  side?: Side,
): Vec {
  const all = [whole, ...solid, ...areas];
  const [left, right] = [
    Math.min(...all.map(({ x1 }) => x1)),
    Math.max(...all.map(({ x2 }) => x2)),
  ];
  const spare = Math.max(0, FIGURE_WIDTH - (right - left)) / 2;
  const [top, bottom] = [
    Math.min(...all.map(({ y1 }) => y1)),
    Math.max(...all.map(({ y2 }) => y2)),
  ];
  const dots = ways.map((way) => sample(way, 48));
  const middle = { x: (target.x1 + target.x2) / 2, y: (target.y1 + target.y2) / 2 };

  const cost = (center: Vec): number => {
    const own = around(center, w + 2 * MARGIN, h + 2 * MARGIN);
    const covered = solid.reduce((sum, one) => sum + shared(own, one), 0);
    const across = areas.filter((one) => shared(own, one) > 0 && !isInside(own, one)).length;
    const crossed = dots.filter((way) => way.some((dot) => hasPoint(own, dot))).length;
    const wider = Math.max(0, left - spare - own.x1) + Math.max(0, own.x2 - right - spare);
    const higher = Math.max(0, top - own.y1) + Math.max(0, own.y2 - bottom);
    const line = Array.from({ length: 20 }, (_, i) => between(center, middle, i / 20));
    const hidden = solid.filter(
      (one) => !shared(one, target) && line.some((dot) => hasPoint(one, dot)),
    ).length;
    return (
      (covered && 100_000 + covered) +
      (wider && 40 + wider / 4) +
      10 * Math.max(0, right - left + wider - readingWidth) +
      higher / 4 +
      COST.crossing * (across + crossed) +
      COST.through * hidden
    );
  };

  let best = { center: middle, cost: Infinity };
  const sides = side ? [side] : (["right", "above", "below", "left"] as const);
  for (const box of [target, whole])
    for (const distance of DISTANCES)
      for (const [rank, one] of sides.entries())
        for (const shift of [0, 1, -1]) {
          const center = beside(target, box, { w, h }, one, distance, shift);
          const total = cost(center) + distance + 4 * rank + 6 * Math.abs(shift);
          if (total < best.cost) best = { center, cost: total };
        }
  return best.center;
}

/** On `side` of `box`; `shift` lines it up with the middle of `target`, or with one of its ends. */
function beside(
  target: Bounds,
  box: Bounds,
  { w, h }: { w: number; h: number },
  side: Side,
  distance: number,
  shift: number,
): Vec {
  const lined = (from: number, to: number, size: number) =>
    (from + to) / 2 + (shift * (size - (to - from))) / 2;
  const [x, y] = [lined(target.x1, target.x2, w), lined(target.y1, target.y2, h)];
  return {
    above: { x, y: box.y1 - distance - h / 2 },
    below: { x, y: box.y2 + distance + h / 2 },
    left: { x: box.x1 - distance - w / 2, y },
    right: { x: box.x2 + distance + w / 2, y },
  }[side];
}

export const around = ({ x, y }: Vec, w: number, h: number): Bounds => ({
  x1: x - w / 2,
  y1: y - h / 2,
  x2: x + w / 2,
  y2: y + h / 2,
});
/** The area that two things share. */
export const shared = (a: Bounds, b: Bounds): number =>
  Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) *
  Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
const isInside = (a: Bounds, b: Bounds) =>
  a.x1 >= b.x1 && a.y1 >= b.y1 && a.x2 <= b.x2 && a.y2 <= b.y2;
const hasPoint = ({ x1, y1, x2, y2 }: Bounds, { x, y }: Vec) =>
  x > x1 && x < x2 && y > y1 && y < y2;
/** What is around all of `parts`. */
export const union = (parts: readonly Bounds[]): Bounds => ({
  x1: Math.min(...parts.map(({ x1 }) => x1)),
  y1: Math.min(...parts.map(({ y1 }) => y1)),
  x2: Math.max(...parts.map(({ x2 }) => x2)),
  y2: Math.max(...parts.map(({ y2 }) => y2)),
});
