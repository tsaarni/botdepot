/** The small round number that ties a reply's code link to its place in the file viewer. */
import * as stylex from "@stylexjs/stylex";
import type { CSSProperties } from "react";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import type { FileMark, MarkKind } from "../file-links.ts";
import { fontSize, fontWeight, radius, theme } from "../style/theme.stylex.ts";

const kindColors: Record<MarkKind | "plain", { mark: string; text: string }> = {
  plain: { mark: theme.accent, text: theme.accentStrong },
  bug: { mark: theme.error, text: theme.error },
  question: { mark: theme.warning, text: theme.warning },
  suggestion: { mark: theme.success, text: theme.success },
  nit: { mark: theme.textMuted, text: theme.textBody },
};

const kindIcons: Record<MarkKind, AppIconName> = {
  bug: "bug",
  question: "question",
  suggestion: "tip",
  nit: "feather",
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
  /** Borderless with the kind's icon, to sit after link text in prose. */
  inline?: boolean;
}

export function CodeMarkBadge({
  number,
  kind,
  active = false,
  inline = false,
}: CodeMarkBadgeProps) {
  return (
    <span
      aria-hidden="true"
      title={kind ? markLabel({ number, kind }) : undefined}
      style={markColorVars(kind)}
      {...stylex.props(
        styles.badge,
        inline ? styles.inline : styles.gutter,
        active && (inline ? styles.inlineActive : styles.gutterActive),
      )}
    >
      {inline && kind && (
        <span {...stylex.props(styles.inlineIcon)}>
          <AppIcon name={kindIcons[kind]} size={13} />
        </span>
      )}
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
  // Laid out as text so the number, not the icon, sets the baseline it shares with the prose.
  inline: {
    display: "inline-block",
    minWidth: 20,
    height: 20,
    paddingInline: 6,
    lineHeight: "20px",
    textAlign: "center",
    backgroundColor: "color-mix(in srgb, var(--mark) 18%, transparent)",
    color: "var(--mark-text)",
    fontSize: fontSize.xs,
  },
  inlineIcon: {
    display: "inline-flex",
    marginInlineEnd: 3,
    verticalAlign: "-2.5px",
  },
  inlineActive: {
    backgroundColor: "var(--mark)",
    color: theme.canvas,
  },
});
