/** `InlineError`: a failure shown in one line where it happened, with the failed icon. */
import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { styled } from "../base/style/styled.ts";
import { fontSize, lineHeight, space, theme } from "../base/style/theme.stylex.ts";
import { AppIcon } from "./app-icon.tsx";

/**
 * An alert for a failed action next to its form or button; `ErrorBox` is the boxed form for a
 * longer message. `style` places it in its container (padding, flex sizing).
 */
export function InlineError({ children, style }: { children: ReactNode; style?: StyleXStyles }) {
  return (
    <p role="alert" {...styled("inline-error", styles.error, style)}>
      <AppIcon name="failed" />
      {children}
    </p>
  );
}

const styles = stylex.create({
  error: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    margin: 0,
    color: theme.error,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
});
