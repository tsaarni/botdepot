/** `IconButton`, a button that shows only an icon and has its name as the tooltip and accessible label. */
import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import type { ComponentProps } from "react";
import { focus } from "../base/style/focus.ts";
import { styled } from "../base/style/styled.ts";
import { duration, radius, sizes, theme } from "../base/style/theme.stylex.ts";
import { AppIcon, type AppIconName } from "./app-icon.tsx";

export interface IconButtonProps
  extends Omit<
    ComponentProps<"button">,
    "aria-expanded" | "aria-label" | "aria-pressed" | "children" | "style" | "title"
  > {
  icon: AppIconName;
  /** The button's name, read by screen readers and shown as the tooltip. */
  label: string;
  /** The tooltip, when it says more than the name; `null` for none. */
  title?: string | null;
  /** `quiet` has no background on hover, for actions inside the conversation. */
  variant?: "default" | "quiet";
  /** `danger` turns the button red on hover, for a destructive action. */
  tone?: "default" | "danger";
  size?: "default" | "small";
  /** Width and height of the icon in px. */
  iconSize?: number;
  /** Whether the section or pane this button controls is open (`aria-expanded`). */
  expanded?: boolean;
  /** Whether the toggle this button controls is on (`aria-pressed`); the icon keeps the text color. */
  pressed?: boolean;
  /** Extra styles, such as a margin. */
  style?: StyleXStyles;
}

export function IconButton({
  icon,
  label,
  title = label,
  variant = "default",
  tone = "default",
  size = "small",
  iconSize,
  expanded,
  pressed,
  className = "icon-button",
  style,
  ...props
}: IconButtonProps) {
  return (
    <button
      type="button"
      {...props}
      title={title ?? undefined}
      aria-label={label}
      aria-expanded={expanded}
      aria-pressed={pressed}
      {...styled(
        className,
        styles.button,
        variant === "quiet" ? styles.quiet : styles.filled,
        tone === "danger" && (variant === "quiet" ? styles.quietDanger : styles.filledDanger),
        size === "default" && styles.large,
        focus.ring,
        style,
      )}
    >
      <AppIcon name={icon} size={iconSize} />
    </button>
  );
}

const pressedOn = ":is([aria-pressed=true])";

const styles = stylex.create({
  button: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: sizes.controlSmall,
    height: sizes.controlSmall,
    padding: 0,
    opacity: { default: 1, ":disabled": 0.45 },
    cursor: { default: "pointer", ":disabled": "default" },
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  filled: {
    borderWidth: 1,
    borderStyle: "solid",
    /** Transparent, not absent: forced-colors mode draws it, so the button keeps an edge. */
    borderColor: "transparent",
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text, [pressedOn]: theme.text },
  },
  filledDanger: {
    backgroundColor: { default: "transparent", ":hover": theme.errorSurface },
    color: { default: theme.textMuted, ":hover": theme.error },
  },
  quiet: {
    borderWidth: 0,
    borderRadius: radius.sm,
    backgroundColor: "transparent",
    color: {
      default: theme.textMuted,
      ":is(:enabled:hover)": theme.text,
      [pressedOn]: theme.text,
    },
  },
  quietDanger: {
    color: { default: theme.textMuted, ":is(:enabled:hover)": theme.error },
  },
  large: {
    width: sizes.control,
    height: sizes.control,
  },
});
