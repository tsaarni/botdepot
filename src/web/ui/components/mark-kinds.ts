/** The colors and names of walkthrough marks by kind, shared by the gutter marks and the character underlines. */
import type { CSSProperties } from "react";
import { theme } from "../../base/style/theme.stylex.ts";
import type { FileMark, MarkKind } from "../../data/files/file-links.ts";

const kindColors: Record<MarkKind | "plain", { mark: string; text: string }> = {
  plain: { mark: theme.accent, text: theme.accentStrong },
  bug: { mark: theme.error, text: theme.error },
  question: { mark: theme.warning, text: theme.warning },
  suggestion: { mark: theme.success, text: theme.success },
  nit: { mark: theme.textMuted, text: theme.textBody },
};

const kindLabels: Record<MarkKind, string> = {
  bug: "Bug",
  question: "Question",
  suggestion: "Suggestion",
  nit: "Nit",
};

/** The color a mark of `kind` is drawn in (accent when unset). */
export function markColor(kind: MarkKind | undefined): string {
  return kindColors[kind ?? "plain"].mark;
}

/** The mark's name for tooltips, such as "Bug 3" or "2". */
export function markLabel(mark: Pick<FileMark, "number" | "kind">): string {
  return mark.kind ? `${kindLabels[mark.kind]} ${mark.number}` : String(mark.number);
}

/** CSS variables `--mark` and `--mark-text` with the colors of a mark of `kind` (accent when unset). */
export function markColorVars(kind: MarkKind | undefined): CSSProperties {
  const colors = kindColors[kind ?? "plain"];
  return { "--mark": colors.mark, "--mark-text": colors.text } as CSSProperties;
}
