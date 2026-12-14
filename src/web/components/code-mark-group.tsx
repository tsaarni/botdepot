/** The gutter badge for a line where several marks start, with a row listing them on hover. */
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import type { FileMark } from "../file-links.ts";
import { duration, radius, space, theme } from "../style/theme.stylex.ts";
import { CodeMarkBadge, markColorVars, markLabel } from "./code-mark-badge.tsx";

/**
 * How many discs peek out behind the front badge, whatever the number of marks, and how far each
 * one shifts right, in px.
 */
const BEHIND = 2;
const BEHIND_SHIFT = 5;

export interface CodeMarkGroupProps {
  /** Every mark starting on the line, in number order; two or more. */
  marks: readonly FileMark[];
  isActive: (mark: FileMark) => boolean;
  /** Called with the mark under the pointer in the row, and `null` when the pointer leaves. */
  onPreview: (mark: FileMark | null) => void;
  /** Called when the reader clicks a mark in the row. */
  onOpen?: (mark: FileMark) => void;
}

/**
 * The front mark's badge with two plain discs in its color stacked behind it. Hovering it opens a row
 * with every mark's badge; pointing at one previews it and clicking opens it.
 */
export function CodeMarkGroup({ marks, isActive, onPreview, onOpen }: CodeMarkGroupProps) {
  const [open, setOpen] = useState(false);
  // The solid mark shows on top, else the first.
  const front = marks.find(isActive) ?? marks[0];
  const active = isActive(front);
  return (
    <span
      onPointerEnter={() => setOpen(true)}
      onPointerLeave={() => {
        setOpen(false);
        onPreview(null);
      }}
      {...stylex.props(styles.anchor)}
    >
      <span
        title={`${marks.length} marks: ${marks.map(markLabel).join(", ")}`}
        style={{ ...markColorVars(front.kind), marginInlineEnd: BEHIND * BEHIND_SHIFT }}
        {...stylex.props(styles.stack)}
      >
        {Array.from({ length: BEHIND }, (_, i) => BEHIND - i).map((depth) => (
          <span
            key={depth}
            aria-hidden="true"
            style={{ transform: `translateX(${depth * BEHIND_SHIFT}px)` }}
            {...stylex.props(styles.disc)}
          />
        ))}
        <span {...stylex.props(styles.front)}>
          <CodeMarkBadge number={front.number} kind={front.kind} active={active} />
        </span>
      </span>
      {open && (
        <span {...stylex.props(styles.row)}>
          {marks.map((mark) => (
            <button
              key={mark.number}
              type="button"
              title={markLabel(mark)}
              onPointerEnter={() => onPreview(mark)}
              onClick={() => onOpen?.(mark)}
              {...stylex.props(styles.item)}
            >
              <CodeMarkBadge number={mark.number} kind={mark.kind} active={isActive(mark)} />
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

const rowIn = stylex.keyframes({
  from: { opacity: 0, transform: "translateY(-50%) scale(0.97)" },
  to: { opacity: 1, transform: "translateY(-50%) scale(1)" },
});

const styles = stylex.create({
  anchor: {
    position: "relative",
    display: "inline-flex",
  },
  stack: {
    position: "relative",
    display: "inline-flex",
  },
  // Same size as the front badge, which covers all but its right edge. Solid in a soft tint
  // whatever the front badge's state, so every stack has the same shape.
  disc: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    borderRadius: radius.full,
    backgroundColor: `color-mix(in srgb, var(--mark) 45%, ${theme.canvas})`,
    boxShadow: `0 0 0 1px ${theme.canvas}`,
  },
  // A canvas-colored gap sets each circle apart from the one behind it.
  front: {
    position: "relative",
    display: "inline-flex",
    borderRadius: radius.full,
    boxShadow: `0 0 0 1px ${theme.canvas}`,
  },
  // Opens over the badge itself so the pointer moves into it without leaving the anchor.
  row: {
    position: "absolute",
    top: "50%",
    left: -6,
    zIndex: 2,
    display: "inline-flex",
    gap: space.xs,
    paddingBlock: space.xs,
    paddingInline: 6,
    borderRadius: radius.full,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    backgroundColor: theme.surfaceRaised,
    boxShadow: theme.shadowRaised,
    transform: "translateY(-50%)",
    transformOrigin: "left center",
    animationName: rowIn,
    animationDuration: duration.fast,
    animationTimingFunction: "ease-out",
  },
  item: {
    display: "inline-flex",
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
    cursor: "pointer",
    borderRadius: radius.full,
  },
});
