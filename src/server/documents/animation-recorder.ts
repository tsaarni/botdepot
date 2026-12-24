/**
 * Records one run of an animation's script: a model of the stage, and a table with what each call
 * does to it. The script runs elsewhere (`animation-sandbox.ts`) and can pass anything, so every
 * argument is checked here. Places are the centers of things.
 */
import { createHash } from "node:crypto";
import { linePoints } from "../../diagram-next/render.ts";
import { fonts } from "../../diagram-next/style.ts";
import type { Scene, TextLine } from "../../diagram-next/types.ts";
import { type Bounds, boundsOf, control, curve, sample, type Vec } from "../../figure/curve.ts";
import type { FontSpec, Measure } from "../../figure/font.ts";
import {
  type Change,
  type Ease,
  type End,
  eases,
  type Item,
  type Place,
  type Point,
  type RecordedStep,
  recordingLimits,
  type Tone,
  tones,
} from "../../figure/recording.ts";
import { StageGeometry } from "../../figure/stage-geometry.ts";
import { coordinate, readPath, roundCorners, straighten } from "./animation-path.ts";

/** What a script starts from. */
export interface AnimationStage {
  width: number;
  height: number;
  /** The diagram, `offset` from the stage's top left. */
  scene?: Scene;
  offset: Vec;
  measure: Measure;
  /** The Lucide icons that a script may add. */
  icons: ReadonlySet<string>;
}

/** The script passed something that a call cannot use. The message is for its author. */
export class ScriptError extends Error {}

/** Anything on the stage with an id. */
interface Thing {
  id: string;
  item?: Item;
  /** Its center now. Lines find theirs from their ends. */
  center: Vec;
  /** Its center before anything moved it. */
  home: Vec;
  w: number;
  h: number;
  /** How many lines and marks it hangs on, one on the other. */
  depth: number;
  /** An edge of the diagram, where it was drawn. */
  points?: Vec[];
  label?: Label;
  /** The line or edge that this cross lies on. */
  cuts?: string;
  /** Whether it has had a tone, and in which step it got the last. */
  colored?: OpenStep;
  /** The change of this step that took its tone away. */
  cleared?: { step: OpenStep; change: Change };
  /** When the last change to each property ends in the step being recorded. */
  settled: { step?: OpenStep; at: Record<string, number> };
}

interface Label {
  font: FontSpec;
  /** The width it must fit, for shapes that keep their size. */
  room?: number;
  /** What the thing is wider than its label, for things that grow with it. */
  padding?: number;
  /** The width at which it starts a new line. */
  wrap?: number;
}

interface OpenStep extends RecordedStep {
  /** When the call before started and ended. */
  before: { start: number; end: number };
}

/** The most calls that a run makes. */
const CALLS = 10_000;
/** Half the height of the label of a line. */
const LABEL_ROOM = 10;

/** The labels of things, and the size of the things around them. */
export const looks = {
  box: { size: 14, weight: 600, family: fonts.sans, padding: 31, height: 39.3 },
  token: { size: 12, weight: 600, family: fonts.mono, padding: 23, height: 27 },
  text: { size: 13, weight: 400, family: fonts.sans, padding: 0, height: 18.9 },
};

/** What a run recorded until it ended. */
export interface RecordedStage {
  /** The hashes of its first picture and its steps. */
  start: string;
  steps: string[];
  content: Record<string, RecordedStep>;
  drawn: Record<string, Place>;
  /** The highest and lowest place that anything was at; infinite for an empty stage. */
  extent: { top: number; bottom: number };
}

/** One run of a script. `choices` answers its options by name; others get their first value. */
export class AnimationRecorder {
  /** Each option the run met, with its values and the one it got. */
  readonly options: { name: string; values: string[]; value: string }[] = [];
  /** What the author should know about calls that work. */
  readonly warnings = new Set<string>();
  readonly first: OpenStep = newStep("");
  readonly steps: RecordedStep[] = [];
  readonly stage: AnimationStage;
  private readonly choices: ReadonlyMap<string, string>;
  private readonly things = new Map<string, Thing>();
  /** By the id that a script uses, which several things can share. */
  private readonly named = new Map<string, Thing[]>();
  private readonly counts = new Map<string, number>();
  private readonly geometry = new StageGeometry((id) => this.things.get(id) as Thing);
  /** How far down and up the stage anything has been. */
  private readonly extent = { top: Infinity, bottom: -Infinity };
  private open: OpenStep | undefined;
  private calls = 0;
  private characters = 0;

  constructor(stage: AnimationStage, choices: ReadonlyMap<string, string>) {
    this.stage = stage;
    this.choices = choices;
    if (stage.scene) this.addScene(stage.scene, stage.offset);
  }

  /** Does the call `name` of the script, and returns what the script gets, as plain data. */
  call(name: string, args: unknown): unknown {
    this.calls += 1;
    if (this.calls > CALLS)
      throw new ScriptError(`The script makes over ${CALLS} calls. Check its loops.`);
    const verb = Object.hasOwn(verbs, name) ? verbs[name] : undefined;
    if (!verb || !Array.isArray(args)) throw new ScriptError(`There is no call "${name}".`);
    return verb(this, new Arguments(name, args, this.warnings));
  }

  // ---- The stage

  private addScene(scene: Scene, { x: dx, y: dy }: Vec) {
    const add = (id: string | undefined, bounds: Bounds, more: Partial<Thing> = {}) => {
      if (!id) return;
      const known = this.things.get(id);
      if (known) {
        // Parts of one element, such as a line and its title.
        known.label ??= more.label;
        return;
      }
      const { x1, y1, x2, y2 } = bounds;
      const center = { x: (x1 + x2) / 2 + dx, y: (y1 + y2) / 2 + dy };
      const size = { w: x2 - x1, h: y2 - y1 };
      this.add({ id, center, home: center, ...size, depth: 0, settled: { at: {} }, ...more }, id);
    };
    const corners = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => ({
      x1: x,
      y1: y,
      x2: x + w,
      y2: y + h,
    });
    const labelOf = (lines: readonly TextLine[], room?: number): Partial<Thing> => {
      const line = lines.find(({ muted }) => !muted);
      if (!line) return {};
      const { size, weight, mono } = line;
      const font = { family: mono ? fonts.mono : fonts.sans, size, weight };
      return { label: { font, ...(room !== undefined && { room }) } };
    };
    // As the renderer stacks them, so an id that two share means the lower one.
    for (const { id, rect, title, tab } of scene.frames) {
      const label = (title ?? tab) ? { font: { family: fonts.sans, ...fonts.tab } } : undefined;
      add(id, corners(rect), label && { label });
    }
    for (const { id, d, lines } of scene.decos)
      add(id, boundsOf(readPath(d)?.points ?? [{ x: 0, y: 0 }]), labelOf(lines ?? []));
    for (const wire of scene.wires) {
      const { id, curve: isCurve, label } = wire;
      const points = linePoints(wire);
      const [a, k, b] = points;
      const line = (isCurve && a && k && b ? curve(a, k, b) : roundCorners(points, 6)).map(
        ({ x, y }) => ({ x: x + dx, y: y + dy }),
      );
      const font = { family: fonts.sans, ...fonts.edge };
      add(id, boundsOf(points), { points: line, ...(label && { label: { font } }) });
    }
    for (const { id, rect, lines, kind } of scene.shapes) {
      const isBare = kind === "text" || kind === "actor";
      add(id, corners(rect), labelOf(lines, isBare ? undefined : rect.w - 16));
    }
  }

  private add(thing: Thing, name: string) {
    this.things.set(thing.id, thing);
    this.named.set(name, [...(this.named.get(name) ?? []), thing]);
  }

  /** Everything with the id `target`; fails when there is nothing. */
  find(target: string): Thing[] {
    const found = this.named.get(target) ?? this.handle(target);
    if (found) return found;
    const ids = [...this.named.keys()];
    const shown = ids.slice(0, 40).join(", ") + (ids.length > 40 ? ", ..." : "");
    throw new ScriptError(`Nothing on the stage has the id "${target}". Ids: ${shown || "none"}.`);
  }
  /** A thing by the id of its own that a call returned. */
  private handle(id: string): Thing[] | undefined {
    const thing = this.things.get(id);
    return thing && [thing];
  }
  findAll = (targets: readonly string[]) => targets.flatMap((target) => this.find(target));
  one = (target: string) => this.find(target)[0] as Thing;

  bounds = (thing: Thing): Bounds => this.geometry.bounds(thing);
  center = (thing: Thing): Vec => this.geometry.center(thing);

  /** The points of an edge or line, and none for anything else. */
  private wayOf(thing: Thing): Vec[] {
    if (thing.item?.kind === "line") return this.geometry.lineWay(thing.item);
    const { center, home } = thing;
    return (thing.points ?? []).map(({ x, y }) => ({
      x: x + center.x - home.x,
      y: y + center.y - home.y,
    }));
  }

  /**
   * The way along `route`: an edge either way round, or straight from `a` to `b` for an `a->b`
   * without an edge. `on` is what a mark on it holds on to.
   */
  way(route: string): { points: Vec[]; to?: string; on: string | [End, End]; isBack: boolean } {
    const [, from, to] = /^(.*\S)\s*->\s*(\S.*)$/s.exec(route) ?? [];
    const line = (id: string) => {
      const thing = this.named.get(id)?.[0] ?? this.things.get(id);
      return thing && (thing.points || thing.item?.kind === "line") ? thing : undefined;
    };
    const forward = line(from ? `${from}->${to}` : route);
    const thing = forward ?? (from ? line(`${to}->${from}`) : undefined);
    if (thing) {
      const points = this.wayOf(thing);
      const isBack = !forward;
      return {
        points: isBack ? points.reverse() : points,
        ...(to && { to }),
        on: thing.id,
        isBack,
      };
    }
    if (!from || !to) {
      this.find(route);
      throw new ScriptError(`"${route}" is not a line. Name one, or two things as "a->b".`);
    }
    const ends = [this.one(from), this.one(to)] as const;
    return {
      points: ends.map((end) => this.center(end)),
      to,
      on: [ends[0].id, ends[1].id],
      isBack: false,
    };
  }

  /** A place on the stage: a point, or the center of a thing. */
  place(at: string | Vec): Vec {
    return typeof at === "string" ? this.center(this.one(at)) : at;
  }

  // ---- What a run records

  get step(): OpenStep | undefined {
    return this.open;
  }

  /** When a call that takes `length` starts, and what the next `"<"` counts from. */
  schedule(start: Start | undefined, length: number): number {
    const { open } = this;
    if (!open) return 0;
    const { before, duration } = open;
    const from = { "<": before.start, ">": before.end, "+": duration, "": 0 }[start?.from ?? "+"];
    const at = Math.max(0, from + (start?.by ?? 0));
    open.before = { start: at, end: at + length };
    open.duration = Math.max(duration, at + length);
    return at;
  }

  /** Records a change, and returns it as recorded; outside a step it applies at once. */
  change(change: Change): Change {
    const { open } = this;
    const at = open ? coordinate(change.at) : 0;
    const recorded = { ...change, at, for: open ? coordinate(change.for) : 0 };
    this.count(recorded);
    if ("path" in recorded) {
      const h = Math.max(...recorded.ids.map((id) => this.things.get(id)?.h ?? 0));
      for (const [, y] of recorded.path) this.reach(y - h / 2, y + h / 2);
    }
    (open ?? this.first).changes.push(recorded);
    return recorded;
  }
  /** Whether a change of `property` that ends at `end` is the last one of its step so far. */
  settles(thing: Thing, property: string, end: number): boolean {
    if (!this.open) return true;
    if (thing.settled.step !== this.open) thing.settled = { step: this.open, at: {} };
    const { at } = thing.settled;
    if (end < (at[property] ?? 0)) return false;
    at[property] = end;
    return true;
  }

  private reach(top: number, bottom: number) {
    this.extent.top = Math.min(this.extent.top, top);
    this.extent.bottom = Math.max(this.extent.bottom, bottom);
  }
  /** Lines and crosses go where the things they hold on to are after a step. */
  private reachLines() {
    for (const thing of this.things.values()) {
      if (thing.item?.kind !== "line" && thing.item?.kind !== "cross") continue;
      const { y1, y2 } = this.bounds(thing);
      const label = "label" in thing.item ? LABEL_ROOM : 0;
      this.reach(Math.min(y1, (y1 + y2) / 2 - label), Math.max(y2, (y1 + y2) / 2 + label));
    }
  }

  /** Counts what is recorded, so that a script cannot fill the server's memory. */
  private count(part: unknown) {
    this.characters += JSON.stringify(part).length;
    if (this.characters > recordingLimits.characters)
      throw new ScriptError("The animation is too long to record. Split it, or check its loops.");
  }

  /** Adds an item, named `id` or by its kind and number, that fades in at `start` within a step. */
  put(
    item: ItemWithoutId,
    thing: Pick<Thing, "center" | "w" | "h" | "label" | "cuts">,
    { id, tone, start }: { id?: string; tone?: Tone; start?: Start },
    appear = true,
  ): Thing {
    const name = id ?? this.numbered(item.kind);
    let own = name;
    for (let n = 2; this.things.has(own); n += 1) own = `${name}-${n}`;
    const { open } = this;
    const full = { ...item, id: own, ...(tone && { tone }), ...(open && { hidden: true }) } as Item;
    this.count(full);
    const depth = this.depthOf(full);
    const added: Thing = {
      id: own,
      item: full,
      home: thing.center,
      depth,
      settled: { at: {} },
      ...thing,
    };
    this.add(added, name);
    (open ?? this.first).items.push(full);
    const { y1, y2 } = this.bounds(added);
    this.reach(y1, y2);
    if (open && appear)
      this.change({
        ids: [own],
        at: this.schedule(start, 0.3),
        for: 0.3,
        ease: "power2.inOut",
        opacity: 1,
      });
    return added;
  }
  /** Each line looks up its ends, so a long chain of lines on lines would take forever. */
  private depthOf(item: Item): number {
    const ends = item.kind === "line" ? [item.from, item.to] : item.kind === "cross" ? item.on : [];
    const depths = [ends].flat().map((end) => this.things.get(String(end))?.depth ?? 0);
    const depth = ends.length ? 1 + Math.max(...depths) : 0;
    if (depth > 4) throw new ScriptError("Too many lines are connected to other lines.");
    return depth;
  }
  private numbered(kind: string): string {
    const count = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, count);
    return `${kind}-${count}`;
  }

  /** The id that a new line or shape has when the script gives none. */
  lineId = (kind: string) => {
    const lines = [...this.things.values()].filter(
      ({ item }) => item && ["line", "path", "cross"].includes(item.kind),
    );
    return `${kind}-${lines.length + 1}`;
  };
  isTaken = (id: string) => this.named.has(id);
  /** Whether the thing with the own id `id` was added by the script. */
  isItem = (id: string) => this.things.get(id)?.item !== undefined;

  /** A box, token, or text around `label`. */
  labeled(
    kind: "box" | "token" | "text",
    label: string,
    { at, dx = 0, dy = 0, size, ...rest }: PlaceOptions,
    appear = true,
  ): Thing {
    const { height, padding, ...font } = looks[kind];
    const line = oneLine(label);
    const [w, h] = size ?? [
      Math.min(this.stage.measure(line, font) + padding, this.stage.width),
      height,
    ];
    const wrap = kind === "box" ? w - padding : undefined;
    const center = this.placed(at, dx, dy);
    const place = { x: coordinate(center.x), y: coordinate(center.y), w: coordinate(w), h };
    return this.put(
      { kind, label: this.wrapped(line, { font, wrap }), ...place },
      { center, w, h, label: { font, wrap, ...(!size && { padding }) } },
      rest,
      appear,
    );
  }
  /** `line` with a line break wherever the next word would go past the width of its label. */
  wrapped(line: string, { font, wrap }: Label): string {
    if (wrap === undefined) return line;
    // Its own width must fit in spite of rounding.
    const fits = (text: string) => this.stage.measure(text, font) <= wrap + 0.5;
    const lines: string[] = [];
    for (const word of line.split(" ")) {
      const longer = `${lines.at(-1)} ${word}`;
      if (lines.length && fits(longer)) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    return lines.join("\n");
  }
  /** `at` moved by `dx` and `dy`; the middle of the stage without it. */
  placed(at: string | Vec | undefined, dx = 0, dy = 0): Vec {
    const { width, height } = this.stage;
    const { x, y } = at === undefined ? { x: width / 2, y: height / 2 } : this.place(at);
    return { x: x + dx, y: y + dy };
  }

  /**
   * What `focus` on `lit` outlines and what it dims: everything else on the stage. An edge stays
   * with its two ends, and a cross with the line it cuts. Nothing of either without `lit`.
   */
  focused(lit: readonly Thing[] | undefined): { ids: string[]; dim: string[] } {
    if (!lit) return { ids: [], dim: [] };
    const all = [...this.things.values()];
    const kept = new Set(lit.map(({ id }) => id));
    for (const { id, points, item } of all) {
      const [, from, to] = /^(.+?)->(.+?)(-\d+)?$/.exec(id) ?? [];
      if ((points || item?.kind === "line") && from && to && kept.has(from) && kept.has(to))
        kept.add(id);
    }
    for (const { id, cuts } of all) if (cuts !== undefined && kept.has(cuts)) kept.add(id);
    return { ids: [...kept], dim: all.flatMap(({ id }) => (kept.has(id) ? [] : [id])) };
  }

  beginStep(text: string) {
    if (this.open) throw new ScriptError("A step cannot hold another step.");
    if (this.steps.length >= recordingLimits.steps)
      throw new ScriptError(`An animation has at most ${recordingLimits.steps} steps.`);
    this.open = newStep(text);
  }
  endStep() {
    const { open } = this;
    if (!open) throw new ScriptError("There is no step to end.");
    if (open.duration > 600) throw new ScriptError("A step takes at most 10 minutes.");
    this.open = undefined;
    this.steps.push(closed(open));
    this.reachLines();
  }

  /** What the run recorded, with its first picture and steps by their hashes. */
  result(): RecordedStage {
    const content: Record<string, RecordedStep> = {};
    const add = (step: RecordedStep) => {
      const digest = createHash("sha256").update(JSON.stringify(step)).digest("hex").slice(0, 12);
      content[digest] = step;
      return digest;
    };
    this.reachLines();
    return {
      start: add(closed(this.first)),
      steps: this.steps.map(add),
      content,
      drawn: this.drawn(Object.values(content)),
      extent: this.extent,
    };
  }

  /** The places of the parts of the diagram that `steps` move or draw lines to. */
  private drawn(steps: readonly RecordedStep[]): Record<string, Place> {
    const named = steps.flatMap(({ items, changes }) => [
      ...items.flatMap((item) =>
        item.kind === "line" ? [item.from, item.to] : item.kind === "cross" ? item.on : [],
      ),
      ...changes.flatMap((change) => ("path" in change || "effect" in change ? change.ids : [])),
    ]);
    const places: Record<string, Place> = {};
    for (const id of new Set(named)) {
      const thing = typeof id === "string" ? this.things.get(id) : undefined;
      if (thing && !thing.item)
        places[thing.id] = {
          ...coordinates(thing.home),
          w: coordinate(thing.w),
          h: coordinate(thing.h),
        };
    }
    return places;
  }

  /** The value of an option: the choice of this run, or the first. */
  option(name: string, values: string[]): number {
    const known = this.options.find((option) => option.name === name);
    const wanted = known?.value ?? this.choices.get(name);
    const index = Math.max(0, wanted === undefined ? 0 : values.indexOf(wanted));
    if (!known) {
      if (this.options.length >= recordingLimits.options)
        throw new ScriptError(`An animation has at most ${recordingLimits.options} options.`);
      this.options.push({ name, values, value: values[index] as string });
    }
    return index;
  }
}

/** Text as a page shows it: without line breaks and repeated spaces. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

type ItemWithoutId = Item extends infer Kind
  ? Kind extends Item
    ? Omit<Kind, "id">
    : never
  : never;

const newStep = (text: string): OpenStep => ({
  text,
  duration: 0,
  items: [],
  changes: [],
  before: { start: 0, end: 0 },
});
const closed = ({ text, duration, items, changes }: OpenStep): RecordedStep => ({
  text,
  duration: coordinate(duration),
  items,
  changes,
});

// ---- What calls take

/** A GSAP position: `by` seconds from the start or end of the call before, or the step's end or start. */
export interface Start {
  from: "<" | ">" | "+" | "";
  by: number;
}

/** Reads the value of an option, or returns undefined when it is not `wants`. */
interface Kind<T> {
  wants: string;
  read: (value: unknown) => T | undefined;
}

const kind = <T>(wants: string, read: (value: unknown) => T | undefined): Kind<T> => ({
  wants,
  read,
});
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Math.abs(value) <= 10_000;
const isPair = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every(isNumber);
/** The id of a thing: a string, or what a call returned. */
const idOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : asText((value as { thing?: unknown } | null)?.thing);
const asText = (value: unknown) => (typeof value === "string" ? value : undefined);

const units = kind("a number", (value) => (isNumber(value) ? value : undefined));
const seconds = kind("a time in seconds", (value) =>
  isNumber(value) && value >= 0 && value <= 600 ? value : undefined,
);
const share = kind("a number from 0 to 1", (value) =>
  isNumber(value) && value >= 0 && value <= 1 ? value : undefined,
);
const flag = kind("true or false", (value) => (typeof value === "boolean" ? value : undefined));
const label = kind(`a text of up to ${recordingLimits.text} characters`, (value) => {
  const written = typeof value === "number" ? String(value) : asText(value);
  return written !== undefined && written.length <= recordingLimits.text ? written : undefined;
});
const id = kind("an id", (value) => (label.read(value) === "" ? undefined : label.read(value)));
const size = kind("a number from 0", (value) =>
  isNumber(value) && value >= 0 ? value : undefined,
);
const sides = kind("[width, height]", (value) =>
  isPair(value) && value[0] >= 0 && value[1] >= 0 ? value : undefined,
);
const target = kind("an id, or what a call returned", idOf);
const place = kind("an id, [x, y], or {x, y}", (value): string | Vec | undefined => {
  if (isPair(value)) return { x: value[0], y: value[1] };
  const { x, y } = Object(value) as Partial<Vec>;
  return isNumber(x) && isNumber(y) ? { x, y } : idOf(value);
});
const targets = kind("ids", (value) => {
  const all = [value]
    .flat()
    .map((one) => (typeof one === "string" ? one.split(/\s+/) : [idOf(one)]));
  const ids = all.flat().filter((one) => one !== "");
  return ids.every((one) => one !== undefined) ? (ids as string[]) : undefined;
});
const oneOf = <T extends string>(what: string, words: readonly T[]): Kind<T> =>
  kind(`${what}: ${words.join(", ")}`, (value) => words.find((word) => word === value));
const color = oneOf("a tone", tones);
const colorOrPlain = oneOf("a tone", ["plain", ...tones]);
const start = kind('a start such as "<", "<0.2", or "+=0.5"', (value): Start | undefined => {
  if (isNumber(value)) return { from: "", by: value };
  if (typeof value !== "string") return undefined;
  const [, from, by] = /^([<>]|\+=|-=|)([+-]?[\d.]*)$/.exec(value.trim()) ?? [];
  if (from === undefined || Number.isNaN(Number(by)) || !(from || by)) return undefined;
  if (from === "+=" || from === "-=") return { from: "+", by: Number(`${from[0]}1`) * Number(by) };
  return { from: from as Start["from"], by: Number(by) };
});
const ease = oneOf("an ease", eases);

type Read<Kinds> = { [Key in keyof Kinds]?: Kinds[Key] extends Kind<infer T> ? T : never };

/** The arguments of one call. */
class Arguments {
  private readonly name: string;
  private readonly values: readonly unknown[];
  private readonly warnings: Set<string>;

  constructor(name: string, values: readonly unknown[], warnings: Set<string>) {
    this.name = name;
    this.values = values;
    this.warnings = warnings;
  }

  /** The argument at `index`, which must be there. */
  get<T>(index: number, what: string, { wants, read }: Kind<T>): T {
    const value = this.at(index);
    const found = this.has(index) ? read(value) : undefined;
    if (found === undefined)
      throw new ScriptError(`${this.name}() needs ${what}: ${wants}${this.not(value)}.`);
    return found;
  }

  /** The argument at `index` as the script passed it. */
  at = (index: number): unknown => this.values[index];
  has = (index: number): boolean => this.values[index] !== undefined && this.values[index] !== null;

  /** The object of options at `index`, each of its kind. Unknown ones give a warning. */
  options<Kinds extends Record<string, Kind<unknown>>>(index: number, kinds: Kinds): Read<Kinds> {
    const given = this.values[index] ?? {};
    if (typeof given !== "object" || Array.isArray(given))
      throw new ScriptError(`${this.name}() takes its options as { ... }${this.not(given)}.`);
    const found: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(given)) {
      const known = Object.hasOwn(kinds, key) ? kinds[key] : undefined;
      if (!known) {
        const names = Object.keys(kinds).join(", ");
        this.warnings.add(
          `${this.name}() has no option \`${key.slice(0, 40)}\`. It takes ${names}.`,
        );
        continue;
      }
      const read = known.read(value);
      if (read === undefined)
        throw new ScriptError(
          `${this.name}() needs \`${key}\` to be ${known.wants}${this.not(value)}.`,
        );
      found[key] = read;
    }
    return found as Read<Kinds>;
  }

  private not(value: unknown): string {
    if (value === undefined) return "";
    const shown = JSON.stringify(value);
    return `, not ${shown.length > 60 ? `${shown.slice(0, 60)}...` : shown}`;
  }
}

const timing = { start, duration: seconds };
const placing = { at: place, dx: units, dy: units, id, tone: color, start };
type PlaceOptions = Read<typeof placing> & { size?: [number, number] };

// ---- What each call does

type Verb = (stage: AnimationRecorder, args: Arguments) => unknown;

/** What a script gets for a thing on the stage. */
const returned = ({ id }: Thing) => ({ thing: id });
const plainPoint = ({ x, y }: Vec) => ({ x, y });
const rounded = (points: readonly Vec[]): Point[] =>
  straighten(points).map(({ x, y }) => [coordinate(x), coordinate(y)]);

const labeled =
  (what: "box" | "token" | "text"): Verb =>
  (stage, args) =>
    returned(
      stage.labeled(
        what,
        args.get(0, "a label", label),
        args.options(1, { ...placing, size: sides }),
      ),
    );

const fade =
  (opacity: 0 | 1): Verb =>
  (stage, args) => {
    const things = stage.findAll(args.get(0, "what to change", targets));
    const { start, duration = 0.35 } = args.options(1, timing);
    const at = stage.schedule(start, duration);
    stage.change({ ids: things.map(({ id }) => id), at, for: duration, opacity });
  };

const effect =
  (name: "pulse" | "shake", duration: number): Verb =>
  (stage, args) => {
    const things = stage.findAll(args.get(0, "what to change", targets));
    const at = stage.schedule(args.options(1, { start }).start, duration);
    // It leaves nothing behind, so there is nothing to see before the steps.
    if (stage.step)
      stage.change({ ids: things.map(({ id }) => id), at, for: duration, effect: name });
  };

/** Moves `thing` along a curve to `to`. */
function travel(
  stage: AnimationRecorder,
  thing: Thing,
  to: Vec,
  { at, duration, bend, ease }: { at: number; duration: number; bend: number; ease: Ease },
) {
  const from = stage.center(thing);
  const path = rounded(curve(from, control(from, to, bend), to));
  if (stage.settles(thing, "path", at + duration)) thing.center = to;
  stage.change({ ids: [thing.id], at, for: duration, ease, path });
}

const verbs: Record<string, Verb> = {
  step: (stage, args) => stage.beginStep(args.get(0, "its text", label)),
  endStep: (stage) => stage.endStep(),
  option: (stage, args) => {
    const name = args.get(0, "a name", label);
    const list = kind(`an array of 1 to ${recordingLimits.values} values`, (value) => {
      const values = Array.isArray(value) ? value.map(label.read) : [];
      const isList = values.length > 0 && values.length <= recordingLimits.values;
      return isList && values.every((one) => one !== undefined) ? (values as string[]) : undefined;
    });
    return stage.option(name, args.get(1, "its choices", list));
  },

  el: (stage, args) => returned(stage.one(args.get(0, "an id", target))),
  center: (stage, args) => plainPoint(stage.place(args.get(0, "a thing", target))),
  along: (stage, args) => {
    const { points } = stage.way(args.get(0, "an edge", target));
    const at = args.has(1) ? args.get(1, "how far along", share) : 0.5;
    return plainPoint(sample(points, 24)[Math.round(24 * at)] as Vec);
  },

  box: labeled("box"),
  token: labeled("token"),
  text: labeled("text"),
  icon: (stage, args) => {
    const name = args.get(0, "a name", label);
    if (!stage.stage.icons.has(name))
      throw new ScriptError(`icon("${name}") needs a Lucide name, written as text in the call.`);
    const { at, dx, dy, size = [28, 28], ...rest } = args.options(1, { ...placing, size: sides });
    const center = stage.placed(at, dx, dy);
    const [w, h] = size;
    const item = { kind: "icon", icon: name, ...coordinates(center), w, h } as const;
    return returned(stage.put(item, { center, w, h }, rest));
  },
  circle: (stage, args) => {
    const { at, dx, dy, size: w = 34, ...rest } = args.options(0, { ...placing, size });
    const center = stage.placed(at, dx, dy);
    const item = { kind: "circle", ...coordinates(center), w, h: w } as const;
    return returned(stage.put(item, { center, w, h: w }, rest));
  },
  draw: (stage, args) => {
    const d = args.get(0, "an SVG path", kind("a text", asText));
    const path = readPath(d.slice(0, 20_000));
    if (!path)
      throw new ScriptError(
        `draw() needs an SVG path, such as "M100 80 L200 80", not "${d.slice(0, 60)}".`,
      );
    const kinds = { start, duration: seconds, id, tone: color, fill: flag, dashed: flag };
    const { duration = 0.7, fill, dashed, ...rest } = args.options(1, kinds);
    const own = rest.id ?? stage.lineId("shape");
    if (stage.isTaken(own))
      throw new ScriptError(
        `There is already something with the id "${own}". Give this shape another.`,
      );
    const { x1, y1, x2, y2 } = boundsOf(path.points);
    const center = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const item = {
      kind: "path",
      d: path.data,
      ...(fill && { fill }),
      ...(dashed && { dashed }),
      ...coordinates(center),
      w: coordinate(x2 - x1),
      h: coordinate(y2 - y1),
    } as const;
    const thing = stage.put(
      item,
      { center, w: x2 - x1, h: y2 - y1 },
      { ...rest, id: own },
      !!dashed,
    );
    if (!dashed) drawItself(stage, thing, rest.start, duration, duration);
    return returned(thing);
  },

  send: (stage, args) => {
    if (!stage.step) throw new ScriptError("send() goes inside step(text, () => { ... }).");
    const route = args.get(0, "an edge", target);
    const text = args.has(1) ? args.get(1, "a label", label) : "";
    const kinds = { ...timing, tone: color, id, dx: units, dy: units, stop: share };
    const { start, tone, id: own, dx = 0, dy = 0, duration = 0.9, stop } = args.options(2, kinds);
    const way = stage.way(route);
    const points = sample(way.points, 96).map(({ x, y }) => ({ x: x + dx, y: y + dy }));
    const thing = stage.labeled(
      "token",
      text,
      { at: points[0], ...(tone && { tone }), ...(own && { id: own }) },
      false,
    );
    const count =
      stop === undefined ? stopBefore(stage, way.to, points, thing) : Math.round(96 * stop) + 1;
    const shown = points.slice(0, Math.max(2, count));
    const at = stage.schedule(start, Math.max(0.2, duration + 0.1));
    const ids = [thing.id];
    stage.change({ ids, at, for: 0.2, opacity: 1 });
    thing.center = shown.at(-1) as Vec;
    stage.settles(thing, "path", at + 0.1 + duration);
    stage.change({ ids, at: at + 0.1, for: duration, ease: "power1.inOut", path: rounded(shown) });
    return returned(thing);
  },
  move: (stage, args) => {
    const things = stage.find(args.get(0, "what to move", target));
    const to = stage.place(args.get(1, "where to", place));
    const kinds = { ...timing, dx: units, dy: units, bend: units, ease };
    const options = args.options(2, kinds);
    const { dx = 0, dy = 0, bend = 0, duration = 0.7, ease: how = "power2.inOut" } = options;
    const end = { x: to.x + dx, y: to.y + dy };
    const at = stage.schedule(options.start, duration);
    // Things that share an id keep their places around the first one.
    const from = stage.center(things[0] as Thing);
    for (const thing of things) {
      const { x, y } = stage.center(thing);
      const own = { x: end.x + x - from.x, y: end.y + y - from.y };
      travel(stage, thing, own, { at, duration, bend, ease: how });
    }
  },
  swap: (stage, args) => {
    const [a, b] = [
      stage.one(args.get(0, "a thing", target)),
      stage.one(args.get(1, "another", target)),
    ];
    const [p, q] = [stage.center(a), stage.center(b)];
    const { start, duration = 0.9, ...options } = args.options(2, { ...timing, bend: units, ease });
    const how = {
      at: stage.schedule(start, duration),
      duration,
      bend: options.bend ?? Math.hypot(q.x - p.x, q.y - p.y) / 4,
      ease: options.ease ?? ("power2.inOut" as const),
    };
    travel(stage, a, q, how);
    travel(stage, b, p, how);
  },

  connect: (stage, args) => {
    const [from, to] = [args.get(0, "where from", place), args.get(1, "where to", place)];
    const kinds = {
      ...timing,
      id,
      tone: color,
      label,
      dashed: flag,
      head: flag,
      stop: share,
      bend: units,
    };
    const options = args.options(2, kinds);
    const { duration = 0.7, label: text, dashed, head = true, stop, bend = 0, ...rest } = options;
    const isNamed = [args.at(0), args.at(1)].every((end) => typeof end === "string");
    const own = rest.id ?? (isNamed ? `${from}->${to}` : stage.lineId("line"));
    if (stage.isTaken(own))
      throw new ScriptError(`There is already a line "${own}". Give this one another id.`);
    const [first, last] = [from, to].map(
      (end): End => (typeof end === "string" ? stage.one(end).id : [end.x, end.y]),
    ) as [End, End];
    const item = {
      kind: "line",
      from: first,
      to: last,
      head,
      bend,
      ...(text && { label: oneLine(text) }),
      ...(dashed && { dashed }),
      ...(stop !== undefined && { stop }),
    } as const;
    const font = { family: fonts.sans, ...fonts.edge };
    const none = { center: { x: 0, y: 0 }, w: 0, h: 0, ...(text && { label: { font } }) };
    const thing = stage.put(item, none, { ...rest, id: own }, false);
    // Its label fades in from the middle of the time.
    const length = text ? Math.max(duration, duration / 2 + 0.3) : duration;
    drawItself(stage, thing, rest.start, duration, length);
    return returned(thing);
  },
  cut: (stage, args) => {
    const route = args.get(0, "a line", target);
    const kinds = { start, at: share, id, tone: color };
    const {
      at = 0.5,
      id: own = `cut-${route}`,
      tone = "error",
      start: when,
    } = args.options(1, kinds);
    const { points, on, isBack } = stage.way(route);
    // An edge of the diagram stays where it is, so the cross does too.
    const { x, y } = sample(points, 24)[Math.round(24 * at)] as Vec;
    const here: Point = [coordinate(x), coordinate(y)];
    const isFixed = typeof on === "string" && !stage.isItem(on);
    const item = {
      kind: "cross",
      on: isFixed ? ([here, here] as [Point, Point]) : on,
      at: isBack && !isFixed ? 1 - at : at,
    } as const;
    const cuts = typeof on === "string" ? { cuts: on } : {};
    const none = { center: { x: 0, y: 0 }, w: 0, h: 0, ...cuts };
    return returned(stage.put(item, none, { id: own, tone, ...(when && { start: when }) }));
  },

  show: fade(1),
  hide: fade(0),
  pulse: effect("pulse", 0.5),
  shake: effect("shake", 0.42),
  tone: (stage, args) => {
    const things = stage.findAll(args.get(0, "what to color", targets));
    const name = args.get(1, "a color", colorOrPlain);
    const { start, duration = 0.35 } = args.options(2, timing);
    const at = stage.schedule(start, duration);
    const { step } = stage;
    const ids = things.map(({ id }) => id);
    const change = stage.change({ ids, at, for: duration, tone: name });
    for (const thing of things) {
      const { cleared } = thing;
      // A thing that turns plain and is colored again in one step keeps its color in between.
      if (name !== "plain" && cleared && cleared.step === step && cleared.change.at <= at)
        cleared.change.ids = cleared.change.ids.filter((id) => id !== thing.id);
      delete thing.cleared;
      if (step && name === "plain" && thing.colored !== step) thing.cleared = { step, change };
      if (step && name !== "plain") thing.colored = step;
    }
  },
  set: (stage, args) => {
    const thing = stage.one(args.get(0, "what to change", target));
    const text = args.get(1, "a text", label);
    const { start, duration = 0.35 } = args.options(2, timing);
    if (!thing.label) throw new ScriptError(`"${thing.id}" has no label to change.`);
    const { font, room, padding } = thing.label;
    const line = oneLine(text);
    const width = stage.stage.measure(line, font);
    const { item } = thing;
    if (padding !== undefined && item && "w" in item && width + padding > item.w) {
      // It is as wide as its longest text from the start.
      thing.w = Math.min(width + padding, stage.stage.width);
      item.w = coordinate(thing.w);
      if (thing.label.wrap !== undefined) thing.label.wrap = thing.w - padding;
    }
    const size = room !== undefined && width > room ? coordinate((font.size * room) / width) : 0;
    const at = stage.schedule(start, duration);
    stage.change({
      ids: [thing.id],
      at,
      for: duration,
      label: stage.wrapped(line, thing.label),
      ...(size && { size }),
    });
  },
  focus: (stage, args) => {
    const lit = args.has(0) ? stage.findAll(args.get(0, "what to show", targets)) : undefined;
    const { start, duration = 0.35 } = args.options(1, timing);
    const { ids, dim } = stage.focused(lit);
    stage.change({ ids, dim, at: stage.schedule(start, duration), for: duration });
  },
};

const coordinates = ({ x, y }: Vec) => ({ x: coordinate(x), y: coordinate(y) });

/** Shows a line or shape, which in a step draws itself. */
function drawItself(
  stage: AnimationRecorder,
  { id }: Thing,
  start: Start | undefined,
  duration: number,
  length: number,
) {
  if (!stage.step) return;
  const at = stage.schedule(start, length);
  stage.change({ ids: [id], at, for: 0, opacity: 1 });
  stage.change({ ids: [id], at, for: duration, ease: "power1.inOut", draw: true });
}

/**
 * How many of `points` a token travels to stop just before the box `to`, so it covers neither the
 * box nor its label; all of them without a box.
 */
function stopBefore(
  stage: AnimationRecorder,
  to: string | undefined,
  points: readonly Vec[],
  { w, h }: Thing,
): number {
  // A second edge between the same boxes has an id such as `a->b-2`.
  const id = to && [to, to.replace(/-\d+$/, "")].find(stage.isTaken);
  if (!id) return points.length;
  const { x1, y1, x2, y2 } = stage.bounds(stage.one(id));
  const [dx, dy] = [w / 2 + 6, h / 2 + 6];
  const first = points.findIndex(
    ({ x, y }, i) => i > 0 && x > x1 - dx && x < x2 + dx && y > y1 - dy && y < y2 + dy,
  );
  return first < 0 ? points.length : first;
}
