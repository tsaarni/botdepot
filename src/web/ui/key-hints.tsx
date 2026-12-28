/** `KeyHints`, one muted line beside a card's buttons that names their keys, hidden on touch screens. */
import * as stylex from "@stylexjs/stylex";
import { Fragment } from "react";
import {
  fontSize,
  fontWeight,
  lineHeight,
  space,
  theme,
  when,
} from "../base/style/theme.stylex.ts";

/** Pairs of a key and what it does, such as `["Enter", "allow once"]`. Screen readers skip it. */
export function KeyHints({ hints }: { hints: [key: string, action: string][] }) {
  return (
    <span aria-hidden="true" {...stylex.props(styles.hints)}>
      {hints.map(([key, action], i) => (
        <Fragment key={key}>
          {i > 0 && " · "}
          <kbd {...stylex.props(styles.key)}>{key}</kbd> {action}
        </Fragment>
      ))}
    </span>
  );
}

const styles = stylex.create({
  hints: {
    display: { default: "inline", [when.noHover]: "none" },
    paddingInline: space.xs,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    whiteSpace: "nowrap",
  },
  key: {
    color: theme.textBody,
    fontFamily: "inherit",
    fontSize: "inherit",
    fontWeight: fontWeight.semibold,
  },
});
