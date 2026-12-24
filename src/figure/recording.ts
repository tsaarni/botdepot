/**
 * What an animation's script does, as plain data: the stage it starts from, and each step's
 * changes with their times. It holds words and numbers, never markup or code. Positions are the
 * centers of things in units of the stage, and times are seconds from the start of the step.
 */

export type Point = [x: number, y: number];

export interface Recording {
  /** What the figure shows of the stage, for every run: all of its width, from `top` down. */
  width: number;
  height: number;
  top: number;
  /** Where the origin of the diagram's own coordinates is on the stage. */
  offset: Point;
  /** The parts of the diagram that move or that lines hold on to, where they were drawn. */
  drawn: Record<string, Place>;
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
  | ({ kind: "box" | "token" | "text"; label: string } & Place)
  | ({ kind: "circle" } & Place)
  | ({ kind: "icon"; icon: string } & Place)
  | LineItem
  /** SVG path data, with the place of what is around it. */
  | ({ kind: "path"; d: string; fill?: true; dashed?: true } & Place)
  | CrossItem
);

/** A cross at the share `at` of the way along a `line` item, or straight from one end to another. */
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
  stop?: number;
}

/** The id of a thing, or a place. */
export type End = string | Point;

/** What happens to `ids`, from `at` and for `for` seconds. */
export type Change = { ids: string[]; at: number; for: number; ease?: Ease } & (
  | { opacity: 0 | 1 }
  /** The way of the thing's center, at an even speed before `ease`. */
  | { path: Point[] }
  | { tone: Tone | "plain" }
  /** The new text of a label, with line breaks as in an item, and its font size when it needs a smaller one. */
  | { label: string; size?: number }
  /** A line or shape draws itself. */
  | { draw: true }
  | { effect: "pulse" | "shake" }
  /** `ids` get a heavier outline and `dim` fade back; all others look as at first. */
  | { dim: string[] }
);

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
  /** Of its JSON. */
  characters: 1_000_000,
};

/** How a thing looks between steps, where that differs from how it was drawn or added. */
export interface Look {
  /** Where its center is. */
  center?: Point;
  hidden?: boolean;
  tone?: Tone;
  label?: { text: string; size?: number };
  outline?: "heavy" | "dim";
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
    else if ("label" in change)
      look.label = { text: change.label, ...(change.size && { size: change.size }) };
    else if ("tone" in change) {
      if (change.tone === "plain") delete look.tone;
      else look.tone = change.tone;
    }
    looks.set(id, look);
  }
}
