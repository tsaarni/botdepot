/**
 * What every element of an animation's drawing gets at one moment. The server writes it into the
 * SVG, and the player sets it on the elements, so that a still and the last frame of a step agree.
 */
import { headCorners, lineEnd } from "./arrowhead.ts";
import { between, distance, type Vec } from "./curve.ts";
import { firstPart, type Moment } from "./motion.ts";
import { type Item, type LineItem, type Point, plain, type Recording } from "./recording.ts";
import { type LineDrawing, type Placed, StageGeometry } from "./stage-geometry.ts";

/** What the group of a thing gets. */
export interface GroupLook {
  /** Classes besides its own, such as `tone-error dim`. */
  classes: string;
  /** Empty where it is as drawn. */
  transform: string;
  opacity: number;
}

/** The label of a thing: its lines, and what its text elements get. */
export interface LabelLook {
  lines: string[];
  size?: number;
  opacity: number;
}

/** What the parts of an edge of the diagram get. */
export interface EdgeDrawing {
  /** The path of the line. */
  d: string;
  /** The corners of its head and tail, of those it has. */
  marks: string[];
  /** How its label moves from where it was drawn. */
  labelMove: string;
}

const HIDDEN: Moment = { hidden: true };
const AS_DRAWN: Moment = {};
const NOWHERE: Vec = { x: 0, y: 0 };
const round = (value: number) => Math.round(value * 100) / 100;

/** How far from the middle of a label its line `index` of `count` is, in a box. */
export const lineShift = (index: number, count: number) => (index - (count - 1) / 2) * 20.3;

export class StagePicture {
  private readonly recording: Recording;
  private readonly looks: ReadonlyMap<string, Moment>;
  private readonly items: ReadonlyMap<string, Item>;
  readonly geometry = new StageGeometry((id) => this.placed(id));

  /** `items` are on the stage at that moment; what is not is hidden. */
  constructor(
    recording: Recording,
    { items, looks }: { items: readonly Item[]; looks: ReadonlyMap<string, Moment> },
  ) {
    this.recording = recording;
    this.looks = looks;
    this.items = new Map(items.map((item) => [item.id, item]));
  }

  /** Another run can add something else with the same id. */
  private has = (item: Item): boolean => this.items.get(item.id) === item;

  /** Where a thing is, by its id. */
  placed(id: string): Placed {
    const item = this.items.get(id);
    if (!item && this.recording.edges[id])
      return { center: NOWHERE, w: 0, h: 0, way: this.edgeWay(id) };
    const {
      w = 0,
      h = 0,
      ...home
    } = (item && "x" in item ? item : this.recording.drawn[id]) ?? {
      ...NOWHERE,
    };
    const { center: [x, y] = [home.x, home.y], scale = 1 } = this.looks.get(id) ?? AS_DRAWN;
    return { center: { x, y }, w: w * scale, h: h * scale, ...(item && { item }) };
  }

  /** What shows of the stage, as a `viewBox`. */
  view(): string {
    const { left, top, width, height } = this.recording;
    return (this.looks.get("")?.view ?? [left, top, width, height]).map(round).join(" ");
  }

  /** The look of a part of the diagram. */
  part(id: string): GroupLook {
    const look = this.looks.get(id) ?? AS_DRAWN;
    const isEdge = this.recording.edges[id] !== undefined;
    // An edge is drawn where it is now, and the rest where it was at first.
    const home = isEdge ? this.geometry.center(this.placed(id)) : this.recording.drawn[id];
    const [x, y] = this.recording.offset;
    const own = home && { x: home.x - x, y: home.y - y };
    const [cx, cy] = look.center ?? [home?.x ?? 0, home?.y ?? 0];
    const { classes, ...rest } = group(look, look.tone, own, { x: cx - x, y: cy - y });
    // Its own label gives way to the new one, from when it starts to fade out.
    const isRelabeled = look.label !== undefined || look.labelOpacity !== undefined;
    return {
      ...rest,
      classes: isRelabeled ? `${classes} relabeled`.trim() : classes,
      opacity: round(rest.opacity * (look.lineOpacity ?? 1)),
    };
  }

  private edgeWay(id: string): Vec[] {
    const { ends, route = [] } = this.recording.edges[id] ?? {};
    const look = this.looks.get(id);
    if (look?.straight && ends) return this.geometry.straightWay(...ends);
    return (look?.way?.route ?? route).map(vec);
  }

  /** An edge of the diagram, in the diagram's own coordinates; undefined for one that stays as it is. */
  edge(id: string): EdgeDrawing | undefined {
    const edge = this.recording.edges[id];
    if (!edge) return undefined;
    const look = this.looks.get(id);
    const [ox, oy] = this.recording.offset;
    const way = this.edgeWay(id).map(({ x, y }) => ({ x: x - ox, y: y - oy }));
    const drawn = look?.drawn ?? 1;
    const points = drawn < 1 ? firstPart(way.map(point), drawn).map(vec) : [...way];
    const marks: string[] = [];
    const mark = (kind: "filled" | "open") => {
      const [tip, before] = [points[0] as Vec, points[1] as Vec];
      const [point, a, notch, b] = headCorners(tip, before, distance(tip, before) || 1);
      marks.push(written(kind === "filled" ? [point, a, notch, b] : [a, point, b]));
      points[0] = lineEnd(tip, before, kind);
    };
    points.reverse();
    if (edge.head) mark(edge.head);
    points.reverse();
    if (edge.tail) mark(edge.tail);
    const home = edge.labelAt && vec(edge.labelAt);
    const label = look?.straight
      ? sum(between(way[0] as Vec, way.at(-1) as Vec, 0.5), { x: ox, y: oy })
      : vec(look?.way?.labelAt ?? edge.labelAt ?? [0, 0]);
    return {
      d: `M${written(points).replaceAll(" ", "L").replaceAll(",", " ")}`,
      marks,
      labelMove: home ? translation(label.x - home.x, label.y - home.y) : "",
    };
  }

  /** The look of an added item. Those of kind `line` and `shape` are drawn in place, others around the origin. */
  item(item: Item): GroupLook {
    const isThere = this.has(item);
    const look = isThere ? (this.looks.get(item.id) ?? AS_DRAWN) : HIDDEN;
    const center = isThere ? this.geometry.center(this.placed(item.id)) : NOWHERE;
    const home = item.kind === "line" ? center : item.kind === "shape" ? item : NOWHERE;
    return group(look, look.tone ?? item.tone, home, center);
  }

  line(item: Item & LineItem): LineDrawing {
    if (!this.has(item)) return { d: "", head: "", cross: "", label: NOWHERE };
    return this.geometry.lineDrawing(item, this.looks.get(item.id)?.drawn ?? 1);
  }

  /** How much of a shape is drawn, from 0 to 1. */
  share = (id: string): number => this.looks.get(id)?.drawn ?? 1;

  /** The label of an item, or the new one of a part of the diagram, which has none at first. */
  label(id: string, item?: Item): LabelLook | undefined {
    const look = item && !this.has(item) ? AS_DRAWN : this.looks.get(id);
    const { label, labelOpacity = 1 } = look ?? AS_DRAWN;
    const text = label?.text ?? (item && "label" in item ? item.label : undefined);
    if (text === undefined) return undefined;
    return {
      lines: text.split("\n"),
      opacity: round(labelOpacity),
      ...(label?.size && { size: label.size }),
    };
  }
}

const sum = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const vec = ([x, y]: Point): Vec => ({ x, y });
const point = ({ x, y }: Vec): Point => [x, y];
/** Points as an SVG attribute. */
const written = (points: readonly Vec[]) =>
  points.map(({ x, y }) => `${round(x)},${round(y)}`).join(" ");
const translation = (x: number, y: number) =>
  round(x) || round(y) ? `translate(${round(x)} ${round(y)})` : "";

/** `home` is the center of a thing as it is drawn; without it, the thing stays there. */
function group(
  look: Moment,
  tone: string | undefined,
  home: Vec | undefined,
  center: Vec,
): GroupLook {
  const { pulse = 1, shift = 0 } = look;
  const { scale, rotate, alpha } = { ...plain, ...look };
  const size = scale * pulse;
  const [x, y] = [center.x + shift, center.y];
  let transform = home ? translation(x - home.x, y - home.y) : "";
  // Turning and growing need the center in the origin.
  if (home && (size !== 1 || rotate))
    transform = `${translation(x, y)}rotate(${round(rotate)})scale(${round(size * 100) / 100})${translation(-home.x, -home.y)}`;
  const classes = [tone && `tone-${tone}`, look.outline, look.motion];
  return {
    classes: classes.filter(Boolean).join(" "),
    transform,
    opacity: round((look.opacity ?? (look.hidden ? 0 : 1)) * alpha),
  };
}
