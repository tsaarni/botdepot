/** One line of highlighted code: its tokens, and how an added or removed line looks in a diff. */
import * as stylex from "@stylexjs/stylex";
import type { CSSProperties } from "react";
import type { HighlightToken } from "../../../protocol/rest-api.ts";
import { theme } from "../../base/style/theme.stylex.ts";

type Change = "add" | "remove";

const hasKeptText = (tokens: HighlightToken[]) => tokens.some((tok) => tok.kept);

/**
 * The line's tokens in their syntax colors. In a line where only a part changed, by `change`, the
 * changed text stands out from the faded rest.
 */
export function renderTokens(tokens: HighlightToken[], change?: Change) {
  if (tokens.length === 0) return "\u00A0";
  const partly = change && hasKeptText(tokens);
  let offset = 0;
  return tokens.map((tok) => {
    const start = offset;
    offset += tok.content.length;
    const cssVars: Record<string, string> = {};
    if (tok.dark) cssVars["--sd"] = tok.dark;
    if (tok.light) cssVars["--sl"] = tok.light;
    const style: CSSProperties = cssVars;
    if (tok.fontStyle && tok.fontStyle & 1) style.fontStyle = "italic";
    if (tok.fontStyle && tok.fontStyle & 2) style.fontWeight = 600;
    const { className } = stylex.props(
      partly && (tok.kept ? styles.kept : change === "add" ? styles.addedText : styles.removedText),
    );
    return (
      <span key={start} data-shiki-token="" className={className} style={style}>
        {tok.content}
      </span>
    );
  });
}

/** The background of an added or removed line: pale when a part of it is kept, else strong. */
export function lineTint(tokens: HighlightToken[], change?: Change) {
  if (!change) return undefined;
  if (hasKeptText(tokens)) return change === "add" ? styles.partlyAdded : styles.partlyRemoved;
  return change === "add" ? styles.added : styles.removed;
}

// The text tints lie over the pale line tints, and together look like the strong ones.
const styles = stylex.create({
  added: {
    backgroundColor: `color-mix(in srgb, ${theme.success} 24%, transparent)`,
  },
  removed: {
    backgroundColor: `color-mix(in srgb, ${theme.error} 24%, transparent)`,
  },
  partlyAdded: {
    backgroundColor: `color-mix(in srgb, ${theme.success} 10%, transparent)`,
  },
  partlyRemoved: {
    backgroundColor: `color-mix(in srgb, ${theme.error} 10%, transparent)`,
  },
  addedText: {
    backgroundColor: `color-mix(in srgb, ${theme.success} 16%, transparent)`,
  },
  removedText: {
    backgroundColor: `color-mix(in srgb, ${theme.error} 16%, transparent)`,
  },
  kept: {
    opacity: 0.75,
  },
});
