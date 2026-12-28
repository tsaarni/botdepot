/** `Keycap`, a key label on a list row, hidden from screen readers and touch screens. */
import * as stylex from "@stylexjs/stylex";
import { fontSize, fontWeight, radius, space, when } from "../base/style/theme.stylex.ts";

/** A soft chip tinted by the text color around it. */
export function Keycap({ children }: { children: string }) {
  return (
    <span aria-hidden="true" {...stylex.props(styles.key)}>
      <kbd {...stylex.props(styles.kbd)}>{children}</kbd>
    </span>
  );
}

const styles = stylex.create({
  key: {
    display: { default: "inline-flex", [when.noHover]: "none" },
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    minWidth: space.xl,
    height: space.lg,
    paddingInline: space.xs,
    borderRadius: radius.sm,
    backgroundColor: "color-mix(in srgb, currentColor 16%, transparent)",
    color: "inherit",
  },
  kbd: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xxs,
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    lineHeight: 1,
  },
});
