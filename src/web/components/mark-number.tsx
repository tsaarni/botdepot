/** `MarkNumber`, the round number of a walkthrough item, the same in the reply's list and the file viewer's gutter. */
import * as stylex from "@stylexjs/stylex";
import type { MarkKind } from "../file-links.ts";
import { markColorVars, markLabel } from "../mark-kinds.ts";
import { duration, fontWeight, radius, theme } from "../style/theme.stylex.ts";

export interface MarkNumberProps {
  number: number;
  /** Colors the number by what its link points out; accent when unset. */
  kind?: MarkKind;
  /** `solid` for the current stop, `outline` for an item with stops, `plain` for one without. */
  tone: "solid" | "outline" | "plain";
  /** `small` fits a code line in the gutter; `medium` fits reply text. */
  size: "small" | "medium";
}

export function MarkNumber({ number, kind, tone, size }: MarkNumberProps) {
  return (
    <span
      aria-hidden="true"
      title={kind ? markLabel({ number, kind }) : undefined}
      style={markColorVars(kind)}
      {...stylex.props(styles.number, styles[size], styles[tone])}
    >
      {number}
    </span>
  );
}

const styles = stylex.create({
  number: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    boxSizing: "border-box",
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: radius.full,
    fontFamily: theme.sans,
    fontWeight: fontWeight.semibold,
    lineHeight: 1,
    fontVariantNumeric: "tabular-nums",
    letterSpacing: "-0.02em",
    userSelect: "none",
    transitionProperty: "background-color, border-color, color",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  small: {
    minWidth: 18,
    height: 18,
    paddingInline: 4,
    fontSize: 11,
  },
  medium: {
    minWidth: 22,
    height: 22,
    paddingInline: 5,
    fontSize: 12,
  },
  solid: {
    borderColor: "var(--mark)",
    backgroundColor: "var(--mark)",
    color: theme.canvas,
  },
  outline: {
    borderColor: "color-mix(in srgb, var(--mark) 55%, transparent)",
    backgroundColor: "transparent",
    color: "var(--mark-text)",
  },
  plain: {
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: theme.textMuted,
  },
});
