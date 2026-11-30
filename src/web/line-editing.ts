/**
 * Readline-style line editing for text fields: which key runs which command, and what each command
 * does to the text and caret. Pure, so the browser side only applies the result.
 */

/** A line-editing command, named after what it does. */
export type LineCommand =
  | "lineStart"
  | "lineEnd"
  | "charBack"
  | "charForward"
  | "wordBack"
  | "wordForward"
  | "deleteCharForward"
  | "deleteCharBack"
  | "killLineEnd"
  | "killLineStart"
  | "killWordBack"
  | "killWordForward"
  | "yank"
  | "transpose";

/** The parts of a keyboard event the keymap reads. */
export interface KeyChord {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const CTRL_KEYS: Record<string, LineCommand> = {
  a: "lineStart",
  e: "lineEnd",
  b: "charBack",
  f: "charForward",
  d: "deleteCharForward",
  h: "deleteCharBack",
  k: "killLineEnd",
  u: "killLineStart",
  w: "killWordBack",
  y: "yank",
  t: "transpose",
};

/** Alt chords by physical key, since Alt changes the typed character on many layouts. */
const ALT_CODES: Record<string, LineCommand> = {
  KeyB: "wordBack",
  KeyF: "wordForward",
  KeyD: "killWordForward",
};

/**
 * The command for a key, or `undefined` to leave the key alone. On Apple platforms Option types
 * characters (Option-B is `∫`), so only Option-Backspace is a command there.
 */
export function lineCommand(chord: KeyChord, apple: boolean): LineCommand | undefined {
  if (chord.metaKey || chord.shiftKey) return undefined;
  if (chord.ctrlKey && !chord.altKey) return CTRL_KEYS[chord.key.toLowerCase()];
  if (chord.altKey && !chord.ctrlKey) {
    if (chord.key === "Backspace") return "killWordBack";
    if (!apple) return ALT_CODES[chord.code];
  }
  return undefined;
}

/** Replace `text.slice(start, end)` with `insert`. */
export interface TextEdit {
  start: number;
  end: number;
  insert: string;
}

/** What a command does: an optional edit, the caret after it, and text it moved to the kill buffer. */
export interface LineResult {
  edit?: TextEdit;
  caret: number;
  killed?: string;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

function lineStartOf(text: string, caret: number): number {
  return text.lastIndexOf("\n", caret - 1) + 1;
}

function lineEndOf(text: string, caret: number): number {
  const end = text.indexOf("\n", caret);
  return end < 0 ? text.length : end;
}

/** The start of the word before `caret`, skipping the non-word characters right before it. */
export function wordStartBefore(text: string, caret: number): number {
  let i = caret;
  while (i > 0 && !WORD_CHAR.test(text[i - 1])) i -= 1;
  while (i > 0 && WORD_CHAR.test(text[i - 1])) i -= 1;
  return i;
}

/** The end of the word after `caret`, skipping the non-word characters right after it. */
export function wordEndAfter(text: string, caret: number): number {
  let i = caret;
  while (i < text.length && !WORD_CHAR.test(text[i])) i += 1;
  while (i < text.length && WORD_CHAR.test(text[i])) i += 1;
  return i;
}

function kill(text: string, start: number, end: number): LineResult {
  if (start >= end) return { caret: start };
  return { edit: { start, end, insert: "" }, caret: start, killed: text.slice(start, end) };
}

/**
 * Run `command` on `text` with the selection `[selStart, selEnd]`. Deleting a character removes a
 * non-empty selection instead; the other commands work from the selection's end.
 */
export function applyLineCommand(
  command: LineCommand,
  text: string,
  selStart: number,
  selEnd: number,
  killBuffer: string,
): LineResult {
  const caret = selEnd;
  const hasSelection = selStart !== selEnd;
  switch (command) {
    case "lineStart":
      return { caret: lineStartOf(text, caret) };
    case "lineEnd":
      return { caret: lineEndOf(text, caret) };
    case "charBack":
      return { caret: Math.max(0, caret - 1) };
    case "charForward":
      return { caret: Math.min(text.length, caret + 1) };
    case "wordBack":
      return { caret: wordStartBefore(text, caret) };
    case "wordForward":
      return { caret: wordEndAfter(text, caret) };
    case "deleteCharForward":
      if (hasSelection)
        return { edit: { start: selStart, end: selEnd, insert: "" }, caret: selStart };
      if (caret >= text.length) return { caret };
      return { edit: { start: caret, end: caret + 1, insert: "" }, caret };
    case "deleteCharBack":
      if (hasSelection)
        return { edit: { start: selStart, end: selEnd, insert: "" }, caret: selStart };
      if (caret === 0) return { caret };
      return { edit: { start: caret - 1, end: caret, insert: "" }, caret: caret - 1 };
    case "killLineEnd": {
      const end = lineEndOf(text, caret);
      // At the end of a line, kill the line break, as Emacs does.
      return kill(text, caret, end === caret && end < text.length ? end + 1 : end);
    }
    case "killLineStart":
      return kill(text, lineStartOf(text, caret), caret);
    case "killWordBack":
      return kill(text, wordStartBefore(text, caret), caret);
    case "killWordForward":
      return kill(text, caret, wordEndAfter(text, caret));
    case "yank":
      if (!killBuffer) return { caret };
      return {
        edit: { start: selStart, end: selEnd, insert: killBuffer },
        caret: selStart + killBuffer.length,
      };
    case "transpose": {
      // Swap the characters around the caret, or the two before it at the end of a line.
      const atLineEnd = caret === lineEndOf(text, caret);
      const right = atLineEnd ? caret - 1 : caret;
      const left = right - 1;
      if (left < lineStartOf(text, caret) || right >= text.length) return { caret };
      return {
        edit: { start: left, end: right + 1, insert: text[right] + text[left] },
        caret: right + 1,
      };
    }
  }
}
