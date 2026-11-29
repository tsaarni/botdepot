/** Shell-style prompt recall in the composer: the session's sent prompts and how ↑/↓ step through them. */
import type { TimelineItem } from "../protocol/ws-ui.ts";

/**
 * The session's sent prompts, oldest first, without consecutive repeats. Returns `prev` when the
 * list is unchanged, so the composer does not re-render while a reply streams.
 */
export function promptHistory(items: readonly TimelineItem[], prev: readonly string[]): string[] {
  const out: string[] = [];
  for (const item of items) {
    if (item.kind !== "user_message") continue;
    if (out[out.length - 1] !== item.text) out.push(item.text);
  }
  const same = out.length === prev.length && out.every((text, i) => text === prev[i]);
  return same ? (prev as string[]) : out;
}

/** Where the composer is in the history: an index into it, or `null` for the user's own draft. */
export type HistoryCursor = number | null;

/**
 * The position one step older (`-1`, ↑) or newer (`1`, ↓) than `cursor` in a history of `length`
 * entries, or `undefined` when there is nowhere to go. Stepping newer past the newest entry returns
 * `null`, back to the user's draft.
 */
export function stepHistory(
  length: number,
  cursor: HistoryCursor,
  step: -1 | 1,
): HistoryCursor | undefined {
  if (step === -1) {
    if (cursor === null) return length > 0 ? length - 1 : undefined;
    return cursor > 0 ? cursor - 1 : undefined;
  }
  if (cursor === null) return undefined;
  return cursor < length - 1 ? cursor + 1 : null;
}

/** Whether the caret at `caret` is on the text's first line, where ↑ leaves the text. */
export function caretOnFirstLine(text: string, caret: number): boolean {
  return !text.slice(0, caret).includes("\n");
}

/** Whether the caret at `caret` is on the text's last line, where ↓ leaves the text. */
export function caretOnLastLine(text: string, caret: number): boolean {
  return !text.slice(caret).includes("\n");
}
