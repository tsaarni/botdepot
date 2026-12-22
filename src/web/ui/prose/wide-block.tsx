/** A wide block in a message: on the breakout track, or filling a tab or column panel. */
import * as stylex from "@stylexjs/stylex";
import { createContext, type ReactNode, useContext } from "react";
import { space } from "../../base/style/theme.stylex.ts";
import { Breakout } from "../components/breakout.tsx";

/** True inside a tab or column panel, whose container already sizes and spaces the block. */
export const NestedBlockContext = createContext(false);

/**
 * A wide block in the reply: it sits on the breakout track and snaps its width with `Breakout`.
 * Inside a tab or column panel it fills the panel instead, directly under the tab strip. `lines`
 * are its source lines in a file, such as `12-30`.
 */
export function WideBlock({ children, lines }: { children: ReactNode; lines?: string }) {
  const nested = useContext(NestedBlockContext);
  if (nested)
    return (
      <div data-lines={lines} {...stylex.props(styles.nested)}>
        {children}
      </div>
    );
  return (
    <div data-lines={lines} {...stylex.props(styles.breakout)}>
      <Breakout>{children}</Breakout>
    </div>
  );
}

const styles = stylex.create({
  breakout: {
    gridColumn: "text-start / wide-end",
    minWidth: 0,
    marginBlock: space.md,
  },
  nested: {
    minWidth: 0,
    marginTop: space.sm,
  },
});
