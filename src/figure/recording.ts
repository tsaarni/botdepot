/**
 * What an animation's script does, as plain data: the stage it starts from, and each step's
 * changes with their times. It holds words and numbers, never markup or code. Positions are the
 * centers of things in units of the stage, and times are seconds from the start of the step.
 */

export type Point = [x: number, y: number];

export interface Recording {
  width: number;
  height: number;
  /** The choices above the stage, in the order the script asks for them. */
  options: { name: string; values: string[] }[];
  /** One for each combination of choices that the script tells apart; the first is the default. */
  runs: RecordedRun[];
  /** Every run's steps by a hash of their content, so that runs share equal ones. */
  steps: Record<string, RecordedStep>;
}

export interface RecordedRun {
  /** The option and value of each choice the run met. */
  choices: [option: string, value: string][];
  /** The step that sets up the first picture. It has no text and takes no time. */
  start: string;
  steps: string[];
}

export interface RecordedStep {
  /** Plain text with `code` in backticks. */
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
} & (
  | { kind: "box" | "token" | "text"; label: string; x: number; y: number; w: number; h: number }
  | { kind: "circle"; x: number; y: number; w: number; h: number }
  | { kind: "icon"; icon: string; x: number; y: number; w: number; h: number }
  | LineItem
  /** SVG path data. */
  | { kind: "path"; d: string; fill?: true; dashed?: true }
  /** A cross at the share `at` of the way along a line, or from one end to another. */
  | { kind: "cross"; at: number; on: string | [End, End] }
);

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
  /** The new text of a label, and its font size when it needs a smaller one to fit. */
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

/** The things a run has added by the end of its step `count`, 0 for the first picture, and the looks by id. */
export function stateAfter(
  recording: Recording,
  run: RecordedRun,
  count: number,
): { items: Item[]; looks: Map<string, Look> } {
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

function applyChange(looks: Map<string, Look>, change: Change) {
  if ("dim" in change) {
    for (const look of looks.values()) delete look.outline;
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

/** What is wrong with a value at the place `at` in the recording, or undefined. */
type Check = (value: unknown, at: string) => string | undefined;

/**
 * What keeps `value` from being a recording on a stage whose diagram has the ids `drawn`, or
 * undefined when it is one. Unknown keys and ids count, so a player can use all it reads.
 */
export function recordingProblem(
  value: unknown,
  drawn: ReadonlySet<string> = new Set(),
): string | undefined {
  const problem = isRecording(value, "recording");
  if (problem) return problem;
  const recording = value as Recording;
  for (const { start, steps } of recording.runs) {
    const known = new Set(drawn);
    for (const key of [start, ...steps]) {
      if (!Object.hasOwn(recording.steps, key)) return `There is no step "${key}".`;
      const step = recording.steps[key] as RecordedStep;
      for (const item of step.items) {
        if (known.has(item.id)) return `Step ${key} adds "${item.id}" again.`;
        known.add(item.id);
      }
      const named = [...step.items.flatMap(endsOf), ...step.changes.flatMap(idsOf)];
      const unknown = named.find((id) => !known.has(id));
      if (unknown !== undefined) return `Step ${key} names "${unknown}", which is not there.`;
    }
  }
  return undefined;
}

const isId = (end: End): end is string => typeof end === "string";
const idsOf = (change: Change) => [...change.ids, ...("dim" in change ? change.dim : [])];

function endsOf(item: Item): string[] {
  if (item.kind === "line") return [item.from, item.to].filter(isId);
  if (item.kind !== "cross") return [];
  const ends: End[] = typeof item.on === "string" ? [item.on] : item.on;
  return ends.filter(isId);
}

const text: Check = (value, at) =>
  typeof value === "string" && value.length <= recordingLimits.text
    ? undefined
    : `${at} is not a text of at most ${recordingLimits.text} characters.`;
const number =
  (least = -100_000, most = 100_000): Check =>
  (value, at) =>
    typeof value === "number" && value >= least && value <= most
      ? undefined
      : `${at} is not a number from ${least} to ${most}.`;
const oneOf =
  (...values: readonly unknown[]): Check =>
  (value, at) =>
    values.includes(value) ? undefined : `${at} is not one of ${values.join(", ")}.`;
const list =
  (check: Check, most = 20_000, least = 0): Check =>
  (value, at) => {
    if (!Array.isArray(value) || value.length > most || value.length < least)
      return `${at} is not a list of ${least} to ${most}.`;
    for (const [i, one] of value.entries()) {
      const problem = check(one, `${at}[${i}]`);
      if (problem) return problem;
    }
    return undefined;
  };
const pair = (check: Check) => list(check, 2, 2);
const either =
  (a: Check, b: Check): Check =>
  (value, at) =>
    a(value, at) && b(value, at);
/** An object with the keys of `fields`, and any of `others`. */
const object =
  (fields: Record<string, Check>, others: Record<string, Check> = {}): Check =>
  (value, at) => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return `${at} is not an object.`;
    const missing = Object.keys(fields).find((key) => !Object.hasOwn(value, key));
    if (missing) return `${at} has no ${missing}.`;
    for (const [key, one] of Object.entries(value)) {
      const from = [fields, others].find((checks) => Object.hasOwn(checks, key));
      const problem = from ? from[key]?.(one, `${at}.${key}`) : `${at} has an unknown key ${key}.`;
      if (problem) return problem;
    }
    return undefined;
  };

const point = pair(number());
const end = either(text, point);
const share = number(0, 1);
const seconds = number(0, 600);
const place = { x: number(), y: number(), w: number(0), h: number(0) };
/** Numbers and the commands of SVG paths. */
const pathData: Check = (value, at) =>
  typeof value === "string" && /^[MLHVCSQTAZ\d\s.-]*$/.test(value) && value.length <= 20_000
    ? undefined
    : `${at} is not path data.`;
const yes = oneOf(true);

const itemFields: Record<string, [Record<string, Check>, Record<string, Check>?]> = {
  box: [{ label: text, ...place }],
  token: [{ label: text, ...place }],
  text: [{ label: text, ...place }],
  circle: [place],
  icon: [{ icon: text, ...place }],
  line: [
    { from: end, to: end, head: oneOf(true, false), bend: number() },
    { label: text, dashed: yes, stop: share },
  ],
  path: [{ d: pathData }, { fill: yes, dashed: yes }],
  cross: [{ at: share, on: either(text, pair(end)) }],
};
const isItem: Check = (value, at) => {
  const kind = String((value as Item | undefined)?.kind);
  const [fields, others] = (Object.hasOwn(itemFields, kind) && itemFields[kind]) || [];
  if (!fields) return `${at} has an unknown kind.`;
  return object(
    { id: text, kind: text, ...fields },
    { hidden: yes, tone: oneOf(...tones), ...others },
  )(value, at);
};

const changeFields: Record<string, Check> = {
  opacity: oneOf(0, 1),
  path: list(point, 1000, 1),
  tone: oneOf("plain", ...tones),
  label: text,
  draw: yes,
  effect: oneOf("pulse", "shake"),
  dim: list(text),
};
const isChange: Check = (value, at) => {
  const kinds = Object.keys(changeFields).filter((key) => Object.hasOwn(Object(value), key));
  const [kind] = kinds;
  if (!kind || kinds.length > 1) return `${at} is not one change.`;
  return object(
    { ids: list(text), at: seconds, for: seconds, [kind]: changeFields[kind] as Check },
    { ease: oneOf(...eases), ...(kind === "label" && { size: number(0) }) },
  )(value, at);
};

const isStep = object({
  text,
  duration: seconds,
  items: list(isItem),
  changes: list(isChange),
});
const isRecording = object({
  width: number(1),
  height: number(1),
  options: list(
    object({ name: text, values: list(text, recordingLimits.values, 1) }),
    recordingLimits.options,
  ),
  runs: list(
    object({
      choices: list(pair(text), recordingLimits.options),
      start: text,
      steps: list(text, recordingLimits.steps),
    }),
    recordingLimits.runs,
    1,
  ),
  steps: (value, at) => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return `${at} is not an object.`;
    for (const [key, step] of Object.entries(value)) {
      const wrong = isStep(step, `${at}.${key}`);
      if (wrong) return wrong;
    }
    return undefined;
  },
});
