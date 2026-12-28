/**
 * What a recording tells about each step of an animation without looking at a picture: what
 * travelled from where to where, and which messages the reader of a still never sees.
 */
import {
  type Item,
  type Look,
  type RecordedRun,
  type Recording,
  type StageState,
  stateAfter,
} from "../../../src/figure/recording.ts";
import { compileInTheme } from "../../../src/server/documents/diagram-picture.ts";

/** Something that went along a way during a step. */
export interface Travel {
  /** The first label of each, in quotes, and the one it has when the step starts, if another. */
  from: string;
  to: string;
  /** The stops between them. */
  via?: string[];
  /** The text of the message; absent for a stream of dots. */
  label?: string;
  /** Whether it shows after the step: what `arrives` and what is `lost` does, and what is `taken in` does not. A `stream` goes on. */
  how: "arrives" | "taken in" | "lost" | "stream";
}

/** One step of one run. */
export interface StepFacts {
  /** The choices of the run, such as `Policy: Write-back`; empty without any. */
  chosen: string;
  /** From 1. */
  step: number;
  text: string;
  travelled: Travel[];
  /** How many messages are gone from the picture in a step that changed nothing else in it. */
  vanished: number;
}

export const chosenIn = (run: RecordedRun) =>
  run.choices.map(([name, value]) => `${name}: ${value}`).join(", ");

/** What the diagram that an animation starts from says about its parts, by id. */
export interface DiagramParts {
  /** The words on a shape. */
  words: ReadonlyMap<string, string>;
  /** The shapes that an edge joins, from its start to its end. */
  ends: ReadonlyMap<string, readonly [from: string, to: string]>;
}

/** Reads the JSON `source` of a diagram; without one, there are no parts. */
export async function partsOf(source: string | undefined): Promise<DiagramParts> {
  const scene = source === undefined ? undefined : (await compileInTheme(source, "light")).scene;
  const words = scene?.shapes.map(({ id, lines }): [string, string] => [
    id,
    lines.flatMap(({ text, muted }) => (muted ? [] : [text])).join(" "),
  ]);
  const ends = scene?.wires.flatMap(({ id, ends }): [string, [string, string]][] =>
    ends ? [[id, ends]] : [],
  );
  return { words: new Map(words), ends: new Map(ends) };
}

export function tellSteps(
  recording: Recording,
  run: RecordedRun,
  { words, ends }: DiagramParts,
): StepFacts[] {
  return run.steps.map((key, i) => {
    const [before, after] = [stateAfter(recording, run, i), stateAfter(recording, run, i + 1)];
    const { text = "", items = [] } = recording.steps[key] ?? {};
    const nameOf = (end: unknown): string => {
      if (typeof end !== "string") return "a point";
      const item = after.items.find(({ id }) => id === end);
      const own = (item && "label" in item ? item.label : words.get(end)) || end;
      const now = before.looks.get(end)?.label?.text;
      const quoted = (text: string) => JSON.stringify(text.replace(/\s+/g, " "));
      return now && now !== own ? `${quoted(own)} (labeled ${quoted(now)} by then)` : quoted(own);
    };
    const along = (route: string): Pick<Travel, "from" | "to" | "via"> => {
      const line = after.items.find(({ id }) => id === route);
      if (line?.kind === "line") return { from: nameOf(line.from), to: nameOf(line.to) };
      const joined = ends.get(route);
      if (joined) return { from: nameOf(joined[0]), to: nameOf(joined[1]) };
      const stops = route.split("->").map((stop) => stop.trim());
      if (stops.length < 2)
        return { from: `the start of ${nameOf(route)}`, to: `the end of ${nameOf(route)}` };
      const via = stops.slice(1, -1).map(nameOf);
      return { from: nameOf(stops[0]), to: nameOf(stops.at(-1)), ...(via.length && { via }) };
    };
    const sent = items.flatMap((item) => (item.kind === "token" && item.sent ? [item] : []));
    const messages = sent.map(({ label, sent }): Travel => {
      const how = sent?.lost ? "lost" : sent?.into ? "taken in" : "arrives";
      return { ...along(sent?.route ?? ""), label, how };
    });
    // Also those of earlier steps that still go on.
    const streams = [...after.looks].flatMap(([id, { motion }]): Travel[] => {
      if (motion !== "flow" && motion !== "back") return [];
      const { from, to } = along(id);
      return [
        motion === "back" ? { from: to, to: from, how: "stream" } : { from, to, how: "stream" },
      ];
    });
    const isGone = messages.length > 0 && messages.every(({ how }) => how === "taken in");
    return {
      chosen: chosenIn(run),
      step: i + 1,
      text,
      travelled: [...messages, ...streams],
      vanished: isGone && isSame(before, after) ? messages.length : 0,
    };
  });
}

/** Whether two states show the same, apart from messages that left between them. */
function isSame(before: StageState, after: StageState): boolean {
  const left = new Set(
    before.items.filter((item) => isMessage(item) && isHidden(after, item)).map(({ id }) => id),
  );
  const shown = ({ items, looks }: StageState) => {
    const added = new Map(items.map((item) => [item.id, item]));
    const all = new Map<string, string>();
    for (const [id, look] of looks) {
      const seen = look.hidden ? "hidden" : written(look);
      // Parts of the diagram are there without a look, and items without one are not.
      if (left.has(id) || (added.has(id) ? look.hidden : seen === "[]")) continue;
      all.set(id, seen);
    }
    return JSON.stringify([...all].sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  return shown(before) === shown(after);
}

/** A token that travelled, or the cross where one was lost, which holds on to no line. */
const isMessage = (item: Item): boolean =>
  (item.kind === "token" && item.sent !== undefined) ||
  (item.kind === "cross" && typeof item.on !== "string" && typeof item.on[0] !== "string");
const isHidden = ({ looks }: StageState, { id }: Item) => looks.get(id)?.hidden === true;
const written = (look: Look) =>
  JSON.stringify(
    Object.entries(look)
      .filter(([, value]) => value !== undefined && value !== false)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/** One line of the list of what travelled. */
export function travelText({ from, to, via, label, how }: Travel): string {
  const way = `from ${from} to ${to}${via ? `, through ${via.join(" and ")}` : ""}`;
  if (how === "stream") return `a stream of dots ${way}`;
  const end = {
    arrives: "arrives",
    "taken in": "is taken in by the receiver, so it is not in the picture",
    lost: "is lost on the way",
  }[how];
  return `the message ${JSON.stringify(label)} ${way}; it ${end}`;
}
