/** A reply's `<Steps>` walkthrough that drives the file viewer, and the place each step shows. */
import type { ReactNode } from "react";
import {
  type CodeRange,
  type FileMark,
  type FileTarget,
  type MarkKind,
  parseFileLinkHref,
  parseMarkKind,
  targetRange,
} from "./file-links.ts";

/** A link in a step, as the reply writes it. */
export interface StepLink {
  href: string;
  title?: string;
}

/** Where the file viewer goes for a step: the place of its link, with the steps' marks in that file. */
export interface StepPlace {
  target: FileTarget;
  /** The link's lines or characters; unset for a link to a whole file. */
  range?: CodeRange;
  /** The kind its link title names, such as `"bug"`. */
  kind?: MarkKind;
}

/**
 * The place each step shows: its first file link, or `null` when it links to no file. Every
 * step's place with lines becomes a mark numbered by its step, so the file viewer shows the
 * walkthrough's other places in the same file.
 */
export function stepPlaces(steps: readonly (readonly StepLink[])[]): (StepPlace | null)[] {
  const firsts = steps.map((links) => {
    for (const link of links) {
      const target = parseFileLinkHref(link.href);
      if (target) return { target, range: targetRange(target), kind: parseMarkKind(link.title) };
    }
    return null;
  });
  const marks = firsts.flatMap((first, i): (FileMark & { path: string })[] =>
    first?.range
      ? [
          {
            number: i + 1,
            path: first.target.path,
            ...first.range,
            ...(first.kind ? { kind: first.kind } : {}),
          },
        ]
      : [],
  );
  return firsts.map((first) => {
    if (!first) return null;
    const fileMarks = marks
      .filter((m) => m.path === first.target.path)
      .map(({ path: _path, ...mark }) => mark);
    return {
      target: fileMarks.length ? { ...first.target, marks: fileMarks } : first.target,
      ...(first.range ? { range: first.range } : {}),
      ...(first.kind ? { kind: first.kind } : {}),
    };
  });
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
