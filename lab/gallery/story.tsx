/** What a story is, and the small parts that stories are made of. */
import * as stylex from "@stylexjs/stylex";
import { Children, type ReactNode, useState } from "react";
import { space } from "../../src/web/base/style/theme.stylex.ts";

/**
 * A component of the web UI in some of its states. Its name and description come from the
 * component's file.
 */
export interface Story {
  /** The component's file, from the project's root and in full, so that `gallery` can check it. */
  file: string;
  /** Other files whose components it shows. */
  covers?: string[];
  /** Instead of the names of the components in the file. */
  title?: string;
  /** What to try or look for, when the sample does not say it. */
  hint?: string;
  /** Gives it the full width of the page. */
  wide?: boolean;
  show: () => ReactNode;
}

export interface StoryGroup {
  id: string;
  title: string;
  /** The folders it covers. Components in them without a story are listed as such. */
  folders: string[];
  stories: Story[];
}

export const nothing = () => {};

/** Holds the value of a control, or the element that a popover opens at. */
export function Hold<T>({
  start,
  children,
}: {
  start: T;
  children: (value: T, onChange: (value: T) => void) => ReactNode;
}) {
  const [value, setValue] = useState(start);
  return children(value, setValue);
}

/** Samples beside each other. */
export function Row({ children }: { children: ReactNode }) {
  return (
    <div {...stylex.props(s.row)}>
      {Children.map(children, (child) => (
        <span {...stylex.props(s.item)}>{child}</span>
      ))}
    </div>
  );
}

/** Samples below each other. */
export function Stack({ children }: { children: ReactNode }) {
  return <div {...stylex.props(s.stack)}>{children}</div>;
}

const s = stylex.create({
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: space.md },
  item: { display: "inline-flex", alignItems: "center", gap: space.xs },
  stack: { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: space.md },
});
