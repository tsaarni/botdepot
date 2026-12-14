/** The small round number that ties a reply's code link to its place in the file viewer. */
import * as stylex from "@stylexjs/stylex";
import type { CSSProperties } from "react";
import type { FileMark, MarkKind } from "../file-links.ts";
import { fontWeight, radius, theme } from "../style/theme.stylex.ts";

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

/**
 * CSS variables `--mark` and `--mark-text` with the colors of a mark of `kind` (accent when
 * unset), for styles that draw the mark.
 */
export function markColorVars(kind: MarkKind | undefined): CSSProperties {
  const colors = kindColors[kind ?? "plain"];
  return { "--mark": colors.mark, "--mark-text": colors.text } as CSSProperties;
}

export interface CodeMarkBadgeProps {
  number: number;
  kind?: MarkKind;
  /** Solid, for the place the reader opened or hovers. */
  active?: boolean;
}

export function CodeMarkBadge({ number, kind, active = false }: CodeMarkBadgeProps) {
  return (
    <span
      aria-hidden="true"
      title={kind ? markLabel({ number, kind }) : undefined}
      style={markColorVars(kind)}
      {...stylex.props(styles.badge, styles.gutter, active && styles.gutterActive)}
    >
      {number}
    </span>
  );
}

const styles = stylex.create({
  badge: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    boxSizing: "border-box",
    borderRadius: radius.full,
    fontFamily: theme.sans,
    fontWeight: fontWeight.semibold,
    lineHeight: 1,
    fontVariantNumeric: "tabular-nums",
    letterSpacing: "-0.02em",
    userSelect: "none",
  },
  // Outlined on the canvas so the range bar below it reads as one bracket.
  gutter: {
    minWidth: 18,
    height: 18,
    paddingInline: 4,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "color-mix(in srgb, var(--mark) 55%, transparent)",
    backgroundColor: theme.canvas,
    color: "var(--mark-text)",
    fontSize: 11,
  },
  gutterActive: {
    borderColor: "var(--mark)",
    backgroundColor: "var(--mark)",
    color: theme.canvas,
  },
});
