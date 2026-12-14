/** A reply's numbered-list walkthrough that steps the file viewer from one line link to the next. */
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
 * item's links. Each stop's mark is numbered by its item, so the stops of one item share a number.
 */
export function walkthroughStops(links: readonly (readonly StepLink[])[]): WalkthroughStop[] {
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
    path: stop.target.path,
    mark: {
      number: stop.item + 1,
      ...stop.range,
      ...(stop.kind ? { kind: stop.kind } : {}),
    } satisfies FileMark,
  }));
  return stops.map((stop) => ({
    ...stop,
    target: {
      ...stop.target,
      marks: marks.filter((m) => m.path === stop.target.path).map((m) => m.mark),
    },
  }));
}

/** Whether a numbered list with these links per item is a walkthrough: two or more items, each linking to lines in a file. */
export function isWalkthrough(links: readonly (readonly StepLink[])[]): boolean {
  if (links.length < 2) return false;
  const items = new Set(walkthroughStops(links).map((stop) => stop.item));
  return items.size === links.length;
}

/** The walkthrough at its current stop, as the file viewer shows and steps it. */
export interface CodeWalkthrough {
  /** The list that owns it. */
  owner: string;
  stops: readonly WalkthroughStop[];
  /** Index into `stops`. */
  stop: number;
  /** Go to stop `stop`, or end the walkthrough with `undefined`. */
  go: (stop: number | undefined) => void;
}

type Listener = () => void;

let current: CodeWalkthrough | null = null;
const listeners = new Set<Listener>();

function publish(next: CodeWalkthrough | null) {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

/** The active walkthrough, at most one at a time; `null` for none. */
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
