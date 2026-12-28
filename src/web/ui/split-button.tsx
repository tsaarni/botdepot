/**
 * `SplitButton`, a button with an arrow that opens a menu of related actions above it. The menu
 * focuses its first item, moves with the arrow keys, and closes on Escape or a press outside.
 */

import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { focusStep } from "../base/keys.ts";
import { focus } from "../base/style/focus.ts";
import { looks } from "../base/style/looks.ts";
import { styled } from "../base/style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
} from "../base/style/theme.stylex.ts";
import { AppIcon } from "./app-icon.tsx";
import { useInlinePopover } from "./inline-popover.tsx";

export interface SplitButtonItem {
  id: string;
  label: string;
  /** A muted second line, cut with an ellipsis. */
  detail?: string;
  onSelect: () => void;
}

export interface SplitButtonProps {
  /** The main button's content; its text is its accessible name. */
  children: ReactNode;
  variant?: "default" | "primary";
  onClick: () => void;
  /** Disables both parts and closes the menu. */
  disabled?: boolean;
  /** The arrow's accessible name and the menu's label. */
  menuLabel: string;
  items: SplitButtonItem[];
  /** Which edge the menu lines up with: `end` for a button at the right of its row. */
  align?: "start" | "end";
}

export function SplitButton({
  children,
  variant = "default",
  onClick,
  disabled = false,
  menuLabel,
  items,
  align = "start",
}: SplitButtonProps) {
  const { open, setOpen, rootRef, triggerRef: arrowRef } = useInlinePopover<HTMLSpanElement>();
  const menuRef = useRef<HTMLDivElement>(null);
  // A disabled button closes its menu, so the menu's listeners stop too.
  if (disabled && open) setOpen(false);
  const isOpen = open && !disabled;
  useLayoutEffect(() => {
    if (isOpen) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [isOpen]);

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    if (focusStep(e.key, rows)) e.preventDefault();
  }

  const tone = variant === "primary" ? styles.primary : styles.default;
  return (
    <span ref={rootRef} {...styled("split-button", styles.root)}>
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        {...stylex.props(styles.part, styles.main, tone, focus.ring)}
      >
        {children}
      </button>
      <button
        ref={arrowRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={menuLabel}
        title={menuLabel}
        onClick={() => setOpen((was) => !was)}
        {...stylex.props(
          styles.part,
          styles.arrow,
          tone,
          variant === "primary" && styles.arrowPrimary,
          focus.ring,
        )}
      >
        <AppIcon name={isOpen ? "up" : "down"} />
      </button>
      {isOpen && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={menuLabel}
          onKeyDown={onMenuKeyDown}
          {...stylex.props(
            looks.raisedPane,
            styles.menu,
            align === "end" ? styles.menuEnd : styles.menuStart,
          )}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              {...stylex.props(styles.item, focus.ring)}
            >
              <span {...stylex.props(styles.itemLabel)}>{item.label}</span>
              {item.detail && (
                <span {...stylex.props(looks.truncate, styles.itemDetail)}>{item.detail}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

const styles = stylex.create({
  root: {
    position: "relative",
    display: "inline-flex",
    flexShrink: 0,
  },
  part: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: sizes.controlSmall,
    borderWidth: 1,
    borderStyle: "solid",
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    whiteSpace: "nowrap",
    cursor: { default: "pointer", ":disabled": "default" },
    opacity: { default: 1, ":disabled": 0.45 },
    transitionProperty: "background-color, border-color, color",
    transitionDuration: duration.fast,
  },
  main: {
    paddingInline: space.sm,
    borderStartStartRadius: radius.md,
    borderEndStartRadius: radius.md,
    borderStartEndRadius: 0,
    borderEndEndRadius: 0,
  },
  arrow: {
    width: space.xl,
    padding: 0,
    marginInlineStart: -1,
    borderStartStartRadius: 0,
    borderEndStartRadius: 0,
    borderStartEndRadius: radius.md,
    borderEndEndRadius: radius.md,
  },
  default: {
    color: { default: theme.textBody, ":hover": theme.text },
    backgroundColor: { default: theme.surfaceRaised, ":hover": theme.surfaceHover },
    borderColor: theme.border,
    fontWeight: fontWeight.medium,
  },
  primary: {
    color: theme.canvas,
    backgroundColor: { default: theme.accent, ":hover": theme.accentStrong },
    borderColor: theme.accent,
    fontWeight: fontWeight.semibold,
  },
  /** The divider between a primary button and its arrow. */
  arrowPrimary: {
    borderInlineStartColor: `color-mix(in srgb, ${theme.canvas} 25%, ${theme.accent})`,
  },
  menu: {
    position: "absolute",
    bottom: `calc(100% + ${space.xs})`,
    display: "flex",
    flexDirection: "column",
    width: `min(${sizes.popoverWidth}, 86vw)`,
  },
  menuStart: {
    insetInlineStart: 0,
    transformOrigin: "bottom left",
  },
  menuEnd: {
    insetInlineEnd: 0,
    transformOrigin: "bottom right",
  },
  item: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.xxs,
    minWidth: 0,
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.md,
    backgroundColor: {
      default: "transparent",
      ":hover": theme.surfaceHover,
      ":focus": theme.surfaceHover,
    },
    textAlign: "start",
    cursor: "pointer",
  },
  itemLabel: {
    color: theme.text,
    fontSize: fontSize.sm,
  },
  itemDetail: {
    maxWidth: "100%",
    color: theme.textMuted,
    fontSize: fontSize.xs,
  },
});
