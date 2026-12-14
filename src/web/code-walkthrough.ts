/** A reply's `<Steps>` walkthrough that drives the file viewer, and the place each step shows. */
import type { ReactNode } from "react";
import type { CodeMark } from "./code-links.ts";
import {
  type CodeRange,
  type FileTarget,
  type MarkKind,
  parseFileLinkHref,
  sameCodeRange,
  targetRange,
} from "./file-links.ts";

/** Where the file viewer goes for a step: the place of its link, with the reply's marks in that file. */
export interface StepPlace {
  target: FileTarget;
  /** The link's lines or characters; unset for a link to a whole file. */
  range?: CodeRange;
  /** The kind of the link's mark, if it has one. */
  kind?: MarkKind;
}

/**
 * The place a step shows: its first file link among `hrefs`, given the reply's numbered code
 * links `marks`; `null` when the step links to no file.
 */
export function stepPlace(hrefs: readonly string[], marks: readonly CodeMark[]): StepPlace | null {
  const target = hrefs.map(parseFileLinkHref).find((t) => t !== null);
  if (!target) return null;
  const range = targetRange(target);
  const fileMarks = marks
    .filter((m) => m.path === target.path)
    .map(({ path: _path, ...mark }) => mark);
  const kind = range && fileMarks.find((m) => sameCodeRange(m, range))?.kind;
  return {
    target: fileMarks.length ? { ...target, marks: fileMarks } : target,
    ...(range ? { range } : {}),
    ...(kind ? { kind } : {}),
  };
}

/** The walkthrough on its active step, as the file viewer shows and steps it. */
export interface CodeWalkthrough {
  /** The `<Steps>` block that owns it. */
  owner: string;
  /** 0-based. */
  step: number;
  count: number;
  /** The step's text, as the reply renders it. */
  content: ReactNode;
  /** The place the step shows; unset when the step links to no file. */
  place?: StepPlace;
  /** Go to step `step`, or end the walkthrough with `undefined`. */
  go: (step: number | undefined) => void;
}

type Listener = () => void;

let current: CodeWalkthrough | null = null;
const listeners = new Set<Listener>();

function publish(next: CodeWalkthrough | null) {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** The walkthrough on an active step, at most one at a time; `null` for none. */
export const activeWalkthrough = {
  get: (): CodeWalkthrough | null => current,
  set: (walkthrough: CodeWalkthrough) => publish(walkthrough),
  /** End the walkthrough of `owner`, leaving another owner's alone. */
  end(owner: string) {
    if (current?.owner === owner) publish(null);
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
