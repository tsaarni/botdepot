/** Shell-style prompt recall in the composer: how ↑/↓ step through the session's sent prompts. */

/** Where the composer is in the history: an index into it, or `null` for the user's own draft. */
export type HistoryCursor = number | null;

/**
 * The position one step older (`-1`, ↑) or newer (`1`, ↓) than `cursor` in a history of `length`
 * entries, or `undefined` when there is nowhere to go. Stepping newer past the newest entry returns
 * `null`, back to the user's draft. A cursor past the end, as after a server restart sent a shorter
 * history, counts as just past the newest entry.
 */
export function stepHistory(
  length: number,
  cursor: HistoryCursor,
  step: -1 | 1,
): HistoryCursor | undefined {
  if (cursor === null) return step === -1 && length > 0 ? length - 1 : undefined;
  const at = Math.min(cursor, length);
  if (step === -1) return at > 0 ? at - 1 : undefined;
  return at < length - 1 ? at + 1 : null;
}

/** Whether the caret at `caret` is on the text's first line, where ↑ leaves the text. */
export function caretOnFirstLine(text: string, caret: number): boolean {
  return !text.slice(0, caret).includes("\n");
}

/** Whether the caret at `caret` is on the text's last line, where ↓ leaves the text. */
export function caretOnLastLine(text: string, caret: number): boolean {
  return !text.slice(caret).includes("\n");
}
