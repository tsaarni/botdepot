/**
 * Where the lines and crosses of an animation are while the things they hold on to move. The
 * recorder reads places from it, and the drawing and the player draw with it.
 */
import { headCorners, lineEnd } from "./arrowhead.ts";
import { type Bounds, boundsOf, control, curvePoint, sample, type Vec } from "./curve.ts";
import type { CrossItem, End, Item, LineItem } from "./recording.ts";

/** Something on the stage at one moment. Lines and crosses have no place of their own. */
export interface Placed {
  center: Vec;
  w: number;
  h: number;
  item?: Item;
  /** The points of an edge of the diagram, from outline to outline. */
  way?: readonly Vec[];
}

/** What the parts of a line's drawing get. Empty where a part does not show. */
export interface LineDrawing {
  /** The path of the line. */
  d: string;
  /** The corners of the arrowhead, as `points`. */
  head: string;
  /** The path of the cross where it stops. */
  cross: string;
  /** The middle of its label. */
  label: Vec;
}

/** Half the size of the disc behind a cross. */
export const GAP_RADIUS = 11;

/** The path of a cross around `center`. */
export function crossPath({ x, y }: Vec, r = 6): string {
  const [x1, y1, x2, y2] = [x - r, y - r, x + r, y + r].map(rounded);
  return `M${x1} ${y1}L${x2} ${y2}M${x2} ${y1}L${x1} ${y2}`;
}

const rounded = (value: number) => Math.round(value * 100) / 100;
const pair = ({ x, y }: Vec) => `${rounded(x)} ${rounded(y)}`;
const isInside = ({ x, y }: Vec, bounds: Bounds | undefined) =>
  bounds !== undefined && x > bounds.x1 && x < bounds.x2 && y > bounds.y1 && y < bounds.y2;

/** The stage at one moment, as `find` places its things by id. */
export class StageGeometry {
  private readonly find: (id: string) => Placed;

  constructor(find: (id: string) => Placed) {
    this.find = find;
  }

  bounds({ item, center, w, h, way }: Placed): Bounds {
    if (way) return boundsOf(way);
    if (item?.kind === "line") return boundsOf(this.lineWay(item));
    if (item?.kind === "cross") {
      const { x, y } = this.crossPlace(item);
      return {
        x1: x - GAP_RADIUS,
        y1: y - GAP_RADIUS,
        x2: x + GAP_RADIUS,
        y2: y + GAP_RADIUS,
      };
    }
    const { x, y } = center;
    return { x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 };
  }

  center(thing: Placed): Vec {
    const { x1, y1, x2, y2 } = this.bounds(thing);
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }

  crossPlace({ at, on }: CrossItem): Vec {
    const line = typeof on === "string" ? this.find(on) : undefined;
    const way =
      line?.way ??
      (line?.item?.kind === "line"
        ? this.lineWay(line.item)
        : (typeof on === "string" ? [on] : on).map((end) => this.endPlace(end)));
    return sample(way, 24)[Math.round(24 * at)] as Vec;
  }

  private endPlace(end: End): Vec {
    return typeof end === "string" ? this.center(this.find(end)) : { x: end[0], y: end[1] };
  }

  /** The curve from the center of one end to the other, and the shares between which it shows. */
  private lineSpan({ from, to, bend, lost }: LineItem) {
    const [a, b] = [this.endPlace(from), this.endPlace(to)];
    const k = control(a, b, bend);
    const [atA, atB] = [from, to].map((end) =>
      typeof end === "string" ? this.bounds(this.find(end)) : undefined,
    );
    const at = (t: number) => curvePoint(a, k, b, t);
    let [first, last] = [0, 1];
    while (first < 1 && isInside(at(first), atA)) first += 0.005;
    while (last > first && isInside(at(last), atB)) last -= 0.005;
    return { a, k, b, at, first, last, end: first + (last - first) * (lost ?? 1) };
  }

  /** The straight way between the outlines of two things, for an edge while they move. */
  straightWay(from: string, to: string): Vec[] {
    const { at, first, last } = this.lineSpan({ kind: "line", from, to, head: true, bend: 0 });
    return [at(first), at(last)];
  }

  /** The points of a `connect` line, from where it leaves its first box to where it ends. */
  lineWay(item: LineItem): Vec[] {
    const { at, first, end } = this.lineSpan(item);
    const parts = item.bend ? 24 : 1;
    const points = Array.from({ length: parts + 1 }, (_, i) =>
      at(first + ((end - first) * i) / parts),
    );
    if (item.head && item.lost === undefined && end > first)
      points[parts] = lineEnd(points[parts] as Vec, points[0] as Vec);
    return points;
  }

  /** The corners of the arrowhead of a whole line; none without one. */
  lineHead(item: LineItem): Vec[] {
    const { at, first, last } = this.lineSpan(item);
    if (!item.head || item.lost !== undefined || last <= first) return [];
    const [start, tip] = [at(first), at(last)];
    const before = at(Math.max(first, last - 0.01));
    return headCorners(tip, before, Math.hypot(tip.x - start.x, tip.y - start.y));
  }

  /** The line as it is drawn up to `share` of its way. */
  lineDrawing(item: LineItem, share: number): LineDrawing {
    const { a, k, b, at, first, last, end: full } = this.lineSpan(item);
    const label = at((first + last) / 2);
    const end = first + (full - first) * share;
    const [start, tip] = [at(first), at(end)];
    const before = at(Math.max(first, end - 0.01));
    const length = Math.hypot(tip.x - start.x, tip.y - start.y);
    if (!length) return { d: "", head: "", cross: "", label };
    const hasHead = item.head && item.lost === undefined;
    const shown = hasHead ? lineEnd(tip, before, "filled", length) : tip;
    // The control point of the piece of the curve between the two shares.
    const middle = {
      x:
        a.x * (1 - first) * (1 - end) +
        k.x * (first * (1 - end) + end * (1 - first)) +
        b.x * first * end,
      y:
        a.y * (1 - first) * (1 - end) +
        k.y * (first * (1 - end) + end * (1 - first)) +
        b.y * first * end,
    };
    return {
      d: `M${pair(start)}Q${pair(middle)} ${pair(shown)}`,
      head: hasHead ? headCorners(tip, before, length).map(pair).join(" ") : "",
      cross: item.lost !== undefined && share > 0.98 ? crossPath(tip) : "",
      label,
    };
  }
}
