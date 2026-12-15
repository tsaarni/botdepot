/** A line's gutter mark: the number while open or pointed at, a small dot otherwise. */
import * as stylex from "@stylexjs/stylex";
import type { FileMark } from "../file-links.ts";
import { markColorVars, markLabel } from "../mark-kinds.ts";
import { duration, fontWeight, radius, theme } from "../style/theme.stylex.ts";

export interface QuietMarkProps {
  /** Every mark starting on the line, in number order; one or more. */
  starting: readonly FileMark[];
  /** The mark among `starting` drawn solid, if any. */
  active?: FileMark;
  onPreview: (mark: FileMark | null) => void;
  onOpen?: (mark: FileMark) => void;
}

/**
 * Shows the number only for the mark the reader opened or points at, so nested and neighboring
 * marks never pile up numbers. Pointing at the dot previews the line's first mark.
 */
export function QuietMark({ starting, active, onPreview, onOpen }: QuietMarkProps) {
  const first = starting[0];
  // One element in both states, so leaving it ends a preview that turned the dot into a number.
  return (
    <button
      type="button"
      title={starting.map(markLabel).join(", ")}
      style={markColorVars((active ?? first).kind)}
      onPointerEnter={() => onPreview(active ?? first)}
      onPointerLeave={() => onPreview(null)}
      onClick={() => onOpen?.(active ?? first)}
      {...stylex.props(styles.hit)}
    >
      {active ? (
        <span aria-hidden="true" {...stylex.props(styles.number)}>
          {active.number}
        </span>
      ) : (
        <span {...stylex.props(styles.dot)} />
      )}
    </button>
  );
}

const styles = stylex.create({
  hit: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 18,
    height: 18,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    cursor: "pointer",
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radius.full,
    backgroundColor: "color-mix(in srgb, var(--mark) 70%, transparent)",
    transitionProperty: "transform",
    transitionDuration: duration.fast,
    transform: { default: "scale(1)", ":hover": "scale(1.35)" },
  },
  // A filled round number; the range bar below it reads as one bracket with it.
  number: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box",
    minWidth: 18,
    height: 18,
    paddingInline: 4,
    borderRadius: radius.full,
    backgroundColor: "var(--mark)",
    color: theme.canvas,
    fontFamily: theme.sans,
    fontSize: 11,
    fontWeight: fontWeight.semibold,
    lineHeight: 1,
    fontVariantNumeric: "tabular-nums",
    letterSpacing: "-0.02em",
    userSelect: "none",
  },
});
