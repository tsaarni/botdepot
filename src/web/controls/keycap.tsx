/** `Keycap`, a key hint inside a button or hint line, hidden from screen readers and touch screens. */
import * as stylex from "@stylexjs/stylex";
import { fontSize, radius, space, theme, when } from "../style/theme.stylex.ts";

export function Keycap({ children }: { children: string }) {
  return (
    <span aria-hidden="true" {...stylex.props(styles.key)}>
      <kbd>{children}</kbd>
    </span>
  );
}

const styles = stylex.create({
  key: {
    display: { default: "inline-block", [when.noHover]: "none" },
    minWidth: space.lg,
    paddingInline: space.xs,
    borderWidth: 1,
    borderBottomWidth: 2,
    borderStyle: "solid",
    borderColor: "color-mix(in srgb, currentColor 30%, transparent)",
    borderRadius: radius.sm,
    color: "inherit",
    opacity: 0.75,
    fontFamily: theme.mono,
    fontStyle: "normal",
    fontSize: fontSize.xs,
    lineHeight: 1.3,
    textAlign: "center",
  },
});
