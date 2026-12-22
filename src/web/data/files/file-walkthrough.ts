/** A reply's file walkthrough: a numbered list that steps the file viewer from one line link to the next. */
import {
  type CodeRange,
  type FileMark,
  type FileTarget,
  type MarkKind,
  parseFileLinkHref,
  parseMarkKind,
  sameFile,
  targetRange,
} from "../../../shared/file-links.ts";

/** A link in a step, as the reply writes it. */
export interface StepLink {
  href: string;
  title?: string;
}

/** A place a walkthrough stops at: one link to lines in a file, with every stop's mark in that file. */
export interface WalkthroughStop {
  /** The list item it is in, 0-based. */
  item: number;
  /** The link as the reply writes it. */
  href: string;
  target: FileTarget;
  range: CodeRange;
  /** The kind its link title names, such as `"bug"`. */
  kind?: MarkKind;
}

/**
 * Every link to lines in a file in a numbered list, in reading order, with `links` holding each
 * item's links. Each stop's mark carries its item's number as the list shows it, counting from
 * `start` (default 1), so the stops of one item share a number and items without one leave gaps.
 */
export function walkthroughStops(
  links: readonly (readonly StepLink[])[],
  start = 1,
): WalkthroughStop[] {
  const stops = links.flatMap((itemLinks, item) =>
    itemLinks.flatMap((link) => {
      const target = parseFileLinkHref(link.href);
      const range = target && targetRange(target);
      if (!target || !range) return [];
      const kind = parseMarkKind(link.title);
      return [{ item, href: link.href, target, range, ...(kind ? { kind } : {}) }];
    }),
  );
  const marks = stops.map((stop) => ({
    target: stop.target,
    mark: {
      number: start + stop.item,
      ...stop.range,
      ...(stop.kind ? { kind: stop.kind } : {}),
    } satisfies FileMark,
  }));
  return stops.map((stop) => ({
    ...stop,
    target: {
      ...stop.target,
      marks: marks.filter((m) => sameFile(m.target, stop.target)).map((m) => m.mark),
    },
  }));
}

/** Whether a numbered list with these links per item is a walkthrough: two or more of its items link to lines in a file. */
export function isWalkthrough(links: readonly (readonly StepLink[])[]): boolean {
  return new Set(walkthroughStops(links).map((stop) => stop.item)).size >= 2;
}

/** The walkthrough at its current stop, as the file viewer shows and steps it. */
export interface FileWalkthrough {
  /** The list that owns it. */
  owner: string;
  stops: readonly WalkthroughStop[];
  /** Index into `stops`. */
  stop: number;
  /** Go to stop `stop`, or end the walkthrough with `undefined`. */
  go: (stop: number | undefined) => void;
}

type Listener = () => void;

let current: FileWalkthrough | null = null;
const listeners = new Set<Listener>();

function publish(next: FileWalkthrough | null) {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** The active walkthrough, at most one at a time; `null` for none. */
export const activeWalkthrough = {
  get: (): FileWalkthrough | null => current,
  set: (walkthrough: FileWalkthrough) => publish(walkthrough),
  /** End the walkthrough of `owner`, leaving another owner's alone. */
  end(owner: string) {
    if (current?.owner === owner) publish(null);
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
