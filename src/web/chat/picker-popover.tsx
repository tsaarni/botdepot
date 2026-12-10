/** The raised pane a picker opens: above its trigger in the composer, or below it in the top bar. */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { styled } from "../style/styled.ts";
import { duration, layer, radius, sizes, space, theme } from "../style/theme.stylex.ts";

export interface PickerPopoverProps {
  /** Semantic class name, such as `model-menu`. */
  name: string;
  label: string;
  /**
   * `above-start` opens up from a composer control, `below-end` down from a top-bar one, and
   * `below-start` down from a page control.
   */
  placement: "above-start" | "below-end" | "below-start";
  /** Size to the content, up to the usual width, for short lists in narrow places such as the drawer. */
  fit?: boolean;
  children: ReactNode;
}

export function PickerPopover({ name, label, placement, fit, children }: PickerPopoverProps) {
  return (
    <div
      role="dialog"
      aria-label={label}
      {...styled(name, styles.pane, fit && styles.fit, placements[placement])}
    >
      {children}
    </div>
  );
}

const menuEnter = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.97)" },
  to: { opacity: 1, transform: "scale(1)" },
});

const styles = stylex.create({
  pane: {
    position: "absolute",
    zIndex: layer.popover,
    display: "flex",
    flexDirection: "column",
    width: `min(${sizes.popoverWidth}, 86vw)`,
    maxHeight: "65dvh",
    backgroundColor: theme.surfaceRaised,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    boxShadow: theme.shadowRaised,
    paddingBlock: space.xs,
    paddingInline: space.xs,
    animationName: menuEnter,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  fit: {
    width: "max-content",
    maxWidth: `min(${sizes.popoverWidth}, 86vw)`,
  },
  above: {
    left: 0,
    bottom: `calc(100% + ${space.sm})`,
    transformOrigin: "bottom left",
  },
  belowEnd: {
    right: 0,
    top: `calc(100% + ${space.xs})`,
    transformOrigin: "top right",
  },
  belowStart: {
    left: 0,
    top: `calc(100% + ${space.xs})`,
    transformOrigin: "top left",
  },
});

const placements = {
  "above-start": styles.above,
  "below-end": styles.belowEnd,
  "below-start": styles.belowStart,
};
