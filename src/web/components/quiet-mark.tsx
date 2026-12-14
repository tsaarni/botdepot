/** A line's gutter mark: the number while open or pointed at, a small dot otherwise. */
import * as stylex from "@stylexjs/stylex";
import type { FileMark } from "../file-links.ts";
import { duration, radius } from "../style/theme.stylex.ts";
import { CodeMarkBadge, markColorVars, markLabel } from "./code-mark-badge.tsx";

export interface QuietMarkProps {
  /** Every mark starting on the line, in number order; one or more. */
  starting: readonly FileMark[];
  isActive: (mark: FileMark) => boolean;
  onPreview: (mark: FileMark | null) => void;
  onOpen?: (mark: FileMark) => void;
}

/**
 * Shows the number only for the mark the reader opened or points at, so nested and neighboring
 * marks never pile up numbers. Pointing at the dot previews the line's first mark.
 */
export function QuietMark({ starting, isActive, onPreview, onOpen }: QuietMarkProps) {
  const active = starting.find(isActive);
  const first = starting[0];
  // One element in both states, so leaving it ends a preview that turned the dot into a number.
  return (
    <button
      type="button"
      title={starting.map(markLabel).join(", ")}
      style={markColorVars(first.kind)}
      onPointerEnter={() => onPreview(active ?? first)}
      onPointerLeave={() => onPreview(null)}
      onClick={() => onOpen?.(active ?? first)}
      {...stylex.props(styles.hit)}
    >
      {active ? (
        <CodeMarkBadge number={active.number} kind={active.kind} active />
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
});
