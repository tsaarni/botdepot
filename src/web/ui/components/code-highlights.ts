/**
 * Draws exact characters in a source view with CSS Custom Highlights, leaving the highlighted
 * tokens untouched: walkthrough marks underlined by kind, the reader's selection, and an opened
 * place that no mark draws.
 */

import { theme } from "../../base/style/theme.stylex.ts";
import type { CodeRange, MarkKind } from "../../data/files/file-links.ts";
import { markColor } from "./mark-kinds.ts";

/** How characters are drawn: a mark of a kind (solid while `active`), the selection, or a place. */
export type HighlightStyle =
  | { kind: MarkKind | undefined; active: boolean }
  | "selection"
  | "place";

const KINDS: readonly (MarkKind | "plain")[] = ["plain", "bug", "question", "suggestion", "nit"];
const LINES: Record<MarkKind | "plain", string> = {
  plain: "solid",
  bug: "wavy",
  question: "solid",
  suggestion: "solid",
  nit: "dotted",
};

function highlightName(style: HighlightStyle): string {
  if (typeof style === "string") return `botdepot-code-${style}`;
  return `botdepot-mark-${style.kind ?? "plain"}${style.active ? "-active" : ""}`;
}

const STYLE_ID = "botdepot-code-highlights";

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const rules = [
    `::highlight(${highlightName("selection")}) { background-color: color-mix(in srgb, ${theme.accent} 35%, transparent); }`,
    `::highlight(${highlightName("place")}) { background-color: color-mix(in srgb, ${theme.accent} 16%, transparent); text-decoration: underline solid ${theme.accent}; text-decoration-thickness: 2px; }`,
    ...KINDS.flatMap((kind) => {
      const color = markColor(kind === "plain" ? undefined : kind);
      const line = `text-decoration: underline ${LINES[kind]}`;
      const name = (active: boolean) =>
        highlightName({ kind: kind === "plain" ? undefined : kind, active });
      return [
        `::highlight(${name(false)}) { ${line} color-mix(in srgb, ${color} 70%, transparent); text-decoration-thickness: 2px; }`,
        `::highlight(${name(true)}) { ${line} ${color}; text-decoration-thickness: 2px; background-color: color-mix(in srgb, ${color} 16%, transparent); }`,
      ];
    }),
  ];
  const el = document.createElement("style");
  el.id = STYLE_ID;
  el.textContent = rules.join("\n");
  document.head.appendChild(el);
}

/** The text node and offset at 0-based `column` in the code of row `line`, clamped to the line. */
function pointAt(
  root: Element,
  line: number,
  column: number,
): { node: Text; offset: number } | null {
  const code = root.querySelector(`[data-line="${line}"] [data-line-code]`);
  if (!code) return null;
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let remaining = column;
  let last: Text | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const length = node.data.length;
    if (remaining <= length) return { node, offset: remaining };
    remaining -= length;
    last = node;
  }
  return last ? { node: last, offset: last.data.length } : null;
}

/** A DOM range over the characters of `range` in rows marked `data-line`, or null without columns. */
function columnRange(root: Element, range: CodeRange): Range | null {
  if (range.startColumn === undefined || range.endColumn === undefined) return null;
  const start = pointAt(root, range.startLine, range.startColumn - 1);
  const end = pointAt(root, range.endLine, range.endColumn);
  if (!start || !end) return null;
  const dom = document.createRange();
  dom.setStart(start.node, start.offset);
  dom.setEnd(end.node, end.offset);
  return dom.collapsed ? null : dom;
}

/**
 * Draw the characters of each range inside `root`, whose rows are marked `data-line`, in its
 * style; ranges without columns are skipped. Returns a cleanup that removes them. Does nothing
 * where the browser lacks CSS Custom Highlights.
 */
export function paintCodeHighlights(
  root: Element,
  items: readonly { range: CodeRange; style: HighlightStyle }[],
): () => void {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
    return () => {};
  }
  const groups = new Map<string, Range[]>();
  for (const { range, style } of items) {
    const dom = columnRange(root, range);
    if (!dom) continue;
    const name = highlightName(style);
    groups.set(name, [...(groups.get(name) ?? []), dom]);
  }
  if (!groups.size) return () => {};
  ensureStyles();
  for (const [name, ranges] of groups) CSS.highlights.set(name, new Highlight(...ranges));
  return () => {
    for (const name of groups.keys()) CSS.highlights.delete(name);
  };
}
