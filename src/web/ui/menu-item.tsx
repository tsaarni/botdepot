/** `MenuItem` and `MenuDivider`, the rows of a `role="menu"` popover. */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { focus } from "../base/style/focus.ts";
import { fontSize, lineHeight, radius, space, theme } from "../base/style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "./app-icon.tsx";

export interface MenuItemProps {
  icon: AppIconName;
  children: ReactNode;
  onClick: () => void;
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
  onClick,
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
      onClick={onClick}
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
