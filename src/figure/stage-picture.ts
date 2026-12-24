/**
 * What every element of an animation's drawing gets at one moment. The server writes it into the
 * SVG, and the player sets it on the elements, so that a still and the last frame of a step agree.
 */
import type { Vec } from "./curve.ts";
import type { Moment } from "./motion.ts";
import type { Item, LineItem, Recording } from "./recording.ts";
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
  private readonly geometry = new StageGeometry((id) => this.placed(id));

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

  private placed(id: string): Placed {
    const item = this.items.get(id);
    const {
      w = 0,
      h = 0,
      ...home
    } = (item && "x" in item ? item : this.recording.drawn[id]) ?? {
      ...NOWHERE,
    };
    const [x, y] = this.looks.get(id)?.center ?? [home.x, home.y];
    return { center: { x, y }, w, h, ...(item && { item }) };
  }

  /** The look of a part of the diagram. */
  part(id: string): GroupLook {
    const look = this.looks.get(id) ?? AS_DRAWN;
    const home = this.recording.drawn[id];
    const [x, y] = this.recording.offset;
    const own = home && { x: home.x - x, y: home.y - y };
    const [cx, cy] = look.center ?? [home?.x ?? 0, home?.y ?? 0];
    const { classes, ...rest } = group(look, look.tone, own, { x: cx - x, y: cy - y });
    // Its own label gives way to the new one, from when it starts to fade out.
    const isRelabeled = look.label !== undefined || look.labelOpacity !== undefined;
    return { classes: isRelabeled ? `${classes} relabeled`.trim() : classes, ...rest };
  }

  /** The look of an added item. Those of kind `line` and `path` are drawn in place, others around the origin. */
  item(item: Item): GroupLook {
    const isThere = this.has(item);
    const look = isThere ? (this.looks.get(item.id) ?? AS_DRAWN) : HIDDEN;
    const center = isThere ? this.geometry.center(this.placed(item.id)) : NOWHERE;
    const home = item.kind === "line" ? center : item.kind === "path" ? item : NOWHERE;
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

/** `home` is the center of a thing as it is drawn; without it, the thing stays there. */
function group(
  look: Moment,
  tone: string | undefined,
  home: Vec | undefined,
  center: Vec,
): GroupLook {
  const { scale = 1, shift = 0 } = look;
  const [x, y] = home ? [center.x - scale * home.x + shift, center.y - scale * home.y] : [0, 0];
  const move = round(x) || round(y) ? `translate(${round(x)} ${round(y)})` : "";
  const classes = [tone && `tone-${tone}`, look.outline];
  return {
    classes: classes.filter(Boolean).join(" "),
    transform: home && scale !== 1 ? `${move}scale(${round(scale * 100) / 100})` : move,
    opacity: round(look.opacity ?? (look.hidden ? 0 : 1)),
  };
}
