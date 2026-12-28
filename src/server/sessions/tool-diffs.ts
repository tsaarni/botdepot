/** The highlighted diffs of tool calls: agents report the old and new text, the UI gets the changed lines. */
import type { HighlightedDiff } from "../../protocol/rest-api.ts";
import type { ReportedDiff, ToolCallContentItem } from "../../protocol/ws-ui.ts";
import { computeHighlightedDiff } from "../documents/highlight.ts";

type Content = readonly ToolCallContentItem[] | undefined;

/** Kept while the tool call that holds the reported diff is. */
const highlighted = new WeakMap<ReportedDiff, HighlightedDiff>();

function isReported(item: ToolCallContentItem | undefined): item is ReportedDiff {
  return item?.type === "diff" && "newText" in item;
}

/** Whether `content` has a diff that `highlightDiffs` has not done yet. */
export function needsHighlight(content: Content): boolean {
  return (content ?? []).some((item) => isReported(item) && !highlighted.has(item));
}

/** Highlight the diffs in `content` that are not yet; answers those, with their index in `content`. */
export async function highlightDiffs(
  content: Content,
): Promise<{ index: number; diff: HighlightedDiff }[]> {
  const done: { index: number; diff: HighlightedDiff }[] = [];
  for (const [index, item] of (content ?? []).entries()) {
    if (!isReported(item) || highlighted.has(item)) continue;
    const diff = await computeHighlightedDiff(item.path, item.oldText, item.newText);
    highlighted.set(item, diff);
    done.push({ index, diff });
  }
  return done;
}

/** `content` as the UI gets it: diffs without the reported texts, and with `diff` once highlighted. */
export function uiContent(content: readonly ToolCallContentItem[]): ToolCallContentItem[] {
  return content.map((item) => {
    if (!isReported(item)) return item;
    const diff = highlighted.get(item);
    return { type: "diff", path: item.path, ...(diff ? { diff } : {}) };
  });
}

/**
 * `next` with each diff that `prev` has too taken from `prev`, so it stays highlighted when an
 * agent repeats it in an update.
 */
export function keepDiffs<T extends ToolCallContentItem[] | undefined>(next: T, prev: Content): T {
  const known = (prev ?? []).filter(isReported);
  if (!next || known.length === 0) return next;
  return next.map((item) =>
    isReported(item)
      ? (known.find(
          (k) => k.path === item.path && k.oldText === item.oldText && k.newText === item.newText,
        ) ?? item)
      : item,
  ) as T;
}
