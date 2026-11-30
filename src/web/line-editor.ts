/**
 * `handleLineEditingKey`: run readline-style line editing on a text field's key press, while the
 * server's `ui.lineEditing` setting is `readline`.
 */
import type { KeyboardEvent } from "react";
import type { LineEditing } from "../protocol/ws-ui.ts";
import { applyLineCommand, lineCommand } from "./line-editing.ts";
import { replaceText } from "./text-field-edit.ts";

/** Apple platforms, where Option types characters and so is not a word-command modifier. */
const APPLE = /Mac|iPhone|iPad/.test(navigator.platform);

/** Text the last kill command removed; one buffer for every field, as readline has one per process. */
let killBuffer = "";

let mode: LineEditing = "readline";

/** Follow the server's `ui.lineEditing` setting; `browser` leaves every key to the browser. */
export function setLineEditing(next: LineEditing) {
  mode = next;
}

/** Run the line-editing command for the key, if any; returns whether it handled the key. */
export function handleLineEditingKey(
  e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>,
): boolean {
  if (mode !== "readline" || e.nativeEvent.isComposing) return false;
  const command = lineCommand(e, APPLE);
  if (!command) return false;
  e.preventDefault();
  const el = e.currentTarget;
  const result = applyLineCommand(
    command,
    el.value,
    el.selectionStart ?? 0,
    el.selectionEnd ?? 0,
    killBuffer,
  );
  if (result.killed !== undefined) killBuffer = result.killed;
  if (result.edit) {
    replaceText(el, result.edit.start, result.edit.end, result.edit.insert, result.caret);
  } else {
    el.setSelectionRange(result.caret, result.caret);
  }
  return true;
}
