/**
 * Tints exact characters in a source view with CSS Custom Highlights: the reader's selection, and
 * an opened place that no numbered mark draws.
 */
import { columnRange } from "./code-mark-highlights.ts";
import type { CodeRange } from "./file-links.ts";
import { theme } from "./style/theme.stylex.ts";

/** `selection` for characters the reader selected; `place` for characters a link or quote opened. */
export type CodeTint = "selection" | "place";

const STYLE_ID = "botdepot-code-tints";

const highlightName = (tint: CodeTint) => `botdepot-code-${tint}`;

const rules: Record<CodeTint, string> = {
  selection: `background-color: color-mix(in srgb, ${theme.accent} 35%, transparent);`,
  place: `background-color: color-mix(in srgb, ${theme.accent} 16%, transparent); text-decoration: underline solid ${theme.accent}; text-decoration-thickness: 2px;`,
};

/**
 * Tint the characters of `ranges` inside `root`, whose rows are marked `data-line`; ranges
 * without columns are skipped. Returns a cleanup that removes the tint. Does nothing where the
 * browser lacks CSS Custom Highlights.
 */
export function paintCodeTint(
  root: Element,
  ranges: readonly CodeRange[],
  tint: CodeTint,
): () => void {
  if (typeof CSS === "undefined" || !("highlights" in CSS) || typeof Highlight === "undefined") {
    return () => {};
  }
  const dom = ranges.flatMap((range) => columnRange(root, range) ?? []);
  if (!dom.length) return () => {};
  if (!document.getElementById(STYLE_ID)) {
    const el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = (Object.keys(rules) as CodeTint[])
      .map((t) => `::highlight(${highlightName(t)}) { ${rules[t]} }`)
      .join("\n");
    document.head.appendChild(el);
  }
  const name = highlightName(tint);
  CSS.highlights.set(name, new Highlight(...dom));
  return () => CSS.highlights.delete(name);
}
