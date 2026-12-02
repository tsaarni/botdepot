/**
 * `Tabs`: a row of underlined tabs over one panel, with tab roles and arrow-key navigation. The
 * parent owns the selected tab.
 */
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import { duration, fontSize, fontWeight, lineHeight, space, theme } from "../style/theme.stylex.ts";

export interface Tab<T extends string> {
  id: T;
  label: string;
}

export interface TabsProps<T extends string> {
  /** Names the tab list for screen readers. */
  label: string;
  tabs: readonly Tab<T>[];
  selected: T;
  onSelect: (id: T) => void;
  /** `small` for tabs nested inside another tab's panel: smaller, and only as wide as the tabs. */
  size?: "default" | "small";
  /** The selected tab's panel. */
  children: ReactNode;
}

export function Tabs<T extends string>({
  label,
  tabs,
  selected,
  onSelect,
  size = "default",
  children,
}: TabsProps<T>) {
  const small = size === "small";
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex((t) => t.id === selected);
    let nextIndex: number;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = tabs.length - 1;
    else return;
    e.preventDefault();
    const next = tabs[nextIndex];
    onSelect(next.id);
    listRef.current
      ?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${baseId}-${next.id}`)}`)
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
        {tabs.map((tab) => {
          const active = tab.id === selected;
          return (
            <button
              key={tab.id}
              id={`${baseId}-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${baseId}-panel`}
              tabIndex={active ? 0 : -1}
              onClick={() => onSelect(tab.id)}
              {...stylex.props(
                styles.tab,
                small && styles.tabSmall,
                focus.ring,
                active && styles.tabActive,
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-${selected}`}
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
