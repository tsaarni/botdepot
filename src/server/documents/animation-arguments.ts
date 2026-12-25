/**
 * What the calls of an animation's script take. A script can pass anything, so each argument and
 * option is read by its kind, or refused with a message for the author.
 */
import type { Vec } from "../../figure/curve.ts";
import { eases, recordingLimits, sides as sideWords, tones } from "../../figure/recording.ts";

/** The script passed something that a call cannot use. The message is for its author. */
export class ScriptError extends Error {}

/** Whether a text with spaces is one target, such as a line of code named by its text. */
type IsOne = (target: string) => boolean;

/** Reads the value of an option, or returns undefined when it is not `wants`. */
export interface Kind<T> {
  wants: string;
  read: (value: unknown, isOne: IsOne) => T | undefined;
}

export const kind = <T>(
  wants: string,
  read: (value: unknown, isOne: IsOne) => T | undefined,
): Kind<T> => ({ wants, read });
export const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Math.abs(value) <= 10_000;
const isPair = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every(isNumber);
/** The id of a thing: a string, or what a call returned. */
const idOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : asText((value as { thing?: unknown } | null)?.thing);
export const asText = (value: unknown) => (typeof value === "string" ? value : undefined);

export const units = kind("a number", (value) => (isNumber(value) ? value : undefined));
export const seconds = kind("a time in seconds", (value) =>
  isNumber(value) && value >= 0 && value <= 600 ? value : undefined,
);
export const share = kind("a number from 0 to 1", (value) =>
  isNumber(value) && value >= 0 && value <= 1 ? value : undefined,
);
export const flag = kind("true or false", (value) =>
  typeof value === "boolean" ? value : undefined,
);
export const label = kind(`a text of up to ${recordingLimits.text} characters`, (value) => {
  const written = typeof value === "number" ? String(value) : asText(value);
  return written !== undefined && written.length <= recordingLimits.text ? written : undefined;
});
export const id = kind("an id", (value, isOne) => label.read(value, isOne) || undefined);
export const size = kind("a number from 0", (value) =>
  isNumber(value) && value >= 0 ? value : undefined,
);
export const sides = kind("[width, height]", (value) =>
  isPair(value) && value[0] >= 0 && value[1] >= 0 ? value : undefined,
);
export const target = kind("an id, or what a call returned", idOf);
export const readPoint = (value: unknown): Vec | undefined => {
  if (isPair(value)) return { x: value[0], y: value[1] };
  const { x, y } = Object(value) as Partial<Vec>;
  return isNumber(x) && isNumber(y) ? { x, y } : undefined;
};
/** What a line of `connect` ends at. */
export const lineEnd = kind(
  "an id, [x, y], or {x, y}",
  (value): string | Vec | undefined => readPoint(value) ?? idOf(value),
);
const point = kind(
  "[x, y] or {x, y}, with `on`, `above`, `below`, `leftOf`, or `rightOf` for a place at a thing",
  readPoint,
);
export const count = kind("a whole number from 1 to 100", (value) =>
  Number.isInteger(value) && isNumber(value) && value >= 1 && value <= 100 ? value : undefined,
);
export const index = kind("a whole number from 0", (value) =>
  Number.isInteger(value) && isNumber(value) && value >= 0 ? value : undefined,
);
export const targets = kind("ids", (value, isOne) => {
  const all = [value].flat().map((one) => {
    if (typeof one !== "string") return [idOf(one)];
    const whole = one.trim();
    return isOne(whole) ? [whole] : whole.split(/\s+/);
  });
  const ids = all.flat().filter((one) => one !== "");
  return ids.every((one) => one !== undefined) ? (ids as string[]) : undefined;
});
export const oneOf = <T extends string>(what: string, words: readonly T[]): Kind<T> =>
  kind(`${what}: ${words.join(", ")}`, (value) => words.find((word) => word === value));
export const color = oneOf("a tone", tones);
export const side = oneOf("a side", sideWords);
export const degrees = kind("a number of degrees", (value) =>
  isNumber(value) ? value : undefined,
);
export const scale = kind("a number from 0 to 10", (value) =>
  isNumber(value) && value >= 0 && value <= 10 ? value : undefined,
);
export const colorOrPlain = oneOf("a tone", ["plain", ...tones]);
/** How long a change takes: one of the two. */
export const timing = { duration: seconds, speed: oneOf("a speed", ["slow", "fast"]) };
const SPEEDS = { slow: 2, fast: 0.5 };
/** The seconds that a call takes which usually takes `usual`. */
export function lasting({ duration, speed }: Read<typeof timing>, usual: number): number {
  if (duration !== undefined && speed)
    throw new ScriptError("A call takes `speed` or `duration`, not both.");
  return duration ?? usual * (speed ? SPEEDS[speed] : 1);
}
export const ease = oneOf("an ease", eases);

export type Read<Kinds> = { [Key in keyof Kinds]?: Kinds[Key] extends Kind<infer T> ? T : never };

/** Options that no call takes, and what to write instead. */
const GONE: Record<string, string> = {
  start: "Calls play in order. Put those that start at the same time in `together(() => { ... })`.",
  stop: "Write `lost`.",
};

/** The arguments of one call. */
export class Arguments {
  /** The call they are of. */
  readonly name: string;
  private readonly values: readonly unknown[];
  private readonly warnings: Set<string>;
  private readonly isOne: IsOne;

  constructor(name: string, values: readonly unknown[], warnings: Set<string>, isOne: IsOne) {
    this.name = name;
    this.values = values;
    this.warnings = warnings;
    this.isOne = isOne;
  }

  /** `value` read as a `kind`, or undefined when it is not one. */
  read = <T>(kind: Kind<T>, value: unknown): T | undefined => kind.read(value, this.isOne);

  /** The argument at `index`, which must be there. */
  get<T>(index: number, what: string, kind: Kind<T>): T {
    const value = this.at(index);
    const found = this.has(index) ? this.read(kind, value) : undefined;
    if (found === undefined)
      throw new ScriptError(`${this.name}() needs ${what}: ${kind.wants}${this.not(value)}.`);
    return found;
  }

  /** The argument at `index` as the script passed it. */
  at = (index: number): unknown => this.values[index];
  has = (index: number): boolean => this.values[index] !== undefined && this.values[index] !== null;

  /**
   * The object of options at `index`, each of its kind. Unknown ones give a warning, and those in
   * `refused` or `GONE` an error with the advice there.
   */
  options<Kinds extends Record<string, Kind<unknown>>>(
    index: number,
    kinds: Kinds,
    refused: Record<string, string> = {},
  ): Read<Kinds> {
    const given = this.values[index] ?? {};
    if (typeof given !== "object" || Array.isArray(given))
      throw new ScriptError(`${this.name}() takes its options as { ... }${this.not(given)}.`);
    const found: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(given)) {
      const known = Object.hasOwn(kinds, key) ? kinds[key] : undefined;
      const advice = [refused, GONE].find((all) => Object.hasOwn(all, key))?.[key];
      if (!known && advice) throw new ScriptError(`${this.name}() takes no \`${key}\`. ${advice}`);
      if (!known) {
        const names = Object.keys(kinds).join(", ");
        this.warnings.add(
          `${this.name}() has no option \`${key.slice(0, 40)}\`. It takes ${names}.`,
        );
        continue;
      }
      const read = this.read(known, value);
      if (read === undefined)
        throw new ScriptError(
          `${this.name}() needs \`${key}\` to be ${known.wants}${this.not(value)}.`,
        );
      found[key] = read;
    }
    return found as Read<Kinds>;
  }

  warn(message: string) {
    this.warnings.add(message);
  }

  private not(value: unknown): string {
    if (value === undefined) return "";
    const shown = JSON.stringify(value);
    return `, not ${shown.length > 60 ? `${shown.slice(0, 60)}...` : shown}`;
  }
}

// ---- Where things go

const sideKeys = ["above", "below", "leftOf", "rightOf"] as const;
const placeKeys = [...sideKeys, "on", "in", "at"] as const;

/** The options that say where a thing goes. A call takes one of them. */
export const placing = {
  above: target,
  below: target,
  leftOf: target,
  rightOf: target,
  on: target,
  at: point,
  gap: units,
  along: share,
};

/** One place on the stage. `side` and `on` count from a thing, or from a point on an edge. */
export type Placement =
  | { side: (typeof sideKeys)[number]; of: string; gap?: number; along?: number }
  | { on: string; along?: number }
  | { in: string }
  | { at: Vec };

/** The place that `options` name, or undefined for none; fails for more than one. */
export function placementOf(
  name: string,
  options: Read<typeof placing> & { in?: string },
): Placement | undefined {
  const keys = placeKeys.filter((key) => options[key] !== undefined);
  if (keys.length > 1)
    throw new ScriptError(`${name}() takes one place, not both \`${keys[0]}\` and \`${keys[1]}\`.`);
  const { gap, along, on, in: container, at } = options;
  const more = { ...(along !== undefined && { along }) };
  if (at) return { at };
  if (on) return { on, ...more };
  if (container) return { in: container };
  const side = sideKeys.find((key) => options[key] !== undefined);
  if (!side) return undefined;
  return { side, of: options[side] as string, ...(gap !== undefined && { gap }), ...more };
}
