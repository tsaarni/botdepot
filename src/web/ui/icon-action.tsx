/**
 * `IconAction`, a quiet icon-only button for actions inside the conversation (copy, rewind, open):
 * no background or border, a muted icon that takes the text color on hover, and its name as the
 * tooltip and accessible label.
 */
import * as stylex from "@stylexjs/stylex";
import type { MouseEvent } from "react";
import { focus } from "../base/style/focus.ts";
import { styled } from "../base/style/styled.ts";
import { duration, radius, sizes, theme } from "../base/style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "./app-icon.tsx";

export interface IconActionProps {
  icon: AppIconName;
  /** The action's name, shown as the tooltip and read by screen readers. */
  label: string;
  onClick: (ev: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  /** Whether the controlled section or panel is expanded (`aria-expanded`). */
  expanded?: boolean;
  /** Whether the toggle this button controls is on (`aria-pressed`); the icon keeps the text color. */
  pressed?: boolean;
  /** `danger` turns the icon red on hover, for a destructive action. */
  tone?: "default" | "danger";
  className?: string;
}

export function IconAction({
  icon,
  label,
  onClick,
  disabled,
  expanded,
  pressed,
  tone = "default",
  className = "icon-action",
}: IconActionProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={expanded}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      {...styled(className, styles.button, tone === "danger" && styles.danger, focus.ring)}
    >
      <AppIcon name={icon} />
    </button>
  );
}

const styles = stylex.create({
  button: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: sizes.controlSmall,
    height: sizes.controlSmall,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: {
      default: theme.textMuted,
      ":is(:enabled:hover)": theme.text,
      ":is([aria-pressed=true])": theme.text,
    },
    opacity: { default: 1, ":disabled": 0.45 },
    cursor: { default: "pointer", ":disabled": "default" },
    transitionProperty: "color",
    transitionDuration: duration.fast,
  },
  danger: {
    color: { default: theme.textMuted, ":is(:enabled:hover)": theme.error },
  },
});
