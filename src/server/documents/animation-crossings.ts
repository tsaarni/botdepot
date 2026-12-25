/** Finds the lines of a picture that run through a text that is not their own. */
import { type Bounds, boundsOf, distance, sample, type Vec } from "../../figure/curve.ts";
import { firstPart } from "../../figure/motion.ts";

/** An edge of the diagram, or a line that a script added. */
export interface CheckedLine {
  id: string;
  /** The ids of what it connects. */
  ends: readonly string[];
  /** The points where it ends without a thing. */
  stops: readonly Vec[];
  way: readonly Vec[];
  /** How much of the way shows, from 0 to 1. */
  drawn: number;
  /** Whether it is an edge of the diagram, which has routed it around its own labels. */
  isPart?: boolean;
  /** The note that it belongs to. */
  note?: string;
}

/** A text that lines behind it can be seen through. */
export interface BareText {
  /** The thing that it belongs to. */
  id: string;
  bounds: Bounds;
  /** Whether it is a part of the diagram. */
  isPart?: boolean;
}

/** A line may touch this much of the edge of a text. */
const GRAZE = 2;

/** Each line with a text that it runs through. */
export function crossings<Text extends BareText>(
  lines: readonly CheckedLine[],
  texts: readonly Text[],
): { line: CheckedLine; text: Text }[] {
  const insides = texts.map(({ bounds: { x1, y1, x2, y2 } }) => ({
    x1: x1 + GRAZE,
    y1: y1 + GRAZE,
    x2: x2 - GRAZE,
    y2: y2 - GRAZE,
  }));
  return lines.flatMap((line) => {
    if (!line.drawn || line.way.length < 2) return [];
    const points = firstPart(
      line.way.map(({ x, y }) => [x, y]),
      line.drawn,
    ).map(([x, y]) => ({ x, y }));
    const area = boundsOf(points);
    let dots: Vec[] | undefined;
    return texts.flatMap((text, i) => {
      const inside = insides[i] as Bounds;
      if (text.id === line.id || line.ends.includes(text.id)) return [];
      if ((line.isPart && text.isPart) || !meets(area, inside)) return [];
      // The line of a note about several lines of code ends in the middle of them.
      if (line.stops.some((stop) => hasPoint(inside, stop))) return [];
      dots ??= sample(points, Math.max(1, Math.ceil(lengthOf(points) / GRAZE)));
      return dots.some((dot) => hasPoint(inside, dot)) ? [{ line, text }] : [];
    });
  });
}

const hasPoint = ({ x1, y1, x2, y2 }: Bounds, { x, y }: Vec) =>
  x > x1 && x < x2 && y > y1 && y < y2;
/** Whether two areas share a point. The area of a straight line can have no width. */
const meets = (a: Bounds, b: Bounds) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
const lengthOf = (points: readonly Vec[]) =>
  points.slice(1).reduce((sum, point, i) => sum + distance(points[i] as Vec, point), 0);
