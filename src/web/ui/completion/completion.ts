/** Pure completion-menu model shared by the composer and the launch form: rows, keys, and the active row. */
import type { AppIconName } from "../../base/controls/app-icon.tsx";

/** One row of a completion menu. */
export interface Candidate {
  /** Unique within the menu. */
  key: string;
  /** The completed text as shown, in monospace. */
  label: string;
  /** Indexes of the characters in `label` that match what the user typed; shown stronger. */
  matched?: readonly number[];
  /** A muted monospace note after the label, such as a command's input hint. */
  hint?: string;
  /** A muted description that fills the rest of the row. */
  detail?: string;
  /** A small bordered tag at the row's end. */
  tag?: string;
  icon?: AppIconName;
  /** A session's agent name, shown by its logo in place of `icon`. */
  agent?: string;
  /** A heading shown above the first row of each group. */
  group?: string;
}

/** What a key does while a completion menu is open. */
export type CompletionAction = "next" | "previous" | "complete" | "accept" | "dismiss";

/** The parts of a keyboard event the menu reads. */
export interface MenuKey {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
}

/** The `MenuKey` of a keyboard event, DOM or React. */
export function menuKey(
  e: Omit<MenuKey, "isComposing"> & { nativeEvent?: { isComposing: boolean } },
): MenuKey {
  return {
    key: e.key,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    metaKey: e.metaKey,
    shiftKey: e.shiftKey,
    isComposing: e.nativeEvent?.isComposing ?? false,
  };
}

/** The menu action for a key, or `undefined` to leave the key to the field. */
export function completionAction(e: MenuKey): CompletionAction | undefined {
  if (e.isComposing || e.altKey || e.metaKey) return undefined;
  if (e.ctrlKey) {
    if (e.shiftKey) return undefined;
    const key = e.key.toLowerCase();
    return key === "n" ? "next" : key === "p" ? "previous" : undefined;
  }
  switch (e.key) {
    case "ArrowDown":
      return e.shiftKey ? undefined : "next";
    case "ArrowUp":
      return e.shiftKey ? undefined : "previous";
    case "Tab":
      return e.shiftKey ? undefined : "complete";
    case "Enter":
      return e.shiftKey ? undefined : "accept";
    case "Escape":
      return "dismiss";
    default:
      return undefined;
  }
}

/** A run of a candidate label, matched or not. */
export interface LabelRun {
  /** Index of the run's first character in the label. */
  start: number;
  text: string;
  matched: boolean;
}

/** Split `label` into runs of matched and unmatched characters. */
export function labelRuns(label: string, matched: readonly number[] = []): LabelRun[] {
  const marks = new Set(matched);
  const runs: LabelRun[] = [];
  for (let i = 0; i < label.length; i++) {
    const isMatched = marks.has(i);
    const last = runs[runs.length - 1];
    if (last && last.matched === isMatched) last.text += label[i];
    else runs.push({ start: i, text: label[i], matched: isMatched });
  }
  return runs;
}
