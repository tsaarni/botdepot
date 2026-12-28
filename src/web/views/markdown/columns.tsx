/** The Columns component, which shows labelled panels side by side, and the Panel in it. */

import * as stylex from "@stylexjs/stylex";
import { type CSSProperties, createContext, type ReactNode, useContext } from "react";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  letterSpacing,
  space,
  theme,
  when,
} from "../../base/style/theme.stylex.ts";
import { Flow } from "./flow.tsx";

interface PanelProps {
  /** The panel's name, shown above it. */
  label: string;
  children: ReactNode;
}

interface ColumnsProps {
  /** The panels' labels in order, read by the compiler from the panels, never written by hand. */
  labels?: string[];
  children: ReactNode;
}

/** The labels of the columns a panel is in; undefined outside `Columns`. */
const LabelsContext = createContext<string[] | undefined>(undefined);

/** A labelled piece of content in `Columns`. Elsewhere, only the content shows. */
export function Panel({ label, children }: PanelProps) {
  const labels = useContext(LabelsContext);
  if (!labels) return <>{children}</>;
  return (
    <section
      aria-label={label}
      {...stylex.props(s.column, labels.indexOf(label) > 0 && s.columnAfter)}
    >
      <div aria-hidden="true" {...stylex.props(s.columnLabel)}>
        {label}
      </div>
      <Flow fill>{children}</Flow>
    </section>
  );
}

/**
 * Panels side by side, for the reader to see together: an old and a new design, a client and
 * its server. On a narrow page they stack.
 */
export function Columns({ labels = [], children }: ColumnsProps) {
  return (
    <div {...styled("columns", s.columns)} style={{ "--columns": labels.length } as CSSProperties}>
      <LabelsContext.Provider value={labels}>{children}</LabelsContext.Provider>
    </div>
  );
}
Columns.breakout = true;

const s = stylex.create({
  columns: {
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(var(--columns, 2), minmax(0, 1fr))",
      [when.narrow]: "minmax(0, 1fr)",
    },
    columnGap: space.xl,
    rowGap: space.xl,
    textAlign: "start",
    marginBlock: space.xl,
    breakInside: "avoid",
  },
  column: {
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
  },
  /** A rule between columns; stacked, between rows. */
  columnAfter: {
    paddingLeft: { default: space.xl, [when.narrow]: 0 },
    paddingTop: { default: 0, [when.narrow]: space.xl },
    borderLeftWidth: { default: 1, [when.narrow]: 0 },
    borderTopWidth: { default: 0, [when.narrow]: 1 },
    borderLeftStyle: "solid",
    borderTopStyle: "solid",
    borderLeftColor: theme.border,
    borderTopColor: theme.border,
  },
  columnLabel: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    letterSpacing: letterSpacing.caps,
    textTransform: "uppercase",
  },
});
