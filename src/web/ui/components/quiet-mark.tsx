/** A line's gutter mark: the number while open or pointed at, a small dot otherwise. */
import * as stylex from "@stylexjs/stylex";
import { duration, radius } from "../../base/style/theme.stylex.ts";
import type { FileMark } from "../../data/files/file-links.ts";
import { markColorVars, markLabel } from "./mark-kinds.ts";
import { MarkNumber } from "./mark-number.tsx";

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
        <MarkNumber number={active.number} kind={active.kind} tone="solid" size="small" />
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
