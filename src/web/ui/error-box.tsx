/** `ErrorBox`: a boxed error or risk message with the caution icon. */
import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { styled } from "../base/style/styled.ts";
import { fontSize, lineHeight, radius, sizes, space, theme } from "../base/style/theme.stylex.ts";
import { AppIcon } from "./app-icon.tsx";

/**
 * Fills its container up to the text column width. `role` defaults to none: pass `"alert"` for a
 * failure that appears in response to an action. `style` positions the box (margins).
 */
export function ErrorBox({
  children,
  role,
  style,
}: {
  children: ReactNode;
  role?: "alert" | "note";
  style?: StyleXStyles;
}) {
  return (
    <div role={role} {...styled("error-box", styles.box, style)}>
      <span aria-hidden="true" {...stylex.props(styles.icon)}>
        <AppIcon name="caution" />
      </span>
      <span {...stylex.props(styles.text)}>{children}</span>
    </div>
  );
}

const styles = stylex.create({
  box: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.sm,
    width: "100%",
    maxWidth: sizes.textWidth,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.errorBorder,
    borderRadius: radius.md,
    backgroundColor: theme.errorSurface,
    color: theme.error,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  /** Centers the icon on the first line of text. */
  icon: {
    display: "inline-flex",
    flexShrink: 0,
    paddingTop: space.xxs,
  },
  text: {
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
});
