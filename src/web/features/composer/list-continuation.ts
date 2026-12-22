/**
 * Automatic continuation and exit for Markdown bullet (`-`, `*`, `+`) and numbered (`1.`, `1)`)
 * lists on Shift+Enter in a plain-text field. Pure, so the composer only applies the edit.
 */
import type { TextEdit } from "../../base/editing/line-editing.ts";

/** An edit and the resulting caret offset. */
export interface ListEdit {
  edit: TextEdit;
  caret: number;
}

const BULLET_RE = /^([ \t]*)([-*+])([ \t]+)/;
const NUMBERED_RE = /^([ \t]*)(\d{1,9})([.)])([ \t]+)/;

/**
 * Compute the list edit for Shift+Enter at `[selStart, selEnd]` in `text`, or `undefined` when the
 * current line is not a list item or the caret lies before or inside its marker.
 */
export function continueList(text: string, selStart: number, selEnd: number): ListEdit | undefined {
  const lineStart = text.lastIndexOf("\n", selStart - 1) + 1;
  const lineEndIndex = text.indexOf("\n", selStart);
  const lineEnd = lineEndIndex < 0 ? text.length : lineEndIndex;
  const line = text.slice(lineStart, lineEnd);

  let markerLength = 0;
  let nextPrefix = "";

  const bullet = BULLET_RE.exec(line);
  if (bullet) {
    markerLength = bullet[0].length;
    nextPrefix = `${bullet[1]}${bullet[2]}${bullet[3]}`;
  } else {
    const numbered = NUMBERED_RE.exec(line);
    if (!numbered) return undefined;
    markerLength = numbered[0].length;
    const nextNumber = Number.parseInt(numbered[2], 10) + 1;
    nextPrefix = `${numbered[1]}${nextNumber}${numbered[3]}${numbered[4]}`;
  }

  if (selStart < lineStart + markerLength) return undefined;

  // An empty list item exits the list by clearing its marker instead of starting another empty one.
  if (line.slice(markerLength).trim() === "" && selEnd <= lineEnd) {
    return {
      edit: { start: lineStart, end: lineEnd, insert: "" },
      caret: lineStart,
    };
  }

  const insert = `\n${nextPrefix}`;
  return {
    edit: { start: selStart, end: selEnd, insert },
    caret: selStart + insert.length,
  };
}
