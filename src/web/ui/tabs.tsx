/**
 * `Tabs`: a row of underlined tabs over one panel, with tab roles and arrow-key navigation. The
 * parent owns the value, which is that of the selected tab.
 */

import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { stepIndex } from "../base/keys.ts";
import { focus } from "../base/style/focus.ts";
import { styled } from "../base/style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  space,
  theme,
} from "../base/style/theme.stylex.ts";
import type { Option } from "./control-props.ts";

export interface TabsProps<T extends string> {
  /** Names the tab list for screen readers. */
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  /** `small` for tabs nested inside another tab's panel: smaller, and only as wide as the tabs. */
  size?: "default" | "small";
  /** The selected tab's panel. */
  children: ReactNode;
}

export function Tabs<T extends string>({
  label,
  options,
  value,
  onChange,
  size = "default",
  children,
}: TabsProps<T>) {
  const small = size === "small";
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const index = options.findIndex((o) => o.value === value);
    const nextIndex = stepIndex(e.key, index, options.length, "horizontal");
    if (nextIndex === undefined) return;
    e.preventDefault();
    const next = options[nextIndex];
    onChange(next.value);
    listRef.current
      ?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${baseId}-${next.value}`)}`)
      ?.focus();
  }

  return (
    <div {...styled("tabs", styles.tabs)}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        {...stylex.props(styles.list, small && styles.listSmall)}
      >
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              id={`${baseId}-${option.value}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${baseId}-panel`}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(option.value)}
              {...stylex.props(
                styles.tab,
                small && styles.tabSmall,
                focus.ring,
                active && styles.tabActive,
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-${value}`}
        {...stylex.props(styles.panel)}
      >
        {children}
      </div>
    </div>
  );
}

const styles = stylex.create({
  tabs: {
    display: "flex",
    flexDirection: "column",
  },
  list: {
    display: "flex",
    gap: space.lg,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: theme.border,
  },
  tab: {
    marginBottom: -1,
    paddingBlock: space.sm,
    paddingInline: 0,
    borderWidth: 0,
    borderBottomWidth: 2,
    borderBottomStyle: "solid",
    borderBottomColor: "transparent",
    backgroundColor: "transparent",
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.tight,
    cursor: "pointer",
    transitionProperty: "color, border-color",
    transitionDuration: duration.fast,
  },
  listSmall: {
    alignSelf: "flex-start",
    gap: space.md,
  },
  tabSmall: {
    paddingBlock: space.xs,
    fontSize: fontSize.xs,
  },
  tabActive: {
    borderBottomColor: theme.accent,
    color: { default: theme.text, ":hover": theme.text },
  },
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
    paddingTop: space.md,
  },
});
