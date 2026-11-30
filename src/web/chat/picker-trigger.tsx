/** Quiet composer button that names a picker's current choice and opens its popover. */
import * as stylex from "@stylexjs/stylex";
import type { RefObject } from "react";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { focus } from "../style/focus.ts";
import { styled } from "../style/styled.ts";
import {
  duration,
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  sizes,
  space,
  theme,
  when,
} from "../style/theme.stylex.ts";

export interface PickerTriggerProps {
  /** Semantic class name, such as `model-trigger`. */
  name: string;
  icon: AppIconName;
  label: string;
  /** Muted values after the label, such as the model's effort. */
  detail?: string;
  /** Names the option and its values, for screen readers and the tooltip. */
  ariaLabel: string;
  open: boolean;
  disabled: boolean;
  /** Show only the icon on a small screen. */
  iconOnlyWhenSmall?: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}

export function PickerTrigger({
  name,
  icon,
  label,
  detail,
  ariaLabel,
  open,
  disabled,
  iconOnlyWhenSmall = false,
  buttonRef,
  onClick,
}: PickerTriggerProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      disabled={disabled}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={ariaLabel}
      title={ariaLabel}
      onClick={onClick}
      {...styled(name, styles.trigger, focus.ring, open && styles.triggerOpen)}
    >
      <span aria-hidden="true" {...stylex.props(styles.icon)}>
        <AppIcon name={icon} />
      </span>
      <span {...stylex.props(styles.label, iconOnlyWhenSmall && styles.hiddenWhenSmall)}>
        {label}
      </span>
      {detail && <span {...stylex.props(styles.detail, styles.hiddenWhenSmall)}>{detail}</span>}
      <AppIcon name="down" size={12} />
    </button>
  );
}

const styles = stylex.create({
  trigger: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    maxWidth: "100%",
    minHeight: sizes.controlSmall,
    paddingBlock: space.xxs,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: radius.md,
    backgroundColor: { default: "transparent", ":hover": theme.surfaceHover },
    color: { default: theme.textMuted, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.tight,
    cursor: { default: "pointer", ":disabled": "default" },
    opacity: { default: 1, ":disabled": 0.45 },
    transitionProperty: "background-color, color",
    transitionDuration: duration.fast,
  },
  triggerOpen: {
    backgroundColor: theme.surfaceHover,
    color: theme.text,
  },
  icon: {
    display: "inline-flex",
    flexShrink: 0,
    color: theme.accent,
  },
  label: {
    color: theme.textBody,
    fontWeight: fontWeight.medium,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  detail: {
    color: theme.textMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  hiddenWhenSmall: {
    display: { default: "inline", [when.smallScreen]: "none" },
  },
});
