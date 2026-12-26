/** The check of recordings, which come from a script's thread or a session's files. */
import {
  type Change,
  type End,
  eases,
  type Item,
  motions,
  type Playable,
  type RecordedStep,
  type Recording,
  recordingLimits,
  sides,
  tones,
} from "./recording.ts";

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
  const unknownPlace = Object.keys(recording.drawn).find((id) => !drawn.has(id));
  if (unknownPlace !== undefined) return `The diagram has no "${unknownPlace}".`;
  for (const [id, { ends = [] }] of Object.entries(recording.edges)) {
    const unknown = [id, ...ends].find((one) => !drawn.has(one));
    if (unknown !== undefined) return `The diagram has no "${unknown}".`;
  }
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
      const still = step.changes.find(
        (change) => "route" in change && change.ids.some((id) => !recording.edges[id]?.ends),
      );
      if (still) return `Step ${key} gives "${still.ids}" a way, which is no edge that follows.`;
      const unknown = named.find((id) => !known.has(id));
      if (unknown !== undefined) return `Step ${key} names "${unknown}", which is not there.`;
    }
  }
  return undefined;
}

const isId = (end: End): end is string => typeof end === "string";
const idsOf = (change: Change) =>
  "view" in change ? [] : [...change.ids, ...("dim" in change ? change.dim : [])];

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
const view: Check = (value, at) =>
  list(number(), 4, 4)(value, at) ??
  ((value as number[]).slice(2).every((size) => size > 0) ? undefined : `${at} shows nothing.`);
const place = { x: number(), y: number(), w: number(0), h: number(0) };
/** An object whose keys are ids, with values that pass `check`. */
const byId =
  (check: Check): Check =>
  (value, at) => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return `${at} is not an object.`;
    for (const [id, one] of Object.entries(value)) {
      const problem = check(one, `${at}.${id}`);
      if (problem) return problem;
    }
    return undefined;
  };
/** Numbers and the commands of SVG paths. */
const pathData: Check = (value, at) =>
  typeof value === "string" && /^[MLHVCSQTAZ\d\s.-]*$/.test(value) && value.length <= 20_000
    ? undefined
    : `${at} is not path data.`;
const yes = oneOf(true);

const itemFields: Record<string, [Record<string, Check>, Record<string, Check>?]> = {
  box: [{ label: text, ...place }],
  token: [{ label: text, ...place }, { sent: object({ route: text }, { lost: yes, into: yes }) }],
  text: [{ label: text, ...place }],
  note: [{ label: text, ...place }],
  code: [{ label: text, ...place }, { lang: text }],
  pointer: [{ label: text, side: oneOf(...sides), ...place }, { span: number(0) }],
  dot: [place],
  icon: [{ icon: text, ...place }],
  line: [
    { from: end, to: end, head: oneOf(true, false), bend: number() },
    { label: text, dashed: yes, lost: share },
  ],
  shape: [
    { d: pathData, ...place },
    { fill: yes, dashed: yes },
  ],
  frame: [place, { label: text, outline: yes, code: yes, slots: list(object(place), 1000) }],
  cross: [{ at: share, on: either(text, pair(end)) }],
};
export const itemKinds = Object.keys(itemFields);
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
  draw: share,
  effect: oneOf("pulse", "shake"),
  route: list(point, 1000, 2),
  dim: list(text),
  to: object({}, { scale: number(0, 10), rotate: number(), alpha: share }),
  motion: oneOf("rest", ...motions),
  view,
};
export const changeKinds = Object.keys(changeFields);
const isChange: Check = (value, at) => {
  const kinds = Object.keys(changeFields).filter((key) => Object.hasOwn(Object(value), key));
  const [kind] = kinds;
  if (!kind || kinds.length > 1) return `${at} is not one change.`;
  return object(
    {
      ids: kind === "view" ? list(oneOf(""), 1, 1) : list(text),
      at: seconds,
      for: seconds,
      [kind]: changeFields[kind] as Check,
      ...(kind === "route" && { out: seconds, in: seconds }),
      ...(kind === "view" && { from: view }),
    },
    {
      ease: oneOf(...eases),
      ...(kind === "label" && { size: number(0), counts: list(text, recordingLimits.counts, 1) }),
      ...(kind === "route" && { labelAt: point }),
      ...(kind === "motion" && { dots: pair(seconds) }),
    },
  )(value, at);
};

const isStep = object({
  text,
  duration: seconds,
  items: list(isItem),
  changes: list(isChange),
});
const isRecording = object({
  left: number(),
  top: number(),
  width: number(1),
  height: number(1),
  offset: point,
  drawn: byId(object(place)),
  edges: byId(
    object(
      { route: list(point, 1000, 2) },
      {
        ends: pair(text),
        labelAt: point,
        head: oneOf("filled", "open"),
        tail: oneOf("filled", "open"),
      },
    ),
  ),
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
  steps: byId(isStep),
});

/** Whether a browser can play `value`, which was made for a diagram with the ids `drawn`. */
export function isPlayable(value: unknown, drawn: ReadonlySet<string>): value is Playable {
  const { recording, stage, texts } = (value ?? {}) as Partial<Playable>;
  return (
    typeof stage === "string" &&
    stage.startsWith("<svg ") &&
    recordingProblem(recording, drawn) === undefined &&
    Object.keys((recording as Recording).steps).every(
      (key) => Object.hasOwn(Object(texts), key) && Boolean(texts?.[key]),
    )
  );
}
