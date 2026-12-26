/**
 * What an animation's script does, as plain data: the stage it starts from, and each step's
 * changes with their times. It holds words and numbers, never markup or code. Positions are the
 * centers of things in units of the stage, and times are seconds from the start of the step.
 */

export type Point = [x: number, y: number];

export interface Recording {
  /** What the figure shows of the stage, for every run. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Where the origin of the diagram's own coordinates is on the stage. */
  offset: Point;
  /** The parts of the diagram that move or that lines hold on to, where they were drawn. */
  drawn: Record<string, Place>;
  /** The edges of the diagram that follow a box or that something holds on to, as they were drawn. */
  edges: Record<string, Edge>;
  /** The choices above the stage, in the order the script asks for them. */
  options: { name: string; values: string[] }[];
  /** One for each combination of choices that the script tells apart; the first is the default. */
  runs: RecordedRun[];
  /** Every run's steps by a hash of their content, so that runs share equal ones. */
  steps: Record<string, RecordedStep>;
}

/** The center and size of a thing. */
export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An edge of the diagram. */
export interface Edge extends Route {
  /** What it joins; absent for one that never follows. */
  ends?: [from: string, to: string];
  head?: "filled" | "open";
  tail?: "filled" | "open";
}

/** The way of an edge from outline to outline, with its corners and curves as points. */
export interface Route {
  route: Point[];
  /** The middle of its label. */
  labelAt?: Point;
}

export interface RecordedRun {
  /** The option and value of each choice the run met. */
  choices: [option: string, value: string][];
  /** The step that sets up the first picture. It has no text and takes no time. */
  start: string;
  steps: string[];
}

export interface RecordedStep {
  /** Inline Markdown. */
  text: string;
  duration: number;
  /** What the step adds to the stage. */
  items: Item[];
  /** In the order the script made them. */
  changes: Change[];
}

/** Something a script adds. */
export type Item = {
  /** Unlike any other on the stage, the diagram's included. */
  id: string;
  /** It shows once a change gives it opacity. */
  hidden?: true;
  /** The color it has from the start, and again after the tone `plain`. */
  tone?: Tone;
} /** A line break in a label starts a new line; nothing else does. */ & (
  | ({ kind: "box" | "text"; label: string } & Place)
  | ({ kind: "token"; label: string; sent?: Sent } & Place)
  /** A box whose words are about something else, with a line to it. */
  | ({ kind: "note"; label: string } & Place)
  /** One line of code, in the language `lang`. Lines that follow each other belong together. */
  | ({ kind: "code"; label: string; lang?: string } & Place)
  | PointerItem
  | ({ kind: "dot" } & Place)
  | ({ kind: "icon"; icon: string } & Place)
  | LineItem
  /** SVG path data, with the place of what is around it. */
  | ({ kind: "shape"; d: string; fill?: true; dashed?: true } & Place)
  | FrameItem
  | CrossItem
);

/** How a token travels as a message in the step that adds it. */
export interface Sent {
  /** The way as the script names it: `a->b`, `a->b->c`, or the id of a line. */
  route: string;
  /** It stops on the way, with a cross. */
  lost?: true;
  /** What gets it takes it in, so it is not in the picture after the step. */
  into?: true;
}

export const sides = ["above", "below", "left", "right"] as const;
/** Where something is, seen from what it is about. */
export type Side = (typeof sides)[number];

/** An arrow at something, or with `span` a brace along that length of it, and a label on its far end. */
export type PointerItem = {
  kind: "pointer";
  label: string;
  side: Side;
  span?: number;
} & Place;

/** What is around the things of a row, column, or grid. They are items of their own. */
export type FrameItem = {
  kind: "frame";
  /** The title, above the things. */
  label?: string;
  outline?: true;
  /** Whether it is a block of code, which looks like a page and not like a box. */
  code?: true;
  /** The outlines of the places for things, counted from the center of the frame. */
  slots?: Place[];
} & Place;

/** A cross at the share `at` of the way along a `line` item or an edge, or straight from one end to another. */
export interface CrossItem {
  kind: "cross";
  at: number;
  on: string | [End, End];
}

/** A line that follows its ends when they move. */
export interface LineItem {
  kind: "line";
  from: End;
  to: End;
  label?: string;
  dashed?: true;
  /** Whether it has an arrowhead. */
  head: boolean;
  /** How far its middle is left of the straight way. */
  bend: number;
  /** The share of the way where it ends with a cross. */
  lost?: number;
}

/** The id of a thing, or a place. */
export type End = string | Point;

/** What happens to `ids`, from `at` and for `for` seconds. */
export type Change = { ids: string[]; at: number; for: number; ease?: Ease } & (
  | { opacity: 0 | 1 }
  /** The way of the thing's center, at an even speed before `ease`. */
  | { path: Point[] }
  | { tone: Tone | "plain" }
  /**
   * The new text of a label, with line breaks as in an item, and its font size when it needs a
   * smaller one. A number that counts to its new value shows `counts` on the way.
   */
  | { label: string; size?: number; counts?: string[] }
  /** A line, shape, or edge draws itself up to this share of its way. */
  | { draw: number }
  | { effect: "pulse" | "shake" }
  /**
   * An edge follows its ends as a straight line, and then has a new way. Fading from the old way
   * takes `out` seconds of the time, and fading to the new one `in`.
   */
  | (Route & { out: number; in: number })
  /** `ids` get a heavier outline and `dim` fade back; all others look as at first. */
  | { dim: string[] }
  /** Plain properties go to these values. */
  | { to: Partial<Properties> }
  /**
   * A motion that goes on until the next one, or until `rest`. For a flow, `dots` has the seconds
   * between two dots at one place, and the seconds until the next one starts; the drawing takes
   * those of the first flow of an edge.
   */
  | { motion: LastingMotion | "rest"; dots?: [every: number, after: number] }
  /** What shows of the stage. `ids` has only the empty id, which stands for the stage. */
  | { view: View; from: View }
);

/** What `animate` changes. */
export interface Properties {
  scale: number;
  /** In degrees, to the right. */
  rotate: number;
  /** Its opacity while it shows. */
  alpha: number;
}
export const plain: Properties = { scale: 1, rotate: 0, alpha: 1 };

/** The class of a thing while it moves like that. `back` is a flow from the end of an edge to its start. */
export const motions = ["flow", "back", "spin", "blink"] as const;
export type LastingMotion = (typeof motions)[number];

export type View = [left: number, top: number, width: number, height: number];

export const tones = [
  "accent",
  "warning",
  "error",
  "success",
  "muted",
  "category1",
  "category2",
  "category3",
  "category4",
] as const;
export type Tone = (typeof tones)[number];

export const eases = [
  "none",
  "power1.in",
  "power1.out",
  "power1.inOut",
  "power2.in",
  "power2.out",
  "power2.inOut",
  "power3.in",
  "power3.out",
  "power3.inOut",
  "bounce.out",
] as const;
export type Ease = (typeof eases)[number];

/** What the browser gets to play an animation. */
export interface Playable {
  recording: Recording;
  /** The SVG of the stage with everything that any run adds, as the first run starts. */
  stage: string;
  /** The text of each step as a Markdown tree (`MarkdownNode` in the protocol), by the step's hash. */
  texts: Record<string, unknown>;
}

/** The most of each thing that a recording holds. */
export const recordingLimits = {
  options: 6,
  values: 12,
  runs: 16,
  steps: 100,
  text: 2000,
  /** The texts that a number shows while it counts. */
  counts: 24,
  /** Of its JSON. */
  characters: 1_000_000,
};

/** How a thing looks between steps, where that differs from how it was drawn or added. */
export interface Look extends Partial<Properties> {
  /** Where its center is. */
  center?: Point;
  hidden?: boolean;
  tone?: Tone;
  label?: { text: string; size?: number };
  outline?: "heavy" | "dim";
  /** The way of an edge, where it is not as drawn. */
  way?: Route;
  /** How much of a line, shape, or edge is drawn, where that is less than 1. */
  drawn?: number;
  motion?: LastingMotion;
  /** What shows of the stage, where that is not all; only in the look of the stage. */
  view?: View;
}

/** The stage between two steps: the things added so far, and the looks by id. */
export interface StageState {
  items: Item[];
  looks: Map<string, Look>;
}

/** The stage by the end of step `count` of a run, 0 for the first picture. */
export function stateAfter(recording: Recording, run: RecordedRun, count: number): StageState {
  const items: Item[] = [];
  const looks = new Map<string, Look>();
  for (const key of [run.start, ...run.steps.slice(0, count)]) {
    const step = recording.steps[key];
    if (!step) continue;
    items.push(...step.items);
    for (const item of step.items) looks.set(item.id, item.hidden ? { hidden: true } : {});
    // What ends last stays. The sort keeps the script's order for the rest.
    const changes = [...step.changes].sort((a, b) => a.at + a.for - (b.at + b.for));
    for (const change of changes) applyChange(looks, change);
  }
  return { items, looks };
}

/**
 * The run in which every option that it meets has its value in `chosen`, or its first value when it
 * has none there. Undefined only when `chosen` has a value that its option does not.
 */
export function runWith(
  { options, runs }: Recording,
  chosen: ReadonlyMap<string, string>,
): RecordedRun | undefined {
  return runs.find((run) =>
    run.choices.every(([name, value]) => {
      const first = options.find((option) => option.name === name)?.values[0];
      return value === (chosen.get(name) ?? first);
    }),
  );
}

/** Gives `looks` what they are when `change` has ended. */
export function applyChange(looks: Map<string, Look>, change: Change) {
  if ("dim" in change) {
    // As copies, since the caller may still have the looks from before.
    for (const [id, { outline, ...look }] of looks) if (outline) looks.set(id, look);
    for (const id of change.ids) looks.set(id, { ...looks.get(id), outline: "heavy" });
    for (const id of change.dim) looks.set(id, { ...looks.get(id), outline: "dim" });
    return;
  }
  for (const id of change.ids) {
    const look = { ...looks.get(id) };
    if ("opacity" in change) look.hidden = change.opacity === 0;
    else if ("path" in change) look.center = change.path.at(-1);
    else if ("route" in change)
      look.way = { route: change.route, ...(change.labelAt && { labelAt: change.labelAt }) };
    else if ("label" in change)
      look.label = { text: change.label, ...(change.size && { size: change.size }) };
    else if ("draw" in change) {
      delete look.drawn;
      if (change.draw < 1) look.drawn = change.draw;
    } else if ("tone" in change) {
      if (change.tone === "plain") delete look.tone;
      else look.tone = change.tone;
    } else if ("to" in change) Object.assign(look, change.to);
    else if ("view" in change) look.view = change.view;
    else if ("motion" in change) {
      if (change.motion === "rest") delete look.motion;
      else look.motion = change.motion;
    }
    looks.set(id, look);
  }
}
