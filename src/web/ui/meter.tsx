/** `Meter`, a thin bar that shows how full something is. */

import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import { duration, radius, theme } from "../base/style/theme.stylex.ts";

export type MeterTone = "normal" | "warning" | "error";

export interface MeterProps {
  /** The full share, from 0 to 1. A value outside shows as the nearest of the two. */
  value: number;
  tone?: MeterTone;
  /** The meter's width and place. By default it is as wide as its container. */
  style?: StyleXStyles;
}

/** Hidden from screen readers: text beside it, or the name of its button, must say the value. */
export function Meter({ value, tone = "normal", style }: MeterProps) {
  const width = `${Math.max(0, Math.min(1, value)) * 100}%`;
  return (
    <span aria-hidden="true" {...stylex.props(styles.track, style)}>
      <span {...stylex.props(styles.fill(width), styles[tone])} />
    </span>
  );
}

const styles = stylex.create({
  track: {
    display: "block",
    height: 3,
    borderRadius: radius.full,
    backgroundColor: theme.border,
    overflow: "hidden",
  },
  fill: (width: string) => ({
    display: "block",
    width,
    height: "100%",
    borderRadius: radius.full,
    transitionProperty: "width",
    transitionDuration: duration.slow,
    transitionTimingFunction: "ease-out",
  }),
  normal: { backgroundColor: theme.accent },
  warning: { backgroundColor: theme.warning },
  error: { backgroundColor: theme.error },
});
