/** `Menu`, a popover with a list of commands, and its rows, `MenuItem` and `MenuDivider`. */
import * as stylex from "@stylexjs/stylex";
import type { KeyboardEvent, ReactNode } from "react";
import { focusStep } from "../base/keys.ts";
import { focus } from "../base/style/focus.ts";
import { fontSize, lineHeight, radius, space, theme } from "../base/style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "./app-icon.tsx";
import { Popover } from "./popover.tsx";

export interface MenuProps {
  anchor: HTMLElement;
  /** Called on Escape, Tab, or a click outside. An item that ends the menu calls it in `onSelect`. */
  onClose: () => void;
  /** The menu's name for screen readers. */
  label: string;
  /** Semantic class name. */
  className?: string;
  children: ReactNode;
}

/**
 * A menu that hangs from `anchor`. It opens with its first enabled item focused, and the arrow
 * keys, Home, and End move between the items.
 */
export function Menu({ anchor, onClose, label, className = "menu", children }: MenuProps) {
  function onKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
    if (ev.key === "Tab") {
      ev.preventDefault();
      onClose();
      return;
    }
    const items = [
      ...ev.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
    ];
    if (!focusStep(ev.key, items)) return;
    ev.preventDefault();
    // React bubbles portal events through the owner's tree, where lists may handle arrows too.
    ev.stopPropagation();
  }

  return (
    <Popover
      anchor={anchor}
      onClose={onClose}
      role="menu"
      label={label}
      className={className}
      compact
      onKeyDown={onKeyDown}
    >
      {children}
    </Popover>
  );
}

export interface MenuItemProps {
  icon: AppIconName;
  children: ReactNode;
  onSelect: () => void;
  /** `danger` colors the row red; put it after a `MenuDivider`. */
  tone?: "default" | "danger";
  disabled?: boolean;
  title?: string;
  /** Ends the row with a chevron for an item that opens a page of the menu. */
  opensPage?: boolean;
  "data-ui-spot"?: string;
}

export function MenuItem({
  icon,
  children,
  onSelect,
  tone = "default",
  disabled,
  title,
  opensPage = false,
  "data-ui-spot": uiSpot,
}: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      title={title}
      data-ui-spot={uiSpot}
      onClick={onSelect}
      {...stylex.props(styles.item, tone === "danger" && styles.danger, focus.ring)}
    >
      <AppIcon name={icon} size={14} />
      <span {...stylex.props(styles.label)}>{children}</span>
      {opensPage && <AppIcon name="next" size={14} />}
    </button>
  );
}

export function MenuDivider({ flush = false }: { flush?: boolean }) {
  return <hr {...stylex.props(styles.divider, flush && styles.flush)} />;
}

const styles = stylex.create({
  item: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    paddingBlock: space.xs,
    paddingInline: space.sm,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: { default: "transparent", ":hover:enabled": theme.surfaceHover },
    color: { default: theme.textBody, ":hover:enabled": theme.text },
    opacity: { default: 1, ":disabled": 0.45 },
    fontFamily: "inherit",
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
    whiteSpace: "nowrap",
    cursor: { default: "pointer", ":disabled": "default" },
    textAlign: "left",
  },
  danger: {
    color: { default: theme.error, ":hover:enabled": theme.error },
    backgroundColor: { default: "transparent", ":hover:enabled": theme.errorSurface },
  },
  label: {
    flexGrow: 1,
  },
  divider: {
    height: 1,
    borderWidth: 0,
    backgroundColor: theme.border,
    marginBlock: space.xs,
    marginInline: space.xs,
  },
  flush: {
    marginBlock: 0,
    marginInline: 0,
  },
});
