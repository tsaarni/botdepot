/**
 * Checks the still pictures of one run of an animation: what covers what, which lines run through a
 * text, which text does not fit, which names are gone, and how much of the stage they need. Each
 * finding says what to do about it.
 */
import { labelSpace } from "../../diagram-next/shapes.ts";
import { fonts, readingWidth } from "../../diagram-next/style.ts";
import type { Scene, Shape, TextLine } from "../../diagram-next/types.ts";
import type { Bounds, Vec } from "../../figure/curve.ts";
import type { FontSpec } from "../../figure/font.ts";
import {
  type Item,
  type Look,
  type RecordedStep,
  type Recording,
  stateAfter,
} from "../../figure/recording.ts";
import { StagePicture } from "../../figure/stage-picture.ts";
import { around, NOTE_WIDTH, pointerDrawing, union } from "./animation-callouts.ts";
import { type CheckedLine, crossings } from "./animation-crossings.ts";
import { LINE_HEIGHT, looks } from "./animation-looks.ts";
import { lostNames } from "./animation-names.ts";
import { type CheckedRun, pairOf } from "./animation-recorder.ts";

/** Something wrong with the pictures of a run. */
export interface Finding {
  /** Equal for the same problem in another run. */
  key: string;
  /** The problem, up to where it says after which steps. */
  problem: string;
  /** What to do about it. */
  advice: string;
  /** The pictures that have it: 0 for the first, and then those after each step. */
  stills: number[];
}

/** Things may share this much in both directions. */
const TOUCH = 4;
/** A label of a diagram that shrinks below this is hard to read. */
const SMALLEST_TEXT = 9;
/** What the corners of a round thing leave free on each side, as a share of its size. */
const ROUND = 0.12;

/** What a picture shows at a place. */
interface Seen {
  id: string;
  /** How messages call it. */
  name: string;
  bounds: Bounds;
  /** Where its text is; the only part that counts when something lies wholly in it. */
  text?: Bounds;
  /** A text of the diagram without an id, which no call can name. */
  isNameless?: boolean;
  /** Which of the texts of its thing it is. */
  line?: number;
  /** It stands at another thing, on a side that its call can choose. */
  hasSide?: boolean;
  /** Whether it is only a text, such as the label of an edge. */
  isLabel?: boolean;
  /** Whether it is a part of the diagram, and whether that is where the diagram put it. */
  isPart?: boolean;
  isDrawn?: boolean;
  /** Whether its fill hides the lines behind it. */
  isOpaque?: boolean;
}

const shares = (a: Bounds, b: Bounds) =>
  Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > TOUCH &&
  Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > TOUCH;
const isWithin = (a: Bounds, b: Bounds) =>
  a.x1 >= b.x1 - 1 && a.y1 >= b.y1 - 1 && a.x2 <= b.x2 + 1 && a.y2 <= b.y2 + 1;
const middle = ({ x1, y1, x2, y2 }: Bounds): Vec => ({ x: (x1 + x2) / 2, y: (y1 + y2) / 2 });

/** Whether one of two things hides something of the other. */
function covers(a: Seen, b: Seen): boolean {
  if (!shares(a.bounds, b.bounds)) return false;
  for (const [inner, outer] of [
    [a, b],
    [b, a],
  ] as const)
    if (!outer.isLabel && isWithin(inner.bounds, outer.bounds))
      return outer.text !== undefined && shares(inner.bounds, outer.text);
  return true;
}

/** What the labels of the diagram say and where, by the id of what they belong to. */
interface DrawnLabel {
  id: string;
  text: string;
  bounds: Bounds;
  font: FontSpec;
  /** Where another label starts; without it, it has the same middle. */
  start?: number;
}

/** Checks all pictures of `run`, and finds what they and their motions cover of the stage. */
export function checkRun(run: CheckedRun): { findings: Finding[]; content: Bounds } {
  return new RunCheck(run).check();
}

class RunCheck {
  private readonly run: CheckedRun;
  private readonly recording: Recording;
  private readonly findings = new Map<string, Finding>();
  private readonly content: Bounds = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  /** What reaches furthest left and right. */
  private readonly outmost = { left: "", right: "" };
  /** The names of things that nobody gave a place and that cover each other, by id, and where. */
  private readonly inMiddle = { names: new Map<string, string>(), stills: new Set<number>() };
  private readonly labels: DrawnLabel[] = [];
  private readonly solids: { id: string; bounds: Bounds }[] = [];
  /** What the nodes of the diagram say in it, without the fields of records, which hold values. */
  private readonly names = new Map<string, string>();

  constructor(run: CheckedRun) {
    this.run = run;
    const steps = Object.fromEntries([run.start, ...run.steps].map((step, i) => [String(i), step]));
    this.recording = {
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      offset: [run.offset.x, run.offset.y],
      drawn: Object.fromEntries(run.parts),
      edges: run.edges,
      options: [],
      runs: [{ choices: [], start: "0", steps: run.steps.map((_, i) => String(i + 1)) }],
      steps,
    };
    if (run.scene) this.readScene(run.scene);
  }

  private readScene(scene: Scene) {
    const { x: dx, y: dy } = this.run.offset;
    const add = (id: string | undefined, lines: readonly TextLine[], shape?: Shape) => {
      const main = lines.find(({ muted }) => !muted);
      const space = shape && main ? labelSpace(shape, main) : main;
      const from = space?.start && { start: space.x + dx };
      for (const { text, x, y, size, weight, mono, start } of lines) {
        const font = { family: mono ? fonts.mono : fonts.sans, size, weight };
        const w = this.run.measure(text, font);
        const center = { x: x + dx + (start ? w / 2 : 0), y: y + dy };
        this.labels.push({ id: id ?? "", text, font, bounds: around(center, w, size), ...from });
      }
    };
    for (const shape of scene.shapes) {
      const { id, rect, lines, kind, passive, parent } = shape;
      add(id, lines, shape);
      const name = lines.flatMap(({ text, muted }) => (muted ? [] : [text])).join(" ");
      if (name && !parent) this.names.set(id, name);
      if (passive || parent || kind === "text" || kind === "actor") continue;
      const center = { x: rect.x + rect.w / 2 + dx, y: rect.y + rect.h / 2 + dy };
      this.solids.push({ id, bounds: around(center, rect.w, rect.h) });
    }
    for (const { id, label } of scene.wires)
      if (label) {
        const { x, y, w, h } = label.rect;
        add(id, [{ text: label.text, x: x + w / 2, y: y + h / 2, ...fonts.edge }]);
      }
    for (const { id, lines } of scene.decos) add(id, lines ?? []);
    for (const { id, rect, title } of scene.frames)
      if (title)
        add(id, [{ text: title, x: rect.x + rect.w / 2, y: rect.y, ...fonts.tab }].slice(0, 1));
    add(undefined, scene.texts);
  }

  check(): { findings: Finding[]; content: Bounds } {
    const [run] = this.recording.runs;
    if (!run) return { findings: [], content: this.content };
    let before = new Map<string, string>();
    let covering: [Seen, Seen][] = [];
    for (let still = 0; still <= run.steps.length; still += 1) {
      const { items, looks: all } = stateAfter(this.recording, run, still);
      const picture = new StagePicture(this.recording, { items, looks: all });
      this.reachMotion(still, picture);
      for (const [id, { rotate, hidden }] of all) {
        if (!rotate || hidden) continue;
        // What turns can reach as far as its corners on every side.
        const { center, w, h } = picture.placed(id);
        this.reach(id, around(center, Math.hypot(w, h), Math.hypot(w, h)));
      }
      const seen = [...this.drawnThings(all, picture), ...this.added(items, all, picture, still)];
      // Only what is new or somewhere else can cover other things than before.
      const now = new Map(seen.map((one) => [keyOf(one), JSON.stringify([one.bounds, one.text])]));
      const isOld = (one: Seen) => now.get(keyOf(one)) === before.get(keyOf(one));
      const [old, fresh] = [seen.filter(isOld), seen.filter((one) => !isOld(one))];
      const order = new Map(seen.map((one, i) => [keyOf(one), i]));
      const place = (one: Seen) => order.get(keyOf(one)) ?? -1;
      covering = covering.filter((pair) =>
        pair.every((one) => order.has(keyOf(one)) && isOld(one)),
      );
      for (const [i, a] of fresh.entries())
        for (const b of [...old, ...fresh.slice(i + 1)])
          if (a.id !== b.id && !(a.isDrawn && b.isDrawn) && covers(a, b))
            covering.push(place(a) < place(b) ? [a, b] : [b, a]);
      const pairs = this.run.meant[still]?.pairs;
      const wrong = covering.filter(([a, b]) => !pairs?.has(pairOf(a.id, b.id)));
      for (const [a, b] of wrong) this.reportOverlap(a, b, still);
      // What overlaps something has to move anyway.
      const moving = new Set(wrong.flat().map(({ id }) => id));
      const staying = seen.filter(({ id }) => !moving.has(id));
      this.checkLines(items, all, picture, staying, still);
      this.checkNames(items, all, still);
      before = now;
    }
    this.reportMiddle();
    this.checkWidth(run.steps.length);
    return { findings: [...this.findings.values()], content: this.content };
  }

  /** The parts of the diagram, and its labels apart from the shapes that have them. */
  private drawnThings(all: ReadonlyMap<string, Look>, picture: StagePicture): Seen[] {
    const shift = (id: string): Vec => {
      const home = this.run.parts.get(id);
      const [x, y] = all.get(id)?.center ?? [home?.x ?? 0, home?.y ?? 0];
      const { labelAt } = this.run.edges[id] ?? {};
      const at = all.get(id)?.way?.labelAt ?? labelAt;
      if (labelAt && at) return { x: at[0] - labelAt[0], y: at[1] - labelAt[1] };
      return { x: x - (home?.x ?? 0), y: y - (home?.y ?? 0) };
    };
    const moved = ({ x1, y1, x2, y2 }: Bounds, { x, y }: Vec) => ({
      x1: x1 + x,
      y1: y1 + y,
      x2: x2 + x,
      y2: y2 + y,
    });
    for (const id of Object.keys(this.run.edges))
      this.reach(id, picture.geometry.bounds(picture.placed(id)));
    const isShown = ({ id }: { id: string }) => !all.get(id)?.hidden;
    const labels = this.labels
      .filter(isShown)
      .map(({ id, text, bounds, font, start }, line): Seen => {
        const by = shift(id);
        const { text: now = text, size = font.size } = all.get(id)?.label ?? {};
        const { x: home, y } = middle(bounds);
        const w = this.run.measure(now, { ...font, size });
        const x = start === undefined || now === text ? home : start + w / 2;
        return {
          id: id || text,
          name: id ? `the label of "${id}"` : `the text "${text}"`,
          bounds: moved(around({ x, y }, Math.max(w, 1), size), by),
          isLabel: true,
          isPart: true,
          ...(!id && { isNameless: true }),
          line,
          ...(!by.x && !by.y && { isDrawn: true }),
        };
      });
    const solids = this.solids.filter(isShown).map(({ id, bounds }): Seen => {
      const by = shift(id);
      const own = moved(bounds, by);
      if (by.x || by.y) this.reach(id, own);
      return { id, name: `"${id}"`, bounds: own, ...(!by.x && !by.y && { isDrawn: true }) };
    });
    // A field of a record that moves has its own look, but its record is the solid.
    return [...solids, ...labels];
  }

  /** What the script added and the picture shows. */
  private added(
    items: readonly Item[],
    all: ReadonlyMap<string, Look>,
    picture: StagePicture,
    still: number,
  ): Seen[] {
    const code = new Map<string, Seen>();
    const seen = items.flatMap((item): Seen[] => {
      const look = all.get(item.id);
      if (look?.hidden) return [];
      const placed = picture.placed(item.id);
      const bounds = picture.geometry.bounds(placed);
      this.reach(item.id, bounds);
      const { id, kind } = item;
      if (kind === "cross" || kind === "shape") return [];
      if (kind === "code") {
        // The lines of a block count as one.
        const block = this.run.containers.get(id) ?? id;
        const all = union([bounds, code.get(block)?.bounds ?? bounds]);
        code.set(block, { id: block, name: `the code "${block}"`, bounds: all, text: all });
        return [];
      }
      const text = look?.label?.text ?? ("label" in item ? item.label : undefined);
      const short = text?.replaceAll("\n", " ").slice(0, 40);
      const name = short && short !== id ? `"${id}" ("${short}")` : `"${id}"`;
      if (kind === "pointer") {
        const { label } = pointerDrawing(item);
        const { height, padding: _, ...font } = looks.pointer;
        const { x, y } = placed.center;
        const w = this.run.measure(text ?? "", font);
        const words = around({ x: x + label.x, y: y + label.y }, w, height);
        return [{ id, name, bounds, text: words, hasSide: true }];
      }
      if (kind === "line") {
        if (!text) return [];
        const font = { family: fonts.sans, ...fonts.edge };
        const at = around(picture.line(item).label, this.run.measure(text, font), font.size);
        this.reach(id, at);
        return [{ id, name: `the label of "${id}"`, bounds: at, isLabel: true }];
      }
      if (kind === "frame") {
        if (!text) return [];
        const { height, padding: _, ...font } = looks.title;
        const { x, y } = placed.center;
        const top = y - placed.h / 2 + (item.outline ? height + 3 : height / 2);
        const own = around({ x, y: top }, this.run.measure(text, font), font.size);
        return [{ id, name: `the title of "${id}"`, bounds: own, isLabel: true }];
      }
      if (kind === "dot" || kind === "icon") {
        const [dx, dy] = kind === "dot" ? [placed.w * ROUND, placed.h * ROUND] : [0, 0];
        const { x1, y1, x2, y2 } = bounds;
        const own = { x1: x1 + dx, y1: y1 + dy, x2: x2 - dx, y2: y2 - dy };
        return [{ id, name, bounds: own, isOpaque: kind === "dot" }];
      }
      const lines = (text ?? "").split("\n");
      const { padding: _, height: __, ...font } = looks[kind];
      // The label grows and shrinks with its thing.
      const { scale = 1 } = look ?? {};
      const w = Math.max(...lines.map((line) => this.run.measure(line, font)));
      const h = (lines.length - 1) * LINE_HEIGHT + font.size;
      const words = around(placed.center, w * scale, h * scale);
      if (kind === "text") return text ? [{ id, name, bounds: words, isLabel: true }] : [];
      if (w > item.w - 4 || h > item.h - 4)
        this.reportOverflow(item, kind, text ?? "", [w, h], still);
      const hasSide = kind === "note" && { hasSide: true };
      return [{ id, name, bounds, text: words, isOpaque: true, ...hasSide }];
    });
    return [...seen, ...code.values()];
  }

  /**
   * Reports the edges and lines that run through a text. What pointers and braces draw is within
   * their bounds, so the overlaps cover that.
   */
  private checkLines(
    items: readonly Item[],
    all: ReadonlyMap<string, Look>,
    picture: StagePicture,
    seen: readonly Seen[],
    still: number,
  ) {
    const isShown = (id: string) => !all.get(id)?.hidden;
    const drawn = (id: string) => all.get(id)?.drawn ?? 1;
    const edges = (this.run.scene?.wires ?? []).map(({ id, ends = [] }): CheckedLine => {
      const way = picture.placed(id).way ?? this.run.ways.get(id) ?? [];
      return { id, ends, stops: [], way, drawn: drawn(id), isPart: true };
    });
    const added = items.flatMap((item): CheckedLine[] => {
      if (item.kind !== "line") return [];
      const { id, from, to } = item;
      const ends = [from, to].filter((end) => typeof end === "string");
      const stops = [from, to].flatMap((end) =>
        typeof end === "string" ? [] : [{ x: end[0], y: end[1] }],
      );
      const note = items.find((one) => one.id === from && one.kind === "note")?.id;
      const way = picture.geometry.lineWay(item);
      return [{ id, ends, stops, way, drawn: drawn(id), ...(note && { note }) }];
    });
    const opaque = seen.filter(({ isOpaque }) => isOpaque);
    const texts = seen.flatMap((one) => {
      const bounds = one.isLabel ? one.bounds : one.text;
      return bounds && !opaque.some((cover) => isWithin(bounds, cover.bounds))
        ? [{ ...one, bounds }]
        : [];
    });
    const lines = [...edges, ...added].filter(({ id }) => isShown(id));
    for (const { line, text } of crossings(lines, texts)) this.reportCrossing(line, text, still);
  }

  /** Reports the nodes that no longer show their name while the text of the step uses it. */
  private checkNames(items: readonly Item[], all: ReadonlyMap<string, Look>, still: number) {
    const { text } = this.recording.steps[String(still)] as RecordedStep;
    const nodes = [...this.names].flatMap(([id, name]) => {
      const { hidden, label } = all.get(id) ?? {};
      return hidden ? [] : [{ id, name, now: label?.text ?? name }];
    });
    const others = items.flatMap((item) => {
      const { hidden, label } = all.get(item.id) ?? {};
      // What travels, or is written at a line or in code, does not name a thing.
      if (hidden || !("label" in item) || item.kind === "line" || item.kind === "code") return [];
      return this.run.messages.has(item.id) ? [] : (label?.text ?? item.label ?? []);
    });
    for (const { id, name, now, word } of lostNames(nodes, others, text))
      this.report(
        `name ${id}`,
        `The text says "${word}", but "${id}" shows "${now}" in place of its name "${name}"`,
        "Keep the name in the label, or leave the label and show the state with `tone`, a `note`, or a value beside it.",
        still,
      );
  }

  private reach(id: string, { x1, y1, x2, y2 }: Bounds) {
    const { content, outmost } = this;
    if (x1 < content.x1) outmost.left = id;
    if (x2 > content.x2) outmost.right = id;
    content.x1 = Math.min(content.x1, x1);
    content.y1 = Math.min(content.y1, y1);
    content.x2 = Math.max(content.x2, x2);
    content.y2 = Math.max(content.y2, y2);
  }
  /** What moves or shows during a step must be in the picture too. */
  private reachMotion(still: number, picture: StagePicture) {
    const step = this.recording.steps[String(still)] as RecordedStep;
    const sizeOf = (id: string) => {
      const { w, h } = picture.placed(id);
      return [w, h] as const;
    };
    const shown = new Set(
      step.changes.flatMap((change) => ("opacity" in change && change.opacity ? change.ids : [])),
    );
    for (const item of step.items)
      if ("x" in item && shown.has(item.id)) this.reach(item.id, around(item, item.w, item.h));
    for (const change of step.changes) {
      if ("path" in change)
        for (const id of change.ids)
          for (const [x, y] of change.path) this.reach(id, around({ x, y }, ...sizeOf(id)));
      if ("label" in change && change.size && change.size < SMALLEST_TEXT)
        for (const id of change.ids) this.reportSmall(id, change.label, still);
    }
  }

  private report(key: string, problem: string, advice: string, still: number) {
    const known = this.findings.get(key);
    if (known) {
      if (known.stills.at(-1) !== still) known.stills.push(still);
      return;
    }
    this.findings.set(key, { key, problem, advice, stills: [still] });
  }

  private reportOverlap(a: Seen, b: Seen, still: number) {
    const { unplaced } = this.run.meant[still] ?? { unplaced: new Set() };
    if (unplaced.has(a.id) && unplaced.has(b.id)) {
      for (const { id, name } of [a, b]) this.inMiddle.names.set(id, name);
      this.inMiddle.stills.add(still);
      return;
    }
    // What was added or moved last is what the author can change.
    const [over, under] = b.isDrawn ? [a, b] : [b, a];
    const problem = `${upper(over.name)} overlaps ${under.name}`;
    this.report(
      `overlap ${pairOf(a.id, b.id)}`,
      problem,
      this.apart(over, under, unplaced.has(over.id)),
      still,
    );
  }
  private reportCrossing({ id, note, isPart }: CheckedLine, text: Seen, still: number) {
    const advice = [
      text.hasSide && `give "${text.id}" another \`side\``,
      note
        ? `give "${note}" another \`side\``
        : isPart
          ? !text.hasSide && `place "${text.id}" somewhere else`
          : "let the line start or end at something else, or give it a `bend`",
    ];
    this.report(
      `crossing ${id} ${text.id}`,
      `The line ${note ? `of the note "${note}"` : `"${id}"`} runs through ${text.isLabel ? text.name : `the text of ${text.name}`}`,
      `${upper(advice.filter(Boolean).join(", or "))}.`,
      still,
    );
  }
  /** One finding for all that lies in the middle of the stage. */
  private reportMiddle() {
    const { names, stills } = this.inMiddle;
    const [first, second] = [...names.keys()];
    if (!first || !second) return;
    const all = [...names.values()];
    this.findings.set("middle", {
      key: "middle",
      problem: `${upper(all.slice(0, -1).join(", "))} and ${all.at(-1)} lie on each other`,
      advice: `None of them was given a place, so they are in the middle. Give each a place with \`above\`, \`below\`, \`leftOf\`, \`rightOf\`, \`on\`, or \`in\`, such as \`below: "${first}"\` for "${second}".`,
      stills: [...stills],
    });
  }
  /** How to keep two things apart. */
  private apart(over: Seen, under: Seen, isUnplaced: boolean): string {
    const { messages, containers } = this.run;
    const { id: b } = under;
    const other = [over, under].find(({ hasSide }) => hasSide);
    if (other)
      return `Give "${other.id}" another \`side\`, or leave more room there, such as with a \`gap\`.`;
    const [isSent, wasSent] = [messages.has(over.id), messages.has(b)];
    if (isSent && wasSent)
      return `Call \`hide("${b}")\` before sending "${over.id}", or send that with \`dy: -30\`.`;
    if (isSent)
      return `Send "${over.id}" with \`dy: -30\`, or call \`hide("${over.id}")\` when it is no longer needed.`;
    // What is in a container goes where the container goes.
    const [own, theirs] = [containers.get(over.id), containers.get(b)];
    const a = own && own !== theirs ? own : over.id;
    const target = theirs && own !== theirs ? theirs : b;
    const [p, q] = [middle(over.bounds), middle(under.bounds)];
    const [dx, dy] = [p.x - q.x, p.y - q.y];
    const side =
      Math.abs(dx) > Math.abs(dy) * 2
        ? dx > 0
          ? "rightOf"
          : "leftOf"
        : dy < -1
          ? "above"
          : "below";
    if (under.isNameless) {
      const y = Math.ceil(under.bounds.y2 + 12 + (over.bounds.y2 - over.bounds.y1) / 2);
      return `Place "${a}" beside something else, or with \`at: [${Math.round(p.x)}, ${y}]\`.`;
    }
    const why = isUnplaced ? `"${a}" has no place, so it is in the middle. ` : "";
    // A place given in numbers may be meant to be on the thing.
    const isMeant =
      this.solids.some(({ id }) => id === b) &&
      a === over.id &&
      isWithin(around(p, 0, 0), under.bounds);
    const instead = wasSent
      ? `, or call \`hide("${b}")\` first`
      : isMeant
        ? `, or with \`on: "${b}"\` if it belongs there`
        : "";
    return `${why}Place "${a}" with \`${side}: "${target}"\`${instead}.`;
  }

  private reportOverflow(
    item: { id: string; w: number; h: number },
    kind: "box" | "token" | "note",
    text: string,
    [w, h]: readonly [number, number],
    still: number,
  ) {
    const { padding, height, ...font } = looks[kind];
    // With the line breaks of the script alone, unless that is very wide.
    const lines = (this.run.written.get(text) ?? text).split("\n");
    const line = Math.max(...lines.map((one) => this.run.measure(one, font))) + padding;
    const size = (
      kind === "note" && line > NOTE_WIDTH + padding
        ? [NOTE_WIDTH + padding, height + Math.floor(line / (0.9 * NOTE_WIDTH)) * LINE_HEIGHT]
        : line <= 300
          ? [line, height + (lines.length - 1) * LINE_HEIGHT]
          : [Math.max(item.w, w + padding), h + 14]
    ).map(Math.ceil);
    this.report(
      `overflow ${item.id}`,
      `The text of "${item.id}" does not fit in its ${Math.round(item.w)} by ${Math.round(item.h)} units`,
      `Give it \`size: [${size.join(", ")}]\`, or shorten the text.`,
      still,
    );
  }
  private reportSmall(id: string, label: string, still: number) {
    const drawn = this.labels.find((one) => one.id === id);
    if (!drawn) return;
    const shape = this.run.scene?.shapes.find((one) => one.id === id);
    const line = shape?.lines.find(({ muted }) => !muted);
    if (!shape || !line) return;
    const { room = 0, stretch } = labelSpace(shape, line);
    const width = this.run.measure(label, drawn.font);
    const needed = Math.ceil(shape.rect.w + (width - room) * stretch);
    this.report(
      `small ${id}`,
      `The text "${label}" is too long for "${id}", which is ${Math.round(shape.rect.w)} units wide, so it is too small to read`,
      shape.parent
        ? `Shorten it, or make its record wider: the field needs ${needed} units.`
        : `Give the node "${id}" \`"width": ${needed}\` in the JSON, or shorten the text.`,
      still,
    );
  }
  private checkWidth(last: number) {
    const { x1, x2 } = this.content;
    const width = Math.round(x2 - x1);
    if (width <= readingWidth) return;
    const { containers } = this.run;
    const [left, right] = [this.outmost.left, this.outmost.right].map(
      (id) => containers.get(id) ?? id,
    );
    this.report(
      "width",
      `The figure is ${width} units wide, ${left === right ? `all of it "${left}"` : `from "${left}" to "${right}"`}, and text gets small above ${readingWidth}`,
      left === right
        ? `Lay out "${right}" in more rows, such as with a grid() of fewer \`columns\`.`
        : `Place "${right}" with \`below\` instead of beside other things.`,
      last,
    );
  }
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** A thing and its label can have the same id, and a text of the diagram can be there twice. */
const keyOf = ({ id, name, isLabel, line = 0 }: Seen) => [id, name, isLabel, line].join("\n");

/** After which steps something is so: "at the start", "after step 2", "after steps 2 to 4 and 6". */
export function stillsText(stills: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const still of stills.filter(Boolean)) {
    const last = ranges.at(-1);
    if (last && last[1] === still - 1) last[1] = still;
    else ranges.push([still, still]);
  }
  const written = ranges.map(([a, b]) =>
    a === b ? `${a}` : `${a} ${b === a + 1 ? "and" : "to"} ${b}`,
  );
  const list = [written.slice(0, -1).join(", "), written.at(-1)].filter(Boolean).join(" and ");
  const isOne = ranges.length === 1 && ranges[0]?.[0] === ranges[0]?.[1];
  const steps = list && `after ${isOne ? "step" : "steps"} ${list}`;
  return [stills[0] === 0 && "at the start", steps].filter(Boolean).join(" and ");
}
