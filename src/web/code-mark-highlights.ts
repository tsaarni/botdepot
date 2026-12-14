/**
 * Underlines the exact characters of code marks in a source view with CSS Custom Highlights,
 * leaving the highlighted tokens untouched.
 */
import { markColor } from "./components/code-mark-badge.tsx";
import type { CodeRange, FileMark, MarkKind } from "./file-links.ts";

type Style = MarkKind | "plain";

const STYLES: readonly Style[] = ["plain", "bug", "question", "suggestion", "nit"];

const highlightName = (style: Style, active: boolean) =>
  `botdepot-mark-${style}${active ? "-active" : ""}`;

const lines: Record<Style, string> = {
  plain: "solid",
  bug: "wavy",
  question: "solid",
  suggestion: "solid",
  nit: "dotted",
};

const STYLE_ID = "botdepot-code-mark-highlights";

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const rules = STYLES.flatMap((style) => {
    const color = markColor(style === "plain" ? undefined : style);
    const decoration = `underline ${lines[style]}`;
    return [
      `::highlight(${highlightName(style, false)}) { text-decoration: ${decoration} color-mix(in srgb, ${color} 70%, transparent); text-decoration-thickness: 2px; }`,
      `::highlight(${highlightName(style, true)}) { text-decoration: ${decoration} ${color}; text-decoration-thickness: 2px; background-color: color-mix(in srgb, ${color} 16%, transparent); }`,
    ];
  });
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
export function columnRange(root: Element, range: CodeRange): Range | null {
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
 * Underline the characters of every mark with columns inside `root`, solid for the active ones,
 * styled by kind. Returns a cleanup that removes them. Does nothing where the browser lacks
 * CSS Custom Highlights.
 */
export function paintCodeMarks(
  root: Element,
  marks: readonly FileMark[],
  isActive: (mark: FileMark) => boolean,
): () => void {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
    return () => {};
  }
  ensureStyles();
  const groups = new Map<string, Range[]>();
  for (const mark of marks) {
    const range = columnRange(root, mark);
    if (!range) continue;
    const name = highlightName(mark.kind ?? "plain", isActive(mark));
    groups.set(name, [...(groups.get(name) ?? []), range]);
  }
  for (const [name, ranges] of groups) CSS.highlights.set(name, new Highlight(...ranges));
  return () => {
    for (const name of groups.keys()) CSS.highlights.delete(name);
  };
}
