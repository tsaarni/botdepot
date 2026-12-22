/** `MarkNumber`, the round number of a walkthrough item, the same in the reply's list and the file viewer's gutter. */
import * as stylex from "@stylexjs/stylex";
import { duration, fontWeight, radius, theme } from "../../base/style/theme.stylex.ts";
import type { MarkKind } from "../../data/files/file-links.ts";
import { markColorVars, markLabel } from "./mark-kinds.ts";

export interface MarkNumberProps {
  number: number;
  /** Colors the number by what its link points out; accent when unset. */
  kind?: MarkKind;
  /** `solid` for the current stop, `plain` for any other item. */
  tone: "solid" | "plain";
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
  plain: {
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: theme.textMuted,
  },
});
