/**
 * Records one run of an animation's script: a model of the stage, which the calls of
 * `animation-verbs.ts` change, and the steps with their changes. Places are the centers of things.
 */
import { createHash } from "node:crypto";
import type { EdgeSpec } from "../../diagram-next/context.ts";
import { routeAgain } from "../../diagram-next/route.ts";
import { fonts } from "../../diagram-next/style.ts";
import type { Scene, TextLine, Wire } from "../../diagram-next/types.ts";
import {
  type Bounds,
  boundsOf,
  control,
  curve,
  distance,
  sample,
  type Vec,
} from "../../figure/curve.ts";
import type { FontSpec, Measure } from "../../figure/font.ts";
import {
  type Change,
  type Ease,
  type Edge,
  type End,
  type Item,
  type Place,
  type Point,
  type RecordedStep,
  type Route,
  recordingLimits,
  type Tone,
} from "../../figure/recording.ts";
import { StageGeometry } from "../../figure/stage-geometry.ts";
import { type Placement, ScriptError, type Start } from "./animation-arguments.ts";
import {
  ContainerLayout,
  type ContainerSize,
  type ContainerSpec,
  emptySize,
  grown,
} from "./animation-container.ts";
import { FRAME_PADDING, looks } from "./animation-looks.ts";
import { coordinate, readPath, roundCorners, straighten } from "./animation-path.ts";

/** What a script starts from. */
export interface AnimationStage {
  width: number;
  height: number;
  /** The diagram, `offset` from the stage's top left. */
  scene?: Scene;
  /** The edges of the diagram that can be routed again. */
  edges: readonly EdgeSpec[];
  offset: Vec;
  measure: Measure;
  /** The Lucide icons that a script may add. */
  icons: ReadonlySet<string>;
}

/** Anything on the stage with an id. */
export interface Thing {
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
  /** The way of an edge of the diagram now, from outline to outline. */
  way?: Vec[];
  /** The part of the diagram that it belongs to, such as the record of a field. */
  parent?: string;
  label?: Label;
  /** It was added without a place, in this step or before the first. */
  unplaced?: { step: OpenStep | undefined };
  /** When it starts to show in the step that adds it. */
  shownAt?: number;
  /** What a row, column, or grid holds. */
  holds?: Holding;
  /** The row, column, or grid that it is in. */
  within?: Thing;
  /** `take` picked it, so its place is free once it leaves. */
  isTaken?: boolean;
  /** How far `move` nudged it from its place in a container. */
  nudge?: Vec;
  /** The thing that it was put on, so that lying over it is meant. */
  on?: string;
  /** A message that `send` added. */
  isMessage?: boolean;
  /** The tone a script gave it, and whether `spotlight` lights it up over that. */
  tone?: Tone | "plain";
  /** The line or edge that this cross lies on. */
  cuts?: string;
  /** Whether it has had a tone, and in which step it got the last. */
  colored?: OpenStep;
  /** The change of this step that took its tone away. */
  cleared?: { step: OpenStep; change: Change };
  /** When the last change to each property ends in the step being recorded. */
  settled: { step?: OpenStep; at: Record<string, number> };
}

interface Holding {
  spec: ContainerSpec;
  things: Thing[];
}

/** How something moves. */
export interface Motion {
  at: number;
  duration: number;
  bend: number;
  ease: Ease;
}

interface Label {
  /** What it says now. */
  text: string;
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
/** Between a thing and what is placed beside it, and the same for a row, column, or grid. */
const GAP = { thing: 12, container: 40 };
/** How long an edge takes to fade between its way and the straight line of a move. */
const EDGE_FADE = 0.3;
/** A way this close to the straight line needs no fade. */
const SAME_WAY = 2;

/** The sizes that things turned out to need, by id, for a second run. */
export interface LearnedSizes {
  widths: Map<string, number>;
  containers: Map<string, ContainerSize>;
}

/** What a run recorded until it ended. */
export interface RecordedStage {
  /** The hashes of its first picture and its steps. */
  start: string;
  steps: string[];
  content: Record<string, RecordedStep>;
  drawn: Record<string, Place>;
  edges: Record<string, Edge>;
}

/** What the picture alone does not tell about a still. */
export interface Meant {
  /** The pairs of things of which one was put on the other. */
  pairs: ReadonlySet<string>;
  /** The things that nobody gave a place. */
  unplaced: ReadonlySet<string>;
}

/** What the checks in `animation-checks.ts` read, besides the steps. */
export interface CheckedRun {
  start: RecordedStep;
  steps: readonly RecordedStep[];
  edges: Record<string, Edge>;
  /** Every part of the diagram but its edges, where it was drawn. */
  parts: ReadonlyMap<string, Place>;
  meant: readonly Meant[];
  /** The tokens that `send` added. */
  messages: ReadonlySet<string>;
  /** The container of each thing that is in one after the last step. */
  containers: ReadonlyMap<string, string>;
  scene?: Scene;
  offset: Vec;
  measure: Measure;
}

/** The key in `Meant.pairs` of two things, either way round. */
export const pairOf = (a: string, b: string) => [a, b].sort().join("\n");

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
  private readonly geometry = new StageGeometry((id) => {
    this.followEdges();
    return this.things.get(id) as Thing;
  });
  /** What the next run can start with. */
  readonly sizes: LearnedSizes;
  /** Things whose size grew after others may have been placed beside them. */
  readonly outgrown = new Set<string>();
  private readonly meant: Meant[] = [];
  private readonly edges: Record<string, Edge> = {};
  /** How far each shape of the diagram is from where it was drawn. */
  private readonly shifted = new Map<string, Vec>();
  /** Whether a shape has moved since its edges were routed. */
  private isEdgeLate = false;
  /** The ways of edges now, and by the last step. */
  private readonly routes = new Map<string, Route>();
  private readonly recorded = new Map<string, Route>();
  /** The moves of the shapes of the diagram in this step. */
  private moves: { id: string; at: number; end: number; from: Vec }[] = [];
  private lit: Thing[] = [];
  private open: OpenStep | undefined;
  private calls = 0;
  private characters = 0;

  constructor(
    stage: AnimationStage,
    choices: ReadonlyMap<string, string>,
    sizes: LearnedSizes = { widths: new Map(), containers: new Map() },
  ) {
    this.sizes = sizes;
    this.stage = stage;
    this.choices = choices;
    if (stage.scene) this.addScene(stage.scene, stage.offset);
  }

  /** Counts a call of the script, and fails when there are too many. */
  countCall() {
    this.calls += 1;
    if (this.calls > CALLS)
      throw new ScriptError(`The script makes over ${CALLS} calls. Check its loops.`);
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
      const text = lines.flatMap((one) => (one.muted ? [] : [one.text])).join(" ");
      return { label: { text, font, ...(room !== undefined && { room }) } };
    };
    // As the renderer stacks them, so an id that two share means the lower one.
    for (const { id, rect, title, tab } of scene.frames) {
      const text = title ?? tab;
      const label = text ? { text, font: { family: fonts.sans, ...fonts.tab } } : undefined;
      add(id, corners(rect), label && { label });
    }
    for (const { id, d, lines } of scene.decos)
      add(id, boundsOf(readPath(d)?.points ?? [{ x: 0, y: 0 }]), labelOf(lines ?? []));
    for (const wire of scene.wires) {
      const { id, label } = wire;
      const route = this.routeOf(wire);
      this.routes.set(id, route);
      this.recorded.set(id, route);
      const font = { family: fonts.sans, ...fonts.edge };
      add(id, boundsOf(wire.points), {
        way: route.route.map(vec),
        ...(label && { label: { text: label.text, font } }),
      });
    }
    for (const { id, rect, lines, kind, parent } of scene.shapes) {
      const isBare = kind === "text" || kind === "actor";
      const more = labelOf(lines, isBare ? undefined : rect.w - 16);
      add(id, corners(rect), { ...more, ...(parent && { parent }) });
    }
  }

  private add(thing: Thing, name: string) {
    this.things.set(thing.id, thing);
    this.named.set(name, [...(this.named.get(name) ?? []), thing]);
  }

  /** The way of an edge of the diagram on the stage. */
  private routeOf({ points, curve: isCurve, label }: Wire): Route {
    const [a, k, b] = points;
    const { x: dx, y: dy } = this.stage.offset;
    const line = isCurve && a && k && b ? curve(a, k, b) : roundCorners(points, 6);
    return {
      route: rounded(line.map(({ x, y }) => ({ x: x + dx, y: y + dy }))),
      ...(label && {
        labelAt: [
          coordinate(label.rect.x + label.rect.w / 2 + dx),
          coordinate(label.rect.y + label.rect.h / 2 + dy),
        ] as Point,
      }),
    };
  }

  /** Routes the edges of the shapes that moved, before anything reads where they are. */
  private followEdges() {
    const { scene, edges } = this.stage;
    if (!this.isEdgeLate || !scene) return;
    this.isEdgeLate = false;
    for (const wire of routeAgain(scene, edges, this.shifted)) {
      const route = this.routeOf(wire);
      const thing = this.things.get(wire.id);
      this.routes.set(wire.id, route);
      if (thing) thing.way = route.route.map(vec);
    }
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
  /** All of `targets`; a row, column, or grid stands for what it holds as well. */
  findAll = (targets: readonly string[]): Thing[] => [
    ...new Set(
      targets
        .flatMap((target) => this.find(target))
        .flatMap((thing) => [thing, ...(thing.holds?.things ?? [])]),
    ),
  ];
  one = (target: string) => this.find(target)[0] as Thing;

  bounds = (thing: Thing): Bounds => {
    this.followEdges();
    return this.geometry.bounds(thing);
  };
  center = (thing: Thing): Vec => {
    this.followEdges();
    return this.geometry.center(thing);
  };

  /** The points of an edge or line, and none for anything else. */
  private wayOf(thing: Thing): Vec[] {
    this.followEdges();
    if (thing.item?.kind === "line") return this.geometry.lineWay(thing.item);
    return [...(thing.way ?? [])];
  }
  private isLine = (thing: Thing | undefined): boolean =>
    thing !== undefined && (thing.way !== undefined || thing.item?.kind === "line");

  /**
   * The way along `route`: an edge either way round, or straight from `a` to `b` for an `a->b`
   * without an edge. `on` is what a mark on it holds on to.
   */
  way(route: string): { points: Vec[]; to?: string; on: string | [End, End]; isBack: boolean } {
    const [, from, to] = /^(.*\S)\s*->\s*(\S.*)$/s.exec(route) ?? [];
    const line = (id: string) => {
      const thing = this.named.get(id)?.[0] ?? this.things.get(id);
      return this.isLine(thing) ? thing : undefined;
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

  /** Where the center of something `w` by `h` goes; `spec` is that of a row, column, or grid. */
  private placeAt(
    place: Exclude<Placement, { in: string }>,
    w: number,
    h: number,
    spec: ContainerSpec | undefined,
  ): Vec {
    if ("at" in place) return place.at;
    const target = "on" in place ? place.on : place.of;
    const thing = this.named.get(target)?.[0] ?? this.things.get(target);
    let around: Bounds;
    if (this.isLine(thing) || (!thing && target.includes("->"))) {
      const { x, y } = sample(this.way(target).points, 24)[
        Math.round(24 * (place.along ?? 0.5))
      ] as Vec;
      around = { x1: x, y1: y, x2: x, y2: y };
    } else around = this.bounds(this.one(target));
    const { x1, y1, x2, y2 } = around;
    const center = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    if ("on" in place) return center;
    const gap = place.gap ?? (spec || thing?.holds ? GAP.container : GAP.thing);
    // Containers side by side have their titles in line.
    const inset = (one: ContainerSpec) => (one.hasOutline ? FRAME_PADDING : 0);
    const beside =
      spec && thing?.holds ? y1 + inset(thing.holds.spec) - inset(spec) + h / 2 : center.y;
    return {
      above: { x: center.x, y: y1 - gap - h / 2 },
      below: { x: center.x, y: y2 + gap + h / 2 },
      leftOf: { x: x1 - gap - w / 2, y: beside },
      rightOf: { x: x2 + gap + w / 2, y: beside },
    }[place.side];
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

  /** Counts what is recorded, so that a script cannot fill the server's memory. */
  private count(part: unknown) {
    this.characters += JSON.stringify(part).length;
    if (this.characters > recordingLimits.characters)
      throw new ScriptError("The animation is too long to record. Split it, or check its loops.");
  }

  /** The name of a new thing, `id` or its kind and number, and the id of its own. */
  naming(kind: string, id: string | undefined): Naming {
    const name = id ?? this.numbered(kind);
    let own = name;
    for (let n = 2; this.things.has(own); n += 1) own = `${name}-${n}`;
    return { name, own };
  }

  /** Adds an item that fades in at `start` within a step. */
  addItem(
    item: ItemWithoutId,
    thing: Pick<Thing, "center" | "w" | "h" | "label" | "cuts">,
    { name, own }: Naming,
    { tone, start }: { tone?: Tone; start?: Start },
    appear = true,
  ): Thing {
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
    if (open && appear) {
      const at = this.schedule(start, 0.3);
      added.shownAt = at;
      this.change({ ids: [own], at, for: 0.3, ease: "power2.inOut", opacity: 1 });
    }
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
      ({ item }) => item && ["line", "shape", "cross"].includes(item.kind),
    );
    return `${kind}-${lines.length + 1}`;
  };
  /** Whether a script can use `id` for something on the stage. */
  isKnown = (id: string) => this.named.has(id);
  /** A box, token, or text around `label`. */
  labeled(
    kind: "box" | "token" | "text",
    label: string,
    { place, size, id, ...rest }: AddOptions & { size?: [number, number] },
    appear = true,
  ): Thing {
    const { height, padding, ...font } = looks[kind];
    const line = oneLine(label);
    const naming = this.naming(kind, id);
    const needed = Math.min(this.stage.measure(line, font) + padding, this.stage.width);
    const [w, h] = size ?? [Math.max(needed, this.sizes.widths.get(naming.own) ?? 0), height];
    const wrap = kind === "box" ? w - padding : undefined;
    return this.addPlaced(
      { w, h, label: { text: line, font, wrap, ...(!size && { padding }) } },
      place,
      (at) => ({ kind, label: this.wrapped(line, { font, wrap }), ...at, w: coordinate(w), h }),
      naming,
      rest,
      appear,
    );
  }

  /**
   * Adds something with a size where `place` says. Without a place it goes to the middle of the
   * stage, until a row, column, or grid takes it. `spec` is that of a container.
   */
  addPlaced(
    thing: Pick<Thing, "w" | "h" | "label">,
    place: Placement | undefined,
    item: (at: Vec) => ItemWithoutId,
    naming: Naming,
    look: { tone?: Tone; start?: Start },
    appear = true,
    spec?: ContainerSpec,
  ): Thing {
    const { width, height } = this.stage;
    const isIn = place && "in" in place;
    // It must exist before anything is added.
    const container = isIn ? this.container(place.in) : undefined;
    if (container) this.checkRoom(container);
    const center =
      !place || isIn
        ? { x: width / 2, y: height / 2 }
        : this.placeAt(place, thing.w, thing.h, spec);
    const added = this.addItem(
      item(coordinates(center)),
      { ...thing, center },
      naming,
      look,
      appear,
    );
    if (!place || isIn) added.unplaced = { step: this.open };
    else if ("on" in place) added.on = this.restingOn(place.on);
    if (container) this.put([added], container, undefined, () => this.showing(added));
    return added;
  }
  /** The motion that goes along with a new thing that fades in. */
  showing = ({ shownAt = 0 }: Thing): Motion => {
    const { open } = this;
    if (open) open.duration = Math.max(open.duration, shownAt + 0.3);
    return { at: shownAt, duration: 0.3, bend: 0, ease: "power2.inOut" };
  };
  /** The own id of what lies at `target`; an edge is no such thing. */
  private restingOn(target: string): string | undefined {
    const thing = this.named.get(target)?.[0] ?? this.things.get(target);
    return this.isLine(thing) ? undefined : thing?.id;
  }

  // ---- Rows, columns, and grids

  /** Adds a container for `things`, which move into it. */
  addContainer(
    things: Thing[],
    spec: ContainerSpec,
    title: string | undefined,
    { place, id, ...look }: AddOptions,
  ): Thing {
    for (const thing of things) this.checkLoose(thing);
    if (spec.slots !== undefined && things.length > spec.slots)
      throw new ScriptError(
        `${spec.kind}() has ${spec.slots} slots for ${things.length} things. Give it more \`slots\`.`,
      );
    const naming = this.naming(spec.kind, id);
    const { height: _, padding, ...font } = looks.title;
    const line = oneLine(title ?? "");
    const known = this.sizes.containers.get(naming.own) ?? emptySize();
    const size = grown(
      spec,
      { ...known, title: Math.max(known.title, line ? this.stage.measure(line, font) : 0) },
      things,
    );
    this.sizes.containers.set(naming.own, size);
    const { w, h } = new ContainerLayout(spec, size);
    const frame = this.addPlaced(
      { w, h, label: { text: line, font } },
      place,
      (at) => ({
        kind: "frame",
        ...(line && { label: line }),
        ...(spec.hasOutline && { outline: true }),
        ...this.frameOf(spec, size),
        ...at,
      }),
      naming,
      look,
      true,
      spec,
    );
    frame.holds = { spec, things: [] };
    this.put(things, frame, undefined, () => this.showing(frame));
    return frame;
  }
  /** The size and the places of a container, as its item has them. */
  private frameOf(spec: ContainerSpec, size: ContainerSize) {
    const layout = new ContainerLayout(spec, size);
    const slots = layout.slots().map(({ x, y, w, h }) => ({
      ...coordinates({ x, y }),
      w: coordinate(w),
      h: coordinate(h),
    }));
    return {
      w: coordinate(layout.w),
      h: coordinate(layout.h),
      ...(slots.length && { slots }),
    };
  }

  /** The container `target`; fails for anything else. */
  container(target: string): Thing {
    const thing = this.one(target);
    if (!thing.holds)
      throw new ScriptError(
        `"${target}" holds nothing. Only what row(), column(), and grid() return does.`,
      );
    return thing;
  }
  private checkLoose(thing: Thing) {
    if (thing.holds)
      throw new ScriptError(
        `"${thing.id}" cannot go into another container. Use one grid(), or place it with \`below\` or \`rightOf\`.`,
      );
    if (this.isLine(thing) || thing.item?.kind === "cross")
      throw new ScriptError(`"${thing.id}" is a line, which no container can hold.`);
  }
  private checkRoom({ id, holds }: Thing, more = 1) {
    const { slots } = holds?.spec ?? {};
    if (slots !== undefined && (holds?.things.length ?? 0) + more > slots)
      throw new ScriptError(
        `All ${slots} slots of "${id}" are taken. Give it more \`slots\`, or move or hide what take() returned first.`,
      );
  }

  /** Puts `things` into `container`, at `index` or the end. `how` is asked for when one moves. */
  put(things: Thing[], container: Thing, index: number | undefined, how: () => Motion) {
    const holds = container.holds as Holding;
    for (const thing of things) this.checkLoose(thing);
    const fresh = things.filter(({ within }) => within !== container).length;
    this.checkRoom(container, fresh);
    for (const thing of things) {
      this.leave(thing, how, container);
      delete thing.on;
      thing.within = container;
    }
    const at = Math.min(index ?? holds.things.length, holds.things.length);
    holds.things.splice(at, 0, ...things);
    this.arrange(container, how);
  }

  /** Takes `thing` out of its container, where the others close up; not yet in `next`. */
  leave(thing: Thing, how: () => Motion, next?: Thing) {
    const { within } = thing;
    delete thing.within;
    delete thing.isTaken;
    delete thing.nudge;
    if (!within?.holds) return;
    within.holds.things = within.holds.things.filter((one) => one !== thing);
    if (within !== next) this.arrange(within, how);
  }

  /** Moves everything in `container` to its place. */
  private arrange(container: Thing, how: () => Motion) {
    const { spec, things } = container.holds as Holding;
    this.resize(container);
    const size = this.sizes.containers.get(container.id) as ContainerSize;
    const centers = new ContainerLayout(spec, size).centers(things);
    for (const [i, thing] of things.entries()) {
      const { x, y } = centers[i] as Vec;
      const { x: nx, y: ny } = thing.nudge ?? { x: 0, y: 0 };
      const to = { x: container.center.x + x + nx, y: container.center.y + y + ny };
      const { item, unplaced } = thing;
      if (unplaced && unplaced.step === this.open && item && "x" in item && item.kind !== "shape") {
        // Nobody has seen it anywhere yet.
        delete thing.unplaced;
        thing.center = to;
        thing.home = to;
        Object.assign(item, coordinates(to));
      } else this.travel(thing, to, how);
    }
  }

  /** Makes `container` as large as what it holds needs, from its top left. */
  private resize(container: Thing) {
    const { spec, things } = container.holds as Holding;
    const before = this.sizes.containers.get(container.id) as ContainerSize;
    const size = grown(spec, before, things);
    this.sizes.containers.set(container.id, size);
    const [was, now] = [this.frameOf(spec, before), this.frameOf(spec, size)];
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    // The next run knows its size from the start.
    this.outgrown.add(container.id);
    const { x, y } = container.center;
    container.center = { x: x + (now.w - was.w) / 2, y: y + (now.h - was.h) / 2 };
    container.home = container.center;
    Object.assign(container, { w: now.w, h: now.h });
    Object.assign(container.item as Item, now, coordinates(container.center));
  }

  // ---- Moves

  /**
   * Moves `things` by the same way, so that the first gets to `to`, or all by `nudge`. What they
   * hold goes along, and what was in a container leaves it, unless it is only nudged.
   */
  move(things: Thing[], to: Placement | { nudge: Vec }, how: () => Motion) {
    const [first] = things;
    if (!first || "in" in to) return;
    for (const thing of things) this.checkMovable(thing);
    const from = this.center(first);
    const isNudge = "nudge" in to;
    const end = isNudge
      ? { x: from.x + to.nudge.x, y: from.y + to.nudge.y }
      : this.placeAt(to, first.w, first.h, first.holds?.spec);
    const all = [...new Set(things.flatMap((thing) => [thing, ...this.partsOf(thing)]))];
    const targets = all.map((thing) => {
      const { x, y } = this.center(thing);
      return { x: end.x + x - from.x, y: end.y + y - from.y };
    });
    const moving = new Set(all.map(({ id }) => id));
    for (const thing of this.things.values())
      if (!moving.has(thing.id) && thing.on && moving.has(thing.on)) delete thing.on;
    for (const [i, thing] of all.entries()) {
      delete thing.unplaced;
      if (isNudge) {
        const { x, y } = thing.nudge ?? { x: 0, y: 0 };
        if (thing.within && !moving.has(thing.within.id))
          thing.nudge = { x: x + to.nudge.x, y: y + to.nudge.y };
      } else {
        if (thing.on && !moving.has(thing.on)) delete thing.on;
        if (thing.within && !moving.has(thing.within.id)) this.leave(thing, how);
      }
      this.travel(thing, targets[i] as Vec, how);
    }
    const on = "on" in to ? this.restingOn(to.on) : undefined;
    if (on) for (const thing of things) thing.on = on;
  }
  private checkMovable({ id, item, way }: Thing) {
    if (way || item?.kind === "line" || item?.kind === "cross")
      throw new ScriptError(`"${id}" follows its ends, so it cannot move. Move those.`);
  }
  /** What moves along with `thing`. */
  private partsOf({ id, holds, item }: Thing): Thing[] {
    if (holds) return holds.things;
    return item ? [] : [...this.things.values()].filter(({ parent }) => parent === id);
  }

  /** Moves `thing` alone to `to`; records nothing when it is there. */
  private travel(thing: Thing, to: Vec, how: () => Motion) {
    const from = this.center(thing);
    delete thing.unplaced;
    if (distance(from, to) < 0.01) return;
    const { item } = thing;
    if (!this.open && item && "x" in item && item.kind !== "shape") {
      thing.center = to;
      thing.home = to;
      Object.assign(item, coordinates(to));
      return;
    }
    const { at, duration, bend, ease } = how();
    const path = rounded(curve(from, control(from, to, bend), to));
    if (!this.settles(thing, "path", at + duration)) {
      this.change({ ids: [thing.id], at, for: duration, ease, path });
      return;
    }
    thing.center = to;
    this.change({ ids: [thing.id], at, for: duration, ease, path });
    if (item) return;
    this.moves.push({ id: thing.id, at, end: at + duration, from });
    this.shifted.set(thing.id, { x: to.x - thing.home.x, y: to.y - thing.home.y });
    this.isEdgeLate = true;
  }

  /** `a` and `b` get each other's place, in a container as well. */
  swap(a: Thing, b: Thing, how: () => Motion) {
    for (const [thing, other] of [
      [a, b],
      [b, a],
    ] as const) {
      this.checkMovable(thing);
      if (other.within) this.checkLoose(thing);
    }
    const spots = [a, b].map((thing) => ({
      center: this.center(thing),
      on: thing.on,
      nudge: thing.nudge,
      container: thing.within,
      index: thing.within?.holds?.things.indexOf(thing) ?? -1,
    }));
    for (const [i, thing] of [b, a].entries()) {
      const { container, nudge, index } = spots[i] as (typeof spots)[number];
      delete thing.within;
      delete thing.isTaken;
      delete thing.nudge;
      if (!container?.holds) continue;
      container.holds.things[index] = thing;
      thing.within = container;
      if (nudge) thing.nudge = nudge;
    }
    for (const [i, thing] of [b, a].entries()) {
      const { container, center, on } = spots[i] as (typeof spots)[number];
      if (container) this.arrange(container, how);
      else this.move([thing], { at: center }, how);
      if (on && on !== thing.id) thing.on = on;
    }
  }

  /** `fresh` gets the place of `old`, which leaves the stage. */
  replace(old: Thing, fresh: Thing, how: () => Motion) {
    const center = this.center(old);
    const { within, on } = old;
    this.checkLoose(fresh);
    if (within?.holds) {
      // It may be in the same container, before the old one.
      this.leave(fresh, how, within);
      const { things } = within.holds;
      things[things.indexOf(old)] = fresh;
      delete fresh.on;
      fresh.within = within;
      delete old.within;
      delete old.isTaken;
      delete old.nudge;
      this.arrange(within, how);
      return;
    }
    if (fresh.unplaced?.step === this.open && fresh.item && "x" in fresh.item) {
      delete fresh.unplaced;
      fresh.center = center;
      fresh.home = center;
      Object.assign(fresh.item, coordinates(center));
    } else this.move([fresh], { at: center }, how);
    if (on) fresh.on = on;
  }

  // ---- Looks

  /** Colors `things`; `plain` gives them their first color back. */
  color(things: Thing[], name: Tone | "plain", at: number, duration: number) {
    const { step } = this;
    const change = this.change({ ids: things.map(({ id }) => id), at, for: duration, tone: name });
    for (const thing of things) {
      const { cleared } = thing;
      // A thing that turns plain and is colored again in one step keeps its color in between.
      if (name !== "plain" && cleared && cleared.step === step && cleared.change.at <= at)
        cleared.change.ids = cleared.change.ids.filter((id) => id !== thing.id);
      delete thing.cleared;
      if (step && name === "plain" && thing.colored !== step) thing.cleared = { step, change };
      if (step && name !== "plain") thing.colored = step;
    }
  }
  /** Colors `things` for good, so that a spotlight on them ends. */
  tone(things: Thing[], name: Tone | "plain", at: number, duration: number) {
    this.color(things, name, at, duration);
    for (const thing of things) thing.tone = name;
    this.lit = this.lit.filter((thing) => !things.includes(thing));
  }
  /** Colors `things`, and gives those of the last spotlight their own color back. */
  spotlight(things: Thing[], name: Tone, at: number, duration: number) {
    const over = this.lit.filter((thing) => !things.includes(thing));
    const colors = new Set(over.map(({ tone = "plain" }) => tone));
    for (const own of colors)
      this.color(
        over.filter(({ tone = "plain" }) => tone === own),
        own,
        at,
        duration,
      );
    if (things.length) this.color(things, name, at, duration);
    this.lit = things;
  }

  /** Gives the label of `thing` the text `line`, unless it says that already. */
  relabel(thing: Thing, written: string, how: () => { at: number; duration: number }) {
    const { label, item } = thing;
    if (!label || (item?.kind === "frame" && !label.text))
      throw new ScriptError(`"${thing.id}" has no label to change.`);
    const line = oneLine(written);
    if (label.text === line) return;
    label.text = line;
    const { font, room, padding } = label;
    const width = this.stage.measure(line, font);
    if (padding !== undefined && item && "w" in item && width + padding > thing.w + 0.01) {
      const wide = Math.min(width + padding, this.stage.width);
      if (wide > thing.w) this.widen(thing, item, wide);
    }
    if (thing.holds) {
      const size = this.sizes.containers.get(thing.id) as ContainerSize;
      const title = Math.max(size.title, width);
      const before = { ...size };
      this.sizes.containers.set(thing.id, { ...size, title });
      if (
        this.frameOf(thing.holds.spec, before).w !==
        this.frameOf(thing.holds.spec, { ...size, title }).w
      )
        this.outgrown.add(thing.id);
    }
    const size = room !== undefined && width > room ? coordinate((font.size * room) / width) : 0;
    const { at, duration } = how();
    this.change({
      ids: [thing.id],
      at,
      for: duration,
      label: this.wrapped(line, label),
      ...(size && { size }),
    });
  }
  /** Makes an item as wide as its longest text, from when it was added. */
  private widen(thing: Thing, item: Item & Place, w: number) {
    thing.w = w;
    item.w = coordinate(w);
    if (thing.label?.wrap !== undefined) thing.label.wrap = w - (thing.label.padding ?? 0);
    this.sizes.widths.set(thing.id, w);
    this.outgrown.add(thing.id);
    if (thing.within) this.resize(thing.within);
  }

  /** `line` with a line break wherever the next word would go past the width of its label. */
  private wrapped(line: string, { font, wrap }: Pick<Label, "font" | "wrap">): string {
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
  /**
   * What `focus` on `lit` outlines and what it dims: everything else on the stage. An edge stays
   * with its two ends, and a cross with the line it cuts. Nothing of either without `lit`.
   */
  focused(lit: readonly Thing[] | undefined): { ids: string[]; dim: string[] } {
    if (!lit) return { ids: [], dim: [] };
    const all = [...this.things.values()];
    const kept = new Set(lit.map(({ id }) => id));
    for (const { id, way, item } of all) {
      const [, from, to] = /^(.+?)->(.+?)(-\d+)?$/.exec(id) ?? [];
      if ((way || item?.kind === "line") && from && to && kept.has(from) && kept.has(to))
        kept.add(id);
    }
    for (const { id, cuts } of all) if (cuts !== undefined && kept.has(cuts)) kept.add(id);
    return { ids: [...kept], dim: all.flatMap(({ id }) => (kept.has(id) ? [] : [id])) };
  }

  beginStep(text: string) {
    if (this.open) throw new ScriptError("A step cannot hold another step.");
    if (!this.steps.length) this.finish(this.first);
    if (this.steps.length >= recordingLimits.steps)
      throw new ScriptError(`An animation has at most ${recordingLimits.steps} steps.`);
    this.open = newStep(text);
  }
  endStep() {
    const { open } = this;
    if (!open) throw new ScriptError("There is no step to end.");
    this.finish(open);
    if (open.duration > 600) throw new ScriptError("A step takes at most 10 minutes.");
    this.open = undefined;
    this.steps.push(closed(open));
  }

  /** Ends `step`: its edges follow, and what lies on what on purpose is noted for its picture. */
  private finish(step: OpenStep) {
    this.followEdges();
    const moves = new Map<string, { at: number; end: number; from: Vec }>();
    for (const { id, at, end, from } of this.moves) {
      const known = moves.get(id);
      moves.set(id, {
        at: Math.min(at, known?.at ?? at),
        end: Math.max(end, known?.end ?? end),
        from: known?.from ?? from,
      });
    }
    this.moves = [];
    for (const { id, from, to } of moves.size ? this.stage.edges : []) {
      const ends = [moves.get(from), moves.get(to)].filter((move) => move !== undefined);
      const [before, route] = [this.recorded.get(id), this.routes.get(id)];
      if (!ends.length || !before || !route) continue;
      this.recorded.set(id, route);
      this.keepEdge(id);
      if (step === this.first) {
        this.change({ ids: [id], at: 0, for: 0, ...route, out: 0, in: 0 });
        continue;
      }
      const at = Math.min(...ends.map((move) => move.at));
      const end = Math.max(...ends.map((move) => move.end));
      const isStraight = (way: Point[], a: Vec, b: Vec) =>
        isBetween(way, this.straight(from, to, a, b));
      const centers = [from, to].map((one) => (this.things.get(one) as Thing).center) as [Vec, Vec];
      const starts = [from, to].map((one, i) => moves.get(one)?.from ?? centers[i]) as [Vec, Vec];
      // A label is beside its line, and on it while the line is straight.
      const isPlain = !route.labelAt;
      // Both fades must fit into a short move.
      const out =
        isPlain && isStraight(before.route, ...starts) ? 0 : Math.min(EDGE_FADE, end - at);
      const into = isPlain && isStraight(route.route, ...centers) ? 0 : EDGE_FADE;
      step.duration = Math.max(step.duration, end + into);
      this.change({ ids: [id], at, for: end + into - at, ...route, out, in: into });
    }
    const all = [...this.things.values()];
    this.meant.push({
      pairs: new Set(all.flatMap(({ id, on }) => (on ? [pairOf(id, on)] : []))),
      unplaced: new Set(all.flatMap(({ id, unplaced }) => (unplaced ? [id] : []))),
    });
  }
  /** The straight line of the edge `from->to` with its ends at `a` and `b`. */
  private straight(from: string, to: string, a: Vec, b: Vec): Vec[] {
    const at = new Map([
      [from, a],
      [to, b],
    ]);
    const geometry = new StageGeometry((id) => {
      const thing = this.things.get(id) as Thing;
      return { center: at.get(id) ?? thing.center, w: thing.w, h: thing.h };
    });
    return geometry.straightWay(from, to);
  }
  /** Records where an edge of the diagram was drawn, for what follows it. */
  private keepEdge(id: string) {
    const wire = this.stage.scene?.wires.find((one) => one.id === id);
    if (!wire || this.edges[id]) return;
    const { ends, head, tail } = wire;
    this.edges[id] = {
      ...(ends && { ends }),
      ...this.routeOf(wire),
      ...(head && { head }),
      ...(tail && { tail }),
    };
  }

  /** What the checks of the pictures need to know. */
  toCheck(): CheckedRun {
    const all = [...this.things.values()];
    const { scene, offset, measure } = this.stage;
    const of = (things: Thing[]) => new Set(things.map(({ id }) => id));
    return {
      start: closed(this.first),
      steps: this.steps,
      edges: this.edges,
      parts: new Map(
        all.flatMap(({ id, item, way, home, w, h }) =>
          item || way ? [] : [[id, { ...home, w, h }]],
        ),
      ),
      meant: this.meant,
      messages: of(all.filter(({ isMessage }) => isMessage)),
      containers: new Map(all.flatMap(({ id, within }) => (within ? [[id, within.id]] : []))),
      ...(scene && { scene }),
      offset,
      measure,
    };
  }

  /** What the run recorded, with its first picture and steps by their hashes. */
  result(): RecordedStage {
    const content: Record<string, RecordedStep> = {};
    const add = (step: RecordedStep) => {
      const digest = createHash("sha256").update(JSON.stringify(step)).digest("hex").slice(0, 12);
      content[digest] = step;
      return digest;
    };
    if (!this.steps.length) this.finish(this.first);
    const drawn = this.drawn();
    return {
      start: add(closed(this.first)),
      steps: this.steps.map(add),
      content,
      drawn,
      edges: this.edges,
    };
  }

  /** The places of the parts of the diagram that a step moves or that something holds on to. */
  private drawn(): Record<string, Place> {
    const steps = [this.first, ...this.steps];
    const isId = (end: End): end is string => typeof end === "string";
    const named = steps.flatMap(({ items, changes }) => [
      ...items.flatMap((item) =>
        item.kind === "line"
          ? [item.from, item.to].filter(isId)
          : item.kind === "cross"
            ? [item.on].flat().filter(isId)
            : [],
      ),
      ...changes.flatMap((change) => ("path" in change || "effect" in change ? change.ids : [])),
    ]);
    // Something may hold on to an edge that never moves.
    for (const id of named) if (this.things.get(id)?.way) this.keepEdge(id);
    for (const { ends = [] } of Object.values(this.edges)) named.push(...ends);
    const places: Record<string, Place> = {};
    for (const id of new Set(named)) {
      const thing = this.things.get(id);
      if (thing && !thing.item && !this.edges[id])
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

/** What a new thing is called: the name that a script uses, and an id that nothing else has. */
export interface Naming {
  name: string;
  own: string;
}

/** What each call that adds something takes. */
export interface AddOptions {
  place?: Placement | undefined;
  id?: string;
  tone?: Tone;
  start?: Start;
}

/** Text as a page shows it: without line breaks and repeated spaces. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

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

const vec = ([x, y]: Point): Vec => ({ x, y });
export const coordinates = ({ x, y }: Vec) => ({ x: coordinate(x), y: coordinate(y) });
export const rounded = (points: readonly Vec[]): Point[] =>
  straighten(points).map(({ x, y }) => [coordinate(x), coordinate(y)]);

/** Whether `way` is as good as the straight line between `a` and `b`. */
const isBetween = (way: readonly Point[], [a, b]: Vec[]): boolean =>
  way.length === 2 &&
  a !== undefined &&
  b !== undefined &&
  distance(vec(way[0] as Point), a) < SAME_WAY &&
  distance(vec(way[1] as Point), b) < SAME_WAY;
