/** Shared StyleX looks that many components compose: the raised pane, caps headings, spinners, and text helpers. */

import * as stylex from "@stylexjs/stylex";
import {
  duration,
  fontSize,
  fontWeight,
  layer,
  letterSpacing,
  lineHeight,
  radius,
  space,
  theme,
} from "../style/theme.stylex.ts";

const enter = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const spin = stylex.keyframes({
  to: { transform: "rotate(360deg)" },
});

/**
 * Compose these first and override with local styles. `raisedPane` is the floating surface with its
 * fade-in; callers set position and `transformOrigin` so it grows from its trigger.
 */
export const looks = stylex.create({
  raisedPane: {
    zIndex: layer.popover,
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    boxShadow: theme.shadowRaised,
    paddingBlock: space.xs,
    paddingInline: space.xs,
    animationName: enter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  /** The fade-in alone, for surfaces that are not raised panes. */
  enter: {
    animationName: enter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  /** An uppercase muted menu or section heading. */
  caps: {
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    lineHeight: lineHeight.tight,
    textTransform: "uppercase",
  },
  spin: {
    animationName: spin,
    animationDuration: duration.live,
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
  /** One line cut with an ellipsis. */
  truncate: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  /** Hidden on screen and kept for screen readers. */
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    marginBlock: -1,
    marginInline: -1,
    paddingBlock: 0,
    paddingInline: 0,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    borderWidth: 0,
  },
});
