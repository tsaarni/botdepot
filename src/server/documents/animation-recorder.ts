/**
 * Records one run of an animation's script: a model of the stage, which the calls of
 * `animation-verbs.ts` change, and the steps with their changes. Places are the centers of things.
 */
import { createHash } from "node:crypto";
import type { EdgeSpec } from "../../diagram-next/context.ts";
import { routeAgain } from "../../diagram-next/route.ts";
import { labelSpace } from "../../diagram-next/shapes.ts";
import { fonts } from "../../diagram-next/style.ts";
import type { Scene, Shape, TextLine, Wire } from "../../diagram-next/types.ts";
import { headCorners } from "../../figure/arrowhead.ts";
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
  type LastingMotion,
  type Place,
  type Point,
  type Properties,
  plain,
  type RecordedStep,
  type Route,
  recordingLimits,
  type Side,
  type Tone,
  type View,
} from "../../figure/recording.ts";
import { StageGeometry } from "../../figure/stage-geometry.ts";
import { type Placement, ScriptError } from "./animation-arguments.ts";
import {
  around,
  clearPlace,
  LEAST_SPAN,
  NOTE_WIDTH,
  pointerSize,
  type Surroundings,
  shared,
  union,
} from "./animation-callouts.ts";
import {
  ContainerLayout,
  type ContainerSize,
  type ContainerSpec,
  emptySize,
  grown,
} from "./animation-container.ts";
import { FRAME_PADDING, LINE_HEIGHT, looks } from "./animation-looks.ts";
import { coordinate, readPath, roundCorners, straighten } from "./animation-path.ts";
import { viewOf, WHOLE } from "./animation-view.ts";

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
  /** A message that stays after its step: the script keeps it, or gave it a place. */
  stays?: boolean;
  /** A message whose step is over, so that no call can name it any more. */
  isGone?: boolean;
  /** What shows and leaves with it: the cross of what is lost on the way, or the line of a note. */
  mark?: Thing;
  /** What a pointer, brace, or note is about. `move` takes it along with these. */
  about?: Thing[];
  /** Where a pointer points: what the script calls it. */
  aim?: string;
  /** Whether the recorder chose the place of this note. */
  isPlacedClear?: boolean;
  /** What `animate` changed. */
  properties?: Partial<Properties>;
  motion?: LastingMotion;
  /** It does not show, by the last call that changed that. */
  isHidden?: boolean;
  /** The tone a script gave it, and whether `spotlight` lights it up over that. */
  tone?: Tone | "plain";
  /** The line or edge that this cross lies on. */
  cuts?: string;
  /** Whether it has had a tone, and in which step it got the last. */
  colored?: OpenStep;
  /** The change of this step that took its tone away. */
  cleared?: { step: OpenStep; change: Change };
  /** Its last move in the step being recorded. */
  moved?: { step: OpenStep; change: Change; from: Vec; at: number };
}

/** Where a message goes. */
export interface Way {
  /** As the script names it. */
  route: string;
  points: Vec[];
  /** The thing at its end. */
  to?: string;
  /** What is around the arrowhead at its end. */
  head?: Bounds;
}

interface Holding {
  spec: ContainerSpec;
  things: Thing[];
  /** They are the lines of a block of code. */
  isCode?: boolean;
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
  /** The size that a thing needs for these texts, for one that grows with its label. */
  fit?: (texts: readonly string[]) => Fit;
  /** The width at which it starts a new line. */
  wrap?: number;
}

interface Fit {
  w: number;
  h: number;
  wrap?: number;
}

/** Between pointers at one thing. */
const POINTER_GAP = 8;
/** How a call that places something names the sides. */
const PLACES = { above: "above", below: "below", left: "leftOf", right: "rightOf" } as const;

interface OpenStep extends RecordedStep {
  /** The blocks that are open, the step itself first. */
  blocks: Block[];
  /** The last change to each property of each thing: when it starts and ends. */
  busy: Map<string, { at: number; end: number }>;
}

/** Calls that play in order or together. For the block around it, it is one call. */
interface Block {
  kind: "inOrder" | "together";
  start: number;
  /** When its last call so far ends. */
  end: number;
}
/** The most blocks in one another. */
const DEPTH = 50;
/** How long a message takes to leave as the next step starts. */
const LEAVE = 0.2;

/** The most calls that a run makes. */
const CALLS = 10_000;
/** Between a thing and what is placed beside it, and the same for a row, column, or grid. */
const GAP = { thing: 12, container: 40 };
/** How long an edge takes to fade between its way and the straight line of a move. */
const EDGE_FADE = 0.3;
/** A way this close to the straight line needs no fade. */
const SAME_WAY = 2;

/** What decides the sizes and places of things, by id, for a second run. */
export interface LearnedSizes {
  /** All that each label says. */
  texts: Map<string, Set<string>>;
  containers: Map<string, ContainerSize>;
  /** What covers its place around each note, while the note shows. */
  taken: Map<string, Map<string, Bounds>>;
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
  /** The way of every edge of the diagram, where it was drawn. */
  ways: ReadonlyMap<string, readonly Vec[]>;
  /** Every part of the diagram but its edges, where it was drawn. */
  parts: ReadonlyMap<string, Place>;
  meant: readonly Meant[];
  /** The tokens that `send` added, and their crosses. */
  messages: ReadonlySet<string>;
  /** Wrapped labels, and the text of each as the script wrote it. */
  written: ReadonlyMap<string, string>;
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
  /** The names of messages that left, and the step that they were in. */
  private readonly gone = new Map<string, number>();
  private readonly counts = new Map<string, number>();
  private readonly geometry = new StageGeometry((id) => {
    this.followEdges();
    return scaled(this.things.get(id) as Thing);
  });
  /** What the next run can start with. */
  readonly sizes: LearnedSizes;
  /** Things whose size grew after others may have been placed beside them. */
  readonly outgrown = new Set<string>();
  /** Notes that something covers later, which a second run can place elsewhere. */
  readonly crowded = new Set<string>();
  /** What the run before learned about the places of notes. */
  private readonly taken: ReadonlyMap<string, ReadonlyMap<string, Bounds>>;
  private view: View = WHOLE;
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
    sizes: LearnedSizes = { texts: new Map(), containers: new Map(), taken: new Map() },
  ) {
    this.taken = sizes.taken;
    this.sizes = { ...sizes, taken: new Map() };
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
      this.add({ id, center, home: center, ...size, depth: 0, ...more }, id);
    };
    const corners = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => ({
      x1: x,
      y1: y,
      x2: x + w,
      y2: y + h,
    });
    const labelOf = (lines: readonly TextLine[], shape?: Shape): Partial<Thing> => {
      const line = lines.find(({ muted }) => !muted);
      if (!line) return {};
      const { size, weight, mono } = line;
      const room = shape && labelSpace(shape, line).room;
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
    for (const shape of scene.shapes) {
      const { id, rect, lines, parent } = shape;
      const more = labelOf(lines, shape);
      add(id, corners(rect), { ...more, ...(parent && { parent }) });
    }
    const later = Object.keys(scene.hidden).flatMap((id) => this.things.get(id) ?? []);
    for (const thing of later) thing.isHidden = true;
    if (later.length) this.change({ ids: later.map(({ id }) => id), at: 0, for: 0, opacity: 0 });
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
    const found = this.named.get(target) ?? this.handle(target) ?? this.linesOf(target);
    if (found) return found;
    const step = this.gone.get(target);
    if (step !== undefined)
      throw new ScriptError(
        `The message "${target}" left when step ${step} was over. Send it with \`keep: true\` to use it later.`,
      );
    const ids = [...this.named.keys()];
    const shown = ids.slice(0, 40).join(", ") + (ids.length > 40 ? ", ..." : "");
    throw new ScriptError(`Nothing on the stage has the id "${target}". Ids: ${shown || "none"}.`);
  }
  /** A thing by the id of its own that a call returned. */
  private handle(id: string): Thing[] | undefined {
    const thing = this.things.get(id);
    return thing && !thing.isGone ? [thing] : undefined;
  }
  /** Whether `target`, which can have spaces, is an id or names a line of code by its text. */
  isOne = (target: string): boolean =>
    this.named.has(target) || this.codeText(target) !== undefined;
  /** The block of code and the piece of text of a target such as `walk:lo = mid`; none for numbers. */
  private codeText(target: string): { id: string; lines: Thing[]; text: string } | undefined {
    for (let at = target.indexOf(":"); at > 0; at = target.indexOf(":", at + 1)) {
      const id = target.slice(0, at);
      const { isCode, things } = this.named.get(id)?.[0]?.holds ?? {};
      if (!isCode || !things) continue;
      const text = oneLine(target.slice(at + 1));
      // Several targets in one text can start with a number of a line.
      return text && !/^\d+(-\d+)?( |$)/.test(text) ? { id, lines: things, text } : undefined;
    }
    return undefined;
  }
  /** The only line of code with the text that `target` names; fails for none and for several. */
  private lineWith(target: string): Thing[] | undefined {
    const { id, lines, text } = this.codeText(target) ?? {};
    if (!id || !lines || !text) return undefined;
    const textOf = ({ item }: Thing) => (item?.kind === "code" ? oneLine(item.label) : "");
    const found = lines.filter((line) => textOf(line).includes(text));
    if (found.length === 1) return found;
    const list = (found.length ? found : lines)
      .filter(textOf)
      .map((line) => `${lines.indexOf(line) + 1} "${textOf(line).slice(0, 60)}"`)
      .join(", ");
    throw new ScriptError(
      found.length
        ? `${found.length} lines of "${id}" have the text "${text}": ${list}. Write more of the line, or its number, such as "${id}:${lines.indexOf(found[0] as Thing) + 1}".`
        : `No line of "${id}" has the text "${text}". Its lines: ${list}. For several lines, pass an array.`,
    );
  }
  /**
   * The lines of code that `walk:3`, `walk:3-5`, or `walk:lo = mid` names; fails for lines that
   * `walk` does not have.
   */
  private linesOf(target: string): Thing[] | undefined {
    const named = this.lineWith(target);
    if (named) return named;
    const [, id = "", first, last = first] = /^(.+):(\d+)(?:-(\d+))?$/.exec(target) ?? [];
    const block = this.named.get(id)?.[0];
    if (!block?.holds?.isCode) return undefined;
    const { things } = block.holds;
    const [from, to] = [Number(first), Number(last)];
    if (from < 1 || to < from || to > things.length)
      throw new ScriptError(
        `"${id}" has the lines 1 to ${things.length}, so there is no "${target}".`,
      );
    return things.slice(from - 1, to);
  }
  /** All of `targets`, with what a row, column, or grid holds, and the cross of what is lost. */
  findAll = (targets: readonly string[]): Thing[] => [
    ...new Set(
      targets
        .flatMap((target) => this.find(target))
        .flatMap((thing) => [
          thing,
          ...(thing.holds?.things ?? []),
          ...(thing.mark && !thing.mark.isGone ? [thing.mark] : []),
        ]),
    ),
  ];
  /** Whether `target` is a message that left when its step was over. */
  isGone = (target: string): boolean =>
    // A new message may have the name of one that left.
    !this.named.has(target) && (this.gone.has(target) || this.things.get(target)?.isGone === true);
  one = (target: string) => this.find(target)[0] as Thing;

  bounds = (thing: Thing): Bounds => {
    this.followEdges();
    return this.geometry.bounds(scaled(thing));
  };
  center = (thing: Thing): Vec => {
    this.followEdges();
    return this.geometry.center(thing);
  };
  /** What is around `target`: one thing, or some lines of code. */
  area(target: string): Bounds {
    const found = this.find(target);
    return union((isCodeLine(found[0]) ? found : found.slice(0, 1)).map(this.bounds));
  }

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
   * without an edge. `on` is what a mark on it holds on to, and `head` is around the arrowhead
   * where the way ends.
   */
  way(route: string): Way & { on: string | [End, End]; isBack: boolean } {
    const [, from, to] = /^(.*\S)\s*->\s*(\S.*)$/s.exec(route) ?? [];
    const line = (id: string) => {
      const thing = this.named.get(id)?.[0] ?? this.things.get(id);
      return this.isLine(thing) ? thing : undefined;
    };
    const forward = line(from ? `${from}->${to}` : route);
    const thing = forward ?? (from ? line(`${to}->${from}`) : undefined);
    if (thing) {
      const isBack = !forward;
      const points = isBack ? this.wayOf(thing).reverse() : this.wayOf(thing);
      const head = this.headOf(thing, points, isBack);
      return {
        route,
        points,
        ...(to && { to }),
        ...(head && { head }),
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
      route,
      points: ends.map((end) => this.center(end)),
      to,
      on: [ends[0].id, ends[1].id],
      isBack: false,
    };
  }

  /** What is around the arrowhead at the end of `points`, the way along `thing`. */
  private headOf({ id, item }: Thing, points: readonly Vec[], isBack: boolean): Bounds | undefined {
    let corners: Vec[] = [];
    if (item?.kind === "line") corners = isBack ? [] : this.geometry.lineHead(item);
    else {
      const wire = this.stage.scene?.wires.find((one) => one.id === id);
      const [before, tip] = points.slice(-2);
      if (before && tip && (isBack ? wire?.tail : wire?.head)) corners = headCorners(tip, before);
    }
    return corners.length ? boundsOf(corners) : undefined;
  }

  /** The edges of `a->b` or `a->b->c`, and whether the route goes back along them. */
  hopsOf(route: string): { thing: Thing; isBack: boolean }[] {
    const stops = route.split("->").map((one) => one.trim());
    const isOne = stops.length < 3 || this.isKnown(route);
    const hops = isOne ? [route] : stops.slice(1).map((to, i) => `${stops[i]}->${to}`);
    return hops.map((hop) => {
      const { on, isBack } = this.way(hop);
      const thing = typeof on === "string" ? this.things.get(on) : undefined;
      if (!thing)
        throw new ScriptError(`There is no edge "${hop}". Add one, or draw one with connect().`);
      return { thing, isBack };
    });
  }

  /** The way along all edges of `a->b->c`, and how many those are. */
  waysOf(route: string): Way & { hops: number } {
    const stops = route.split("->").map((one) => one.trim());
    if (stops.length < 3 || this.isKnown(route)) return { ...this.way(route), hops: 1 };
    const ways = stops.slice(1).map((to, i) => this.way(`${stops[i]}->${to}`));
    const { head } = ways.at(-1) as Way;
    return {
      route,
      points: ways.flatMap(({ points }) => points),
      to: stops.at(-1) as string,
      ...(head && { head }),
      hops: ways.length,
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
    const spot = this.spot(target, place.along);
    const { y1, y2 } = spot;
    // Beside a line of code is beside its block.
    const [block] = "side" in place ? this.subject(target) : [];
    const { x1, x2 } =
      block && isCodeLine(block) && "side" in place && place.side.endsWith("Of")
        ? this.bounds(block.within as Thing)
        : spot;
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

  /** What is around `target`, which for an edge is the point at the share `along` of its way. */
  private spot(target: string, along = 0.5): Bounds {
    if (this.subject(target).length) return this.area(target);
    const point = sample(this.way(target).points, 24)[Math.round(24 * along)] as Vec;
    return around(point, 0, 0);
  }

  /** The thing or the lines of code that `target` names; none for an edge. */
  private subject(target: string): Thing[] {
    const thing = this.named.get(target)?.[0] ?? this.things.get(target);
    if (this.isLine(thing) || (!thing && !this.isOne(target) && target.includes("->"))) return [];
    const found = this.find(target);
    return isCodeLine(found[0]) ? found : found.slice(0, 1);
  }

  // ---- What a run records

  get step(): OpenStep | undefined {
    return this.open;
  }

  /** When a call that takes `length` starts: after the one before, or with its block. */
  schedule(length: number): number {
    const block = this.open?.blocks.at(-1);
    if (!block) return 0;
    const at = block.kind === "together" ? block.start : block.end;
    this.lastUntil(at + length);
    return at;
  }
  /** Makes the open block, and so the step, last until `end` at least. */
  private lastUntil(end: number) {
    const { open } = this;
    const block = open?.blocks.at(-1);
    if (!open || !block) return;
    block.end = Math.max(block.end, end);
    open.duration = Math.max(open.duration, end);
  }

  /** Opens a block that starts `delay` seconds later than a call would, and returns its depth. */
  beginBlock(kind: Block["kind"], delay = 0): number {
    const { open } = this;
    if (!open) return 0;
    if (open.blocks.length > DEPTH) throw new ScriptError("Too many blocks are in one another.");
    const start = this.schedule(0) + delay;
    return open.blocks.push({ kind, start, end: start }) - 1;
  }
  /** Ends the block at `depth`, with any in it that an error left open. */
  endBlock(depth: number) {
    const { blocks } = this.open ?? { blocks: [] };
    // The step itself ends with `endStep`.
    while (blocks.length > Math.max(1, depth)) {
      const { start, end } = blocks.pop() as Block;
      if (end > start) this.lastUntil(end);
    }
  }

  /**
   * Records a change, and returns it as recorded; outside a step it applies at once. A thing has
   * one change of a kind at a time, so the later call waits for the end of the one before.
   */
  change(change: Change): Change {
    const { open } = this;
    let [at, end] = open ? [change.at, change.at + change.for] : [0, 0];
    const kind = ORDERED.find((key) => key in change);
    if (open && kind) {
      // Each of the plain properties is a kind of its own.
      const kinds = "to" in change ? Object.keys(change.to) : [kind];
      const keys =
        kind === "dim" ? kinds : change.ids.flatMap((id) => kinds.map((one) => `${one} ${id}`));
      const before = keys.flatMap((key) => open.busy.get(key) ?? []);
      if (kind === "tone" || kind === "dim" || kind === "motion") {
        // These apply as they start, and what ends last stays.
        at = Math.max(at, ...before.map((one) => one.at));
        end = Math.max(at + change.for, ...before.map((one) => one.end));
      } else {
        at = Math.max(at, ...before.map((one) => one.end));
        end = at + change.for;
      }
      for (const key of keys) open.busy.set(key, { at, end });
      this.lastUntil(end);
    }
    const recorded = { ...change, at: coordinate(at), for: coordinate(end - at) };
    this.count(recorded);
    (open ?? this.first).changes.push(recorded);
    return recorded;
  }

  /** Fades `things` in or out, and remembers which of the two. */
  fade(things: Thing[], opacity: 0 | 1, at: number, duration: number) {
    this.change({ ids: things.map(({ id }) => id), at, for: duration, opacity });
    for (const thing of things) thing.isHidden = opacity === 0;
    // The others at the same thing close up, or make room.
    this.lineUpAll(things, () => ({ at, duration, bend: 0, ease: "power2.inOut" }));
  }
  /**
   * `things` with what shows and hides along with them: what is in a fragment of a sequence, and
   * the bars and fragments that a hidden message brings.
   */
  withParts(things: Thing[]): Thing[] {
    const { groups = {}, hidden = {} } = this.stage.scene ?? {};
    const all = things.flatMap((thing) => [
      thing,
      ...(Object.hasOwn(hidden, thing.id) && Object.hasOwn(groups, thing.id)
        ? (groups[thing.id] as string[]).flatMap((id) => this.things.get(id) ?? [])
        : []),
    ]);
    const ids = new Set(all.map(({ id }) => id));
    const along = Object.keys(hidden).filter((id) => ids.has(hidden[id] as string));
    return [...new Set([...all, ...along.flatMap((id) => this.things.get(id) ?? [])])];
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

  /** Adds an item that fades in within a step. */
  addItem(
    item: ItemWithoutId,
    thing: Pick<Thing, "center" | "w" | "h" | "label" | "cuts">,
    { name, own }: Naming,
    { tone }: { tone?: Tone },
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
      ...(open && !appear && { isHidden: true }),
      ...thing,
    };
    this.gone.delete(name);
    this.add(added, name);
    (open ?? this.first).items.push(full);
    if (open && appear) {
      const at = this.schedule(0.3);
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
    const text = labelText(kind, label);
    const naming = this.naming(kind, id);
    const fit = (texts: readonly string[]) => {
      const w = Math.min(this.widest(texts, font) + padding, this.stage.width);
      const wrap = kind === "box" ? w - padding : undefined;
      const count = Math.max(
        ...texts.map((one) => this.wrapped(one, { font, wrap }).split("\n").length),
      );
      return { w, h: height + (count - 1) * LINE_HEIGHT, ...(wrap !== undefined && { wrap }) };
    };
    const { w, h, wrap } = size
      ? { w: size[0], h: size[1], ...(kind === "box" && { wrap: size[0] - padding }) }
      : fit(this.textsOf(naming.own, text));
    return this.addPlaced(
      { w, h, label: { text, font, wrap, ...(!size && { fit }) } },
      place,
      (at) => ({ kind, label: this.wrapped(text, { font, wrap }), ...at, w: coordinate(w), h }),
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
    look: { tone?: Tone },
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
    return { at: shownAt, duration: 0.3, bend: 0, ease: "power2.inOut" };
  };
  /** The own id of what lies at `target`; an edge is no such thing. */
  private restingOn(target: string): string | undefined {
    const thing = this.named.get(target)?.[0] ?? this.things.get(target);
    // The checks see a block of code as one.
    const [line] = thing ? [] : (this.linesOf(target) ?? []);
    const found = thing ?? line;
    return this.isLine(found) ? undefined : isCodeLine(found) ? found?.within?.id : found?.id;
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
    if (thing.holds.isCode)
      throw new ScriptError(`"${target}" is code, which keeps its lines. \`hide\` hides one.`);
    return thing;
  }
  private checkLoose(thing: Thing) {
    if (thing.holds)
      throw new ScriptError(
        `"${thing.id}" cannot go into another container. Use one grid(), or place it with \`below\` or \`rightOf\`.`,
      );
    if (this.isLine(thing) || thing.item?.kind === "cross")
      throw new ScriptError(`"${thing.id}" is a line, which no container can hold.`);
    if (thing.about)
      throw new ScriptError(
        `"${thing.id}" stays with what it is about, so no container can hold it.`,
      );
    this.checkNoCode(thing);
  }
  private checkNoCode(thing: Thing) {
    if (isCodeLine(thing) && thing.within)
      throw new ScriptError(`"${thing.id}" is a line of code, which stays where it is.`);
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
    this.carrying(how, () => this.putAlone(things, container, index, how));
  }
  private putAlone(
    things: Thing[],
    container: Thing,
    index: number | undefined,
    how: () => Motion,
  ) {
    const holds = container.holds as Holding;
    for (const thing of things) this.checkLoose(thing);
    const fresh = things.filter(({ within }) => within !== container).length;
    this.checkRoom(container, fresh);
    for (const thing of things) {
      this.leave(thing, how, container);
      thing.stays = true;
      delete thing.on;
      thing.within = container;
    }
    const at = Math.min(index ?? holds.things.length, holds.things.length);
    holds.things.splice(at, 0, ...things);
    this.arrange(container, how);
  }

  /** Takes `thing` out of its container, where the others close up; not yet in `next`. */
  leave(thing: Thing, how: () => Motion, next?: Thing) {
    this.carrying(how, () => this.leaveAlone(thing, how, next));
  }
  private leaveAlone(thing: Thing, how: () => Motion, next?: Thing) {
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
      this.settle(thing, to, how);
    }
  }
  /** Puts `thing` at `to`: at once when nobody has seen it anywhere yet. */
  private settle(thing: Thing, to: Vec, how: () => Motion) {
    const { item, unplaced } = thing;
    if (unplaced && unplaced.step === this.open && item && "x" in item && item.kind !== "shape") {
      delete thing.unplaced;
      thing.center = to;
      thing.home = to;
      Object.assign(item, coordinates(to));
    } else this.travel(thing, to, how);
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

  // ---- Code, pointers, and notes

  /** Adds a block of code, whose lines have ids such as `walk:3`. */
  addCode(
    lines: readonly string[],
    { lang, title, id, ...rest }: AddOptions & { lang?: string; title?: string },
  ): Thing {
    const own = id ?? this.numbered("code");
    if (this.isKnown(own))
      throw new ScriptError(`There is already something with the id "${own}". Give this another.`);
    const { height: h, padding, ...font } = looks.code;
    const w = padding + Math.max(...lines.map((line) => this.stage.measure(line, font)));
    const added = lines.map((label, i) =>
      this.addPlaced(
        { w, h },
        undefined,
        (at) => ({ kind: "code", label, ...(lang && { lang }), ...at, w: coordinate(w), h }),
        this.naming("", `${own}:${i + 1}`),
        {},
      ),
    );
    const spec = {
      kind: "column",
      columns: 1,
      spacing: 0,
      hasTitle: Boolean(title),
      hasOutline: true,
    } as const;
    const block = this.addContainer(added, spec, title, { ...rest, id: own });
    (block.holds as Holding).isCode = true;
    Object.assign(block.item as Item, { code: true });
    return block;
  }

  /** The pointers, braces, and notes that are about nothing but `things`. */
  private calloutsOf(things: readonly Thing[]): Thing[] {
    const all = new Set(things);
    return [...this.things.values()].filter(
      ({ about }) => about?.length && about.every((one) => all.has(one)),
    );
  }

  /** Adds an arrow with a label at `target`. Those on one side of a thing stand side by side. */
  addPointer(label: string, target: string, side: Side, { id, tone }: AddOptions): Thing {
    const { height: _, padding: __, ...font } = looks.pointer;
    const text = oneLine(label);
    const naming = this.naming("pointer", id);
    const fit = (texts: readonly string[]) => pointerSize(side, this.widest(texts, font));
    const { w, h } = fit(this.textsOf(naming.own, text));
    const added = this.addPlaced(
      { w, h, label: { text, font, fit } },
      undefined,
      (at) => ({ kind: "pointer", label: text, side, ...at, w: coordinate(w), h }),
      naming,
      { ...(tone && { tone }) },
    );
    this.aim(added, target, () => this.showing(added));
    return added;
  }
  /** Points `pointer` at `target`, on the same side as before. */
  aim(pointer: Thing, target: string, how: () => Motion) {
    const { item, aim: before } = pointer;
    if (item?.kind !== "pointer" || item.span !== undefined) return;
    this.spot(target);
    const about = this.subject(target);
    const [only, second] = about;
    // One thing can have several names.
    const aim = only && !second ? only.id : target;
    if (aim === before) return;
    pointer.aim = aim;
    pointer.about = about;
    // The latest one goes last.
    this.pointers.delete(pointer);
    this.pointers.add(pointer);
    for (const at of [before, aim]) if (at !== undefined) this.lineUp(at, item.side, how);
  }
  private readonly pointers = new Set<Thing>();
  /** Puts what is left of the pointers beside each of `pointers` in order. */
  private lineUpAll(pointers: readonly Thing[], how: () => Motion) {
    const places = new Map(
      pointers.flatMap(({ aim, item }) =>
        aim !== undefined && item?.kind === "pointer"
          ? [[`${item.side} ${aim}`, [aim, item.side]] as const]
          : [],
      ),
    );
    for (const [aim, side] of places.values()) this.lineUp(aim, side, how);
  }
  /** Points what points at `from` at `to`, which is or will be in its place. */
  private exchange(pairs: readonly (readonly [from: Thing, to: Thing])[]) {
    const all = [...this.pointers].map((pointer) => {
      const [, to] = pairs.find(([{ id }]) => id === pointer.aim) ?? [];
      return [pointer, to] as const;
    });
    for (const [pointer, to] of all) if (to) Object.assign(pointer, { aim: to.id, about: [to] });
  }

  private isCarrying = false;
  /**
   * Does `act`, which moves things, and then moves their pointers, notes, and braces as far. What
   * is about several things goes along when all of them move by the same way.
   */
  private carrying(how: () => Motion, act: () => void) {
    if (this.isCarrying) return act();
    const callouts = [...this.things.values()].filter(({ about }) => about?.length);
    const before = new Map(
      callouts.flatMap((one) => [one, ...(one.about ?? [])]).map((one) => [one, this.center(one)]),
    );
    this.isCarrying = true;
    try {
      act();
    } finally {
      this.isCarrying = false;
    }
    const by = (thing: Thing): Vec => {
      const [now, was] = [this.center(thing), before.get(thing) as Vec];
      return { x: now.x - was.x, y: now.y - was.y };
    };
    const late: Thing[] = [];
    for (const callout of callouts) {
      const [first = { x: 0, y: 0 }, ...others] = (callout.about ?? []).map((one) =>
        before.has(one) ? by(one) : { x: 0, y: 0 },
      );
      if (callout.aim !== undefined) late.push(callout);
      else if (
        others.every((other) => distance(other, first) < 0.01) &&
        distance(by(callout), { x: 0, y: 0 }) < 0.01
      ) {
        const { x, y } = this.center(callout);
        this.travel(callout, { x: x + first.x, y: y + first.y }, how);
      }
    }
    this.lineUpAll(late, how);
  }
  /** Puts all pointers on `side` of `target` beside each other. */
  private lineUp(target: string, side: Side, how: () => Motion) {
    const all = [...this.pointers].filter(
      ({ item, aim, isHidden }) =>
        aim === target && item?.kind === "pointer" && item.side === side && !isHidden,
    );
    const isAcross = side === "above" || side === "below";
    const sizes = all.map(({ w, h }) => (isAcross ? w : h));
    const total = sizes.reduce((sum, size) => sum + size, 0) + POINTER_GAP * (all.length - 1);
    let passed = -total / 2;
    for (const [i, pointer] of all.entries()) {
      const { x, y } = this.placeAt(
        { side: PLACES[side], of: target, gap: 3 },
        pointer.w,
        pointer.h,
        undefined,
      );
      const shift = passed + (sizes[i] as number) / 2;
      passed += (sizes[i] as number) + POINTER_GAP;
      this.settle(pointer, isAcross ? { x: x + shift, y } : { x, y: y + shift }, how);
    }
  }

  /** Adds a brace along all of `targets`. Without `side`, it is above, or right of what is higher than wide. */
  addBrace(label: string, targets: readonly string[], given: Side | undefined, look: AddOptions) {
    const things = this.findAll(targets);
    const [first] = things;
    if (!first) throw new ScriptError("brace() needs what it goes along: ids.");
    const all = union(things.map(this.bounds));
    const side =
      given ?? (all.y2 - all.y1 > all.x2 - all.x1 || isCodeLine(first) ? "right" : "above");
    const isAcross = side === "above" || side === "below";
    const span = Math.max(LEAST_SPAN, isAcross ? all.x2 - all.x1 : all.y2 - all.y1);
    const box = isCodeLine(first) && !isAcross ? this.bounds(first.within as Thing) : all;
    const { height: _, padding: __, ...font } = looks.pointer;
    const text = oneLine(label);
    const { id, tone } = look;
    const naming = this.naming("brace", id);
    const fit = (texts: readonly string[]) => pointerSize(side, this.widest(texts, font), span);
    const { w, h } = fit(this.textsOf(naming.own, text));
    const center = {
      above: { x: (all.x1 + all.x2) / 2, y: all.y1 - 4 - h / 2 },
      below: { x: (all.x1 + all.x2) / 2, y: all.y2 + 4 + h / 2 },
      left: { x: box.x1 - 4 - w / 2, y: (all.y1 + all.y2) / 2 },
      right: { x: box.x2 + 4 + w / 2, y: (all.y1 + all.y2) / 2 },
    }[side];
    const added = this.addItem(
      {
        kind: "pointer",
        label: text,
        side,
        span: coordinate(span),
        ...coordinates(center),
        w: coordinate(w),
        h: coordinate(h),
      },
      { center, w, h, label: { text, font, fit } },
      naming,
      { ...(tone && { tone }) },
    );
    added.about = things;
    return added;
  }

  /** Adds a note about `target` where it covers nothing, with a line to it. */
  addNote(
    label: string,
    target: string,
    { side, size, id, tone }: AddOptions & { side?: Side; size?: [number, number] },
  ): Thing {
    const text = labelText("note", label);
    const { height, padding, ...font } = looks.note;
    const naming = this.naming("note", id);
    const fit = (texts: readonly string[]) => {
      const most = Math.min(NOTE_WIDTH, this.widest(texts, font));
      const lines = (wrap: number) =>
        texts.map((one) => this.wrapped(one, { font, wrap }).split("\n"));
      // A long word can need more, and then the others have that room as well.
      const wrap = this.widest(lines(most).flat(), font);
      const count = Math.max(...lines(wrap).map(({ length }) => length));
      return { w: wrap + padding, h: height + (count - 1) * LINE_HEIGHT, wrap };
    };
    const { wrap, ...box } = size
      ? { w: size[0], h: size[1], wrap: size[0] - padding }
      : fit(this.textsOf(naming.own, text));
    const about = this.subject(target);
    const spot = this.spot(target);
    const holder = this.holderOf(about);
    const surroundings = this.surroundings(about);
    surroundings.solid.push(...(this.taken.get(naming.own)?.values() ?? []));
    const center = clearPlace(spot, holder ? this.bounds(holder) : spot, box, surroundings, side);
    const block = this.beginBlock("together");
    const look = { ...(tone && { tone }) };
    const added = this.addItem(
      {
        kind: "note",
        label: this.wrapped(text, { font, wrap }),
        ...coordinates(center),
        w: coordinate(box.w),
        h: coordinate(box.h),
      },
      { center, ...box, label: { text, font, wrap, ...(!size && { fit }) } },
      naming,
      look,
    );
    const point = { x: (spot.x1 + spot.x2) / 2, y: (spot.y1 + spot.y2) / 2 };
    const [first, second] = about;
    // A line can follow one thing. An edge and several lines of code stay where they are.
    const to: End = first && !second ? first.id : [coordinate(point.x), coordinate(point.y)];
    added.mark = this.addItem(
      { kind: "line", from: naming.own, to, head: false, bend: 0 },
      { center: point, w: 0, h: 0, cuts: naming.own },
      this.naming("note-line", undefined),
      look,
    );
    this.endBlock(block);
    added.about = about;
    added.isPlacedClear = true;
    return added;
  }
  /** The container, block of code, or record that `about` is in. */
  private holderOf = ([first]: readonly Thing[]): Thing | undefined =>
    first?.within ?? this.things.get(first?.parent ?? "");

  /** What shows now and a note about `about` must keep clear of; without `note`. */
  private surroundings(about: readonly Thing[], note?: Thing): Surroundings {
    this.followEdges();
    const holder = this.holderOf(about);
    const { scene, offset, measure } = this.stage;
    const found: Surroundings = { solid: [], areas: [], ways: [] };
    const textAt = (label: Label, at: Vec) =>
      found.solid.push(around(at, measure(label.text, label.font), label.font.size));
    const [frames, decos] = [scene?.frames, scene?.decos].map(
      (all) => new Set(all?.map(({ id }) => id)),
    ) as [Set<string | undefined>, Set<string | undefined>];
    for (const thing of this.things.values()) {
      const { id, item, label, holds } = thing;
      if (!isShown(thing) || about.includes(thing) || thing === note) continue;
      if (this.isLine(thing)) {
        found.ways.push(this.wayOf(thing));
        const { labelAt } = this.routes.get(id) ?? {};
        if (label && labelAt) textAt(label, vec(labelAt));
        else if (label && item?.kind === "line")
          textAt(label, this.geometry.lineDrawing(item, 1).label);
        continue;
      }
      const bounds = this.bounds(thing);
      // The shape of a script can be a curve around anything.
      if (frames.has(id) || decos.has(id) || item?.kind === "shape") found.areas.push(bounds);
      else if (holds && thing === holder && !holds.spec.hasOutline) {
        const middle = { x: thing.center.x, y: bounds.y1 + looks.title.height / 2 };
        if (label?.text) textAt(label, middle);
      } else if (thing.parent === undefined) found.solid.push(bounds);
      if (frames.has(id) && label)
        found.solid.push({
          x1: bounds.x1,
          y1: bounds.y1 - 10,
          x2: bounds.x1 + measure(label.text, label.font) + 40,
          y2: bounds.y1 + 20,
        });
    }
    for (const { text, x, y, size, weight, mono, start } of scene?.texts ?? []) {
      const font = { family: mono ? fonts.mono : fonts.sans, size, weight };
      const w = measure(text, font);
      found.solid.push(around({ x: x + offset.x + (start ? w / 2 : 0), y: y + offset.y }, w, size));
    }
    return found;
  }
  /** Notes what is around `note` in the picture that ends now, for a second run. */
  private learnPlaces(note: Thing) {
    const known = this.sizes.taken.get(note.id) ?? new Map<string, Bounds>();
    this.sizes.taken.set(note.id, known);
    const own = this.bounds(note);
    const { solid } = this.surroundings(note.about ?? [], note);
    for (const one of solid) {
      known.set(Object.values(one).map(Math.round).join(), one);
      if (shared(one, own) > 0) this.crowded.add(note.id);
    }
  }

  /** Sets plain properties of `things`, `repeat` times from what they are now. */
  animate(things: Thing[], to: Partial<Properties>, repeat: number, how: Omit<Motion, "bend">) {
    const { at, duration, ease } = how;
    for (const thing of things) {
      const { scale, rotate, alpha } = { ...plain, ...thing.properties };
      const from = Object.fromEntries(
        Object.entries({ scale, rotate, alpha }).filter(([key]) => key in to),
      );
      const ids = [thing.id];
      for (let i = 0; i < (this.open ? repeat : 1); i += 1) {
        const start = at + i * duration;
        if (i) this.change({ ids, at: start, for: 0, to: from });
        this.change({ ids, at: start, for: duration, ease, to });
      }
      thing.properties = { ...thing.properties, ...to };
    }
  }

  /** Starts a motion that goes on, or with `rest` ends it. `dots` is that of the change. */
  keepMoving(things: Thing[], motion: LastingMotion | "rest", at: number, dots?: [number, number]) {
    const changing = things.filter((thing) => (thing.motion ?? "rest") !== motion);
    if (!changing.length) return;
    const ids = changing.map(({ id }) => id);
    this.change({ ids, at, for: 0, motion, ...(dots && { dots }) });
    for (const thing of changing) {
      if (thing.way) this.keepEdge(thing.id);
      if (motion === "rest") delete thing.motion;
      else thing.motion = motion;
    }
  }
  /** All that `flow`, `spin`, or `blink` keep moving. */
  inMotion = (): Thing[] => [...this.things.values()].filter(({ motion }) => motion);
  /** Whether `thing` has an outline or is an icon, which `spin` can turn. */
  canSpin({ id, item, way }: Thing): boolean {
    if (item) return ["box", "token", "dot", "icon", "note"].includes(item.kind);
    const shape = this.stage.scene?.shapes.find((one) => one.id === id);
    return !way && shape !== undefined && shape.kind !== "text" && shape.kind !== "actor";
  }

  /** What `zoom` shows from now on: what is around `targets` with their notes, or everything without them. */
  zoom(targets: readonly string[] | undefined, how: () => Motion) {
    const things = targets ? this.findAll(targets) : [];
    const shown = [...things, ...this.calloutsOf(things).filter(isShown)];
    const view = targets ? viewOf(union(shown.map(this.bounds))) : WHOLE;
    if (view.join() === this.view.join()) return;
    const { at, duration, ease } = how();
    this.change({ ids: [""], at, for: duration, ease, view, from: this.view });
    this.view = view;
    this.hasView = true;
  }
  private hasView = false;

  // ---- Moves

  /**
   * Moves `things` by the same way, so that the first gets to `to`, or all by `nudge`. What they
   * hold goes along, and what was in a container leaves it, unless it is only nudged.
   */
  move(things: Thing[], to: Placement | { nudge: Vec }, how: () => Motion) {
    this.carrying(how, () => this.moveAlone(things, to, how));
  }
  private moveAlone(things: Thing[], to: Placement | { nudge: Vec }, how: () => Motion) {
    const [first] = things;
    if (!first || "in" in to) return;
    for (const thing of things) {
      this.checkMovable(thing);
      thing.stays = true;
    }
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
  private checkMovable(thing: Thing) {
    const { id, item, way } = thing;
    this.checkNoCode(thing);
    if (item?.kind === "pointer")
      throw new ScriptError(
        `"${id}" stays at its thing. ${item.span ? "Hide it, and add another." : `Write \`move("${id}", target)\`.`}`,
      );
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
    const pathFrom = (start: Vec) => rounded(curve(start, control(start, to, bend), to));
    thing.center = to;
    const { open } = this;
    const { moved } = thing;
    let change = moved?.step === open && moved?.at === at ? moved.change : undefined;
    if (change && moved && "path" in change)
      // Two calls that start together, such as two that put something into one row: it goes
      // straight to its last place.
      change.path = pathFrom(moved.from);
    else {
      change = this.change({ ids: [thing.id], at, for: duration, ease, path: pathFrom(from) });
      if (open) thing.moved = { step: open, change, from, at };
    }
    if (item) return;
    this.moves.push({ id: thing.id, at: change.at, end: change.at + change.for, from });
    this.shifted.set(thing.id, { x: to.x - thing.home.x, y: to.y - thing.home.y });
    this.isEdgeLate = true;
  }

  /** `a` and `b` get each other's place, in a container as well. */
  swap(a: Thing, b: Thing, how: () => Motion) {
    this.carrying(how, () => this.swapAlone(a, b, how));
  }
  private swapAlone(a: Thing, b: Thing, how: () => Motion) {
    a.stays = true;
    b.stays = true;
    for (const [thing, other] of [
      [a, b],
      [b, a],
    ] as const) {
      this.checkMovable(thing);
      if (other.within) this.checkLoose(thing);
    }
    // A pointer such as an index stays where it points.
    this.exchange([
      [a, b],
      [b, a],
    ]);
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
    this.carrying(how, () => this.replaceAlone(old, fresh, how));
  }
  private replaceAlone(old: Thing, fresh: Thing, how: () => Motion) {
    const center = this.center(old);
    const { within, on } = old;
    this.checkLoose(fresh);
    this.checkNoCode(old);
    this.exchange([[old, fresh]]);
    fresh.stays = true;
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
    const counts = this.countsTo(thing, written);
    const { label, item } = thing;
    if (isCodeLine(thing))
      throw new ScriptError(`"${thing.id}" is a line of code, which keeps its text.`);
    if (!label || (item?.kind === "frame" && !label.text))
      throw new ScriptError(`"${thing.id}" has no label to change.`);
    const text = labelText(item?.kind, written);
    if (label.text === text) return;
    label.text = text;
    const { font, room, fit } = label;
    const width = this.widest([text, ...counts], font);
    if (fit && item && "w" in item)
      this.grow(thing, item, fit(this.textsOf(thing.id, text, ...counts)));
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
    // An outline can leave no room at all, and a size of 0 would mean the usual one.
    const size =
      room !== undefined && width > room ? Math.max(1, coordinate((font.size * room) / width)) : 0;
    const { at, duration } = how();
    this.change({
      ids: [thing.id],
      at,
      for: duration,
      label: this.wrapped(text, label),
      ...(size && { size }),
      ...(counts.length && this.open && { counts }),
    });
  }
  labelOf({ id, label }: Thing): string {
    if (label) return label.text;
    throw new ScriptError(`"${id}" has no label to change.`);
  }
  /** What the label of `thing` shows on the way to `written`; nothing when it does not count. */
  countsTo = ({ label, item }: Thing, written: string): string[] =>
    label ? countingTexts(label.text, labelText(item?.kind, written)) : [];
  private widest = (texts: readonly string[], font: FontSpec): number =>
    Math.max(
      ...texts.flatMap((text) => text.split("\n")).map((line) => this.stage.measure(line, font)),
    );
  /** All that the label of `id` says, as far as known, with `texts`. */
  private textsOf(id: string, ...texts: string[]): string[] {
    const known = this.sizes.texts.get(id) ?? new Set();
    this.sizes.texts.set(id, known);
    for (const text of texts) known.add(text);
    return [...known];
  }
  /** Makes an item as large as its label needs, from when it was added. */
  private grow(thing: Thing, item: Item & Place, { w, h, wrap }: Fit) {
    if (w <= thing.w + 0.01 && h <= thing.h + 0.01) return;
    Object.assign(thing, { w, h });
    Object.assign(item, { w: coordinate(w), h: coordinate(h) });
    if (thing.label && wrap !== undefined) thing.label.wrap = wrap;
    this.outgrown.add(thing.id);
    if (thing.within) this.resize(thing.within);
  }

  private readonly written = new Map<string, string>();
  /** `text` with a line break wherever the next word would go past the width of its label. */
  private wrapped(text: string, { font, wrap }: Pick<Label, "font" | "wrap">): string {
    if (wrap === undefined) return text;
    // Its own width must fit in spite of rounding.
    const fits = (line: string) => this.stage.measure(line, font) <= wrap + 0.5;
    const wrapLine = (whole: string) => {
      const lines: string[] = [];
      for (const word of whole.split(" ")) {
        const longer = `${lines.at(-1)} ${word}`;
        if (lines.length && fits(longer)) lines[lines.length - 1] = longer;
        else lines.push(word);
      }
      return lines;
    };
    const wrapped = text.split("\n").flatMap(wrapLine).join("\n");
    this.written.set(wrapped, text);
    return wrapped;
  }
  /**
   * What `focus` on `lit` outlines and what it dims: everything else on the stage, or for lines of
   * code the others of their block. An edge stays with its two ends, a cross with the line it cuts,
   * and a pointer or note with what it is about. Nothing of either without `lit`.
   */
  focused(lit: readonly Thing[] | undefined): { ids: string[]; dim: string[] } {
    if (!lit) return { ids: [], dim: [] };
    if (lit.length && lit.every(isCodeLine)) {
      const lines = new Set(lit.flatMap(({ within }) => within?.holds?.things ?? []));
      return {
        ids: lit.map(({ id }) => id),
        dim: [...lines].flatMap((line) => (lit.includes(line) ? [] : [line.id])),
      };
    }
    const all = [...this.things.values()].filter(({ isGone }) => !isGone);
    const kept = new Set(lit.map(({ id }) => id));
    for (const { id, way, item } of all) {
      const [, from, to] = /^(.+?)->(.+?)(-\d+)?$/.exec(id) ?? [];
      if ((way || item?.kind === "line") && from && to && kept.has(from) && kept.has(to))
        kept.add(id);
    }
    for (const { id } of this.calloutsOf(all.filter((one) => kept.has(one.id)))) kept.add(id);
    for (const { id, cuts } of all) if (cuts !== undefined && kept.has(cuts)) kept.add(id);
    // The block of a lit line stays as it is, around its other lines that dim.
    const blocks = new Set(lit.flatMap((one) => (isCodeLine(one) ? [one.within?.id] : [])));
    const isLeft = (id: string) => !kept.has(id) && !blocks.has(id);
    return { ids: [...kept], dim: all.flatMap(({ id }) => (isLeft(id) ? [id] : [])) };
  }

  beginStep(text: string) {
    if (this.open) throw new ScriptError("A step cannot hold another step.");
    if (!this.steps.length) this.finish(this.first);
    if (this.steps.length >= recordingLimits.steps)
      throw new ScriptError(`An animation has at most ${recordingLimits.steps} steps.`);
    this.open = newStep(text);
    this.dropMessages();
  }
  /** The messages of the step before leave as this one starts. */
  private dropMessages() {
    const old = [...this.things.values()].filter(
      ({ isMessage, stays, isGone }) => isMessage && !stays && !isGone,
    );
    const shown = old.filter(({ isHidden }) => !isHidden).map(({ id }) => id);
    // The first call of the step plays at the same time.
    const { open } = this;
    if (shown.length && open) {
      this.change({ ids: shown, at: 0, for: LEAVE, opacity: 0 });
      for (const block of open.blocks) block.end = block.start;
    }
    for (const thing of old) thing.isGone = true;
    if (!old.length) return;
    for (const [name, things] of this.named) {
      const left = things.filter(({ isGone }) => !isGone);
      if (left.length === things.length) continue;
      if (left.length) this.named.set(name, left);
      else {
        this.named.delete(name);
        this.gone.set(name, this.steps.length);
      }
    }
  }
  endStep() {
    const { open } = this;
    if (!open) throw new ScriptError("There is no step to end.");
    this.finish(open);
    this.open = undefined;
    if (open.duration > 600) throw new ScriptError("A step takes at most 10 minutes.");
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
    for (const thing of all) if (thing.isPlacedClear && isShown(thing)) this.learnPlaces(thing);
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
  /** Records where an edge of the diagram was drawn, for what follows it or draws it. */
  keepEdge(id: string) {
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
      ways: new Map(scene?.wires.map((wire) => [wire.id, this.routeOf(wire).route.map(vec)])),
      parts: new Map(
        all.flatMap(({ id, item, way, home, w, h }) =>
          item || way ? [] : [[id, { ...home, w, h }]],
        ),
      ),
      meant: this.meant,
      messages: of(all.filter(({ isMessage }) => isMessage)),
      written: this.written,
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
      ...changes.flatMap((change) =>
        "path" in change || "effect" in change || "to" in change || this.hasView ? change.ids : [],
      ),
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

/** The changes that wait for each other on one thing. */
const ORDERED = [
  "tone",
  "dim",
  "motion",
  "opacity",
  "path",
  "label",
  "draw",
  "to",
  "view",
] as const;

const isCodeLine = (thing: Thing | undefined): boolean => thing?.item?.kind === "code";
const isShown = ({ isHidden, isGone }: Thing) => !isHidden && !isGone;
/** `thing` with the size that `animate` gave it. */
const scaled = (thing: Thing): Thing => {
  const { scale = 1 } = thing.properties ?? {};
  return scale === 1 ? thing : { ...thing, w: thing.w * scale, h: thing.h * scale };
};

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
}

/** Text as a page shows it: without line breaks and repeated spaces. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** The label of an item of `kind`: boxes, texts, and notes keep line breaks, the others have one line. */
const labelText = (kind: Item["kind"] | undefined, text: string) =>
  kind === "box" || kind === "text" || kind === "note"
    ? text.split("\n").map(oneLine).filter(Boolean).join("\n")
    : oneLine(text);

/** A label that starts with a number, such as "1,200", "0.5 s", or "40%". */
const NUMBER = /^(-?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?=$|\s|%)(.*)$/s;

/** The texts between `from` and `to` when they differ only in the number that they start with. */
function countingTexts(from: string, to: string): string[] {
  const [a, b] = [NUMBER.exec(from), NUMBER.exec(to)];
  if (!a || !b || a[4] !== b[4]) return [];
  const [start, end] = [a, b].map(([, sign, whole = "", part = ""]) =>
    Number(`${sign}${whole.replaceAll(",", "")}${part}`),
  ) as [number, number];
  const digits = Math.max(...[a, b].map(([, , , part]) => Math.max(0, (part?.length ?? 0) - 1)));
  const units = Math.round(Math.abs(end - start) * 10 ** digits);
  const count = Math.min(recordingLimits.counts, units);
  if (count < 2 || digits > 10 || !Number.isSafeInteger(units)) return [];
  const hasCommas = [from, to].some((text) => text.includes(","));
  return Array.from({ length: count }, (_, i) => {
    const [whole = "", part] = (start + ((end - start) * i) / count).toFixed(digits).split(".");
    const written = hasCommas ? whole.replace(/\B(?=(\d{3})+$)/g, ",") : whole;
    return written + (part ? `.${part}` : "") + b[4];
  });
}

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
  blocks: [{ kind: "inOrder", start: 0, end: 0 }],
  busy: new Map(),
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
