/** One line of highlighted code: its tokens, and how an added or removed line looks in a diff. */
import * as stylex from "@stylexjs/stylex";
import type { HighlightToken } from "../../../protocol/rest-api.ts";
import { fontWeight, theme } from "../../base/style/theme.stylex.ts";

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
    const fontStyle = tok.fontStyle ?? 0;
    const { className } = stylex.props(
      tok.kind && kinds[tok.kind],
      fontStyle & 1 ? styles.italic : null,
      fontStyle & 2 ? styles.bold : null,
      partly && (tok.kept ? styles.kept : change === "add" ? styles.addedText : styles.removedText),
    );
    return (
      <span key={start} className={className}>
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

/** The color of each kind of code. */
const kinds = stylex.create({
  text: { color: theme.codeText },
  comment: { color: theme.codeComment },
  keyword: { color: theme.codeKeyword },
  string: { color: theme.codeString },
  function: { color: theme.codeFunction },
  constant: { color: theme.codeConstant },
  type: { color: theme.codeType },
  tag: { color: theme.codeTag },
});

// Three even steps: a changed word has the full color, a new line half, a partly changed one a quarter.
const styles = stylex.create({
  added: {
    backgroundColor: `color-mix(in srgb, ${theme.diffAdded} 50%, transparent)`,
  },
  removed: {
    backgroundColor: `color-mix(in srgb, ${theme.diffRemoved} 50%, transparent)`,
  },
  partlyAdded: {
    backgroundColor: `color-mix(in srgb, ${theme.diffAdded} 25%, transparent)`,
  },
  partlyRemoved: {
    backgroundColor: `color-mix(in srgb, ${theme.diffRemoved} 25%, transparent)`,
  },
  addedText: {
    backgroundColor: theme.diffAdded,
  },
  removedText: {
    backgroundColor: theme.diffRemoved,
  },
  kept: {
    opacity: 0.8,
  },
  italic: {
    fontStyle: "italic",
  },
  bold: {
    fontWeight: fontWeight.semibold,
  },
});
