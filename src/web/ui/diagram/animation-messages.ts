/**
 * What an animation's frame may tell the page. The frame runs a script from a document, so every
 * message is checked here, and its texts are shown only as text.
 */

/** A choice the script offers, drawn as buttons by the page. */
export interface AnimationOption {
  name: string;
  values: string[];
  value: string;
}

export type FrameMessage =
  /** The frame has loaded and waits for its scene. */
  | { type: "hello" }
  /** The script ran: the text of each step, and the options. */
  | { type: "ready"; steps: string[]; options: AnimationOption[] }
  /** The step shown, 0 for the start. */
  | { type: "at"; step: number }
  /** The script failed, on `line` of its fence when known. */
  | { type: "error"; message: string; line?: number };

const LIMITS = { steps: 100, options: 6, values: 12, text: 2000 };

const isText = (x: unknown): x is string => typeof x === "string" && x.length <= LIMITS.text;
const isTexts = (x: unknown, most: number): x is string[] =>
  Array.isArray(x) && x.length <= most && x.every(isText);
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

function isOption(x: unknown): x is AnimationOption {
  const o = (x ?? {}) as Partial<AnimationOption>;
  return isText(o.name) && isText(o.value) && isTexts(o.values, LIMITS.values);
}

/** `data` as a message, or undefined when it is not one. */
export function parseFrameMessage(data: unknown): FrameMessage | undefined {
  const m = (data ?? {}) as Record<string, unknown>;
  if (m.type === "hello") return { type: "hello" };
  if (m.type === "at" && isCount(m.step)) return { type: "at", step: m.step };
  if (m.type === "error" && typeof m.message === "string") {
    const message = m.message.slice(0, LIMITS.text);
    return { type: "error", message, ...(isCount(m.line) ? { line: m.line } : {}) };
  }
  if (
    m.type === "ready" &&
    isTexts(m.steps, LIMITS.steps) &&
    Array.isArray(m.options) &&
    m.options.length <= LIMITS.options &&
    m.options.every(isOption)
  )
    return { type: "ready", steps: m.steps, options: m.options };
  return undefined;
}
