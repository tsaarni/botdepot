/** Quiet composer button that names a picker's current choice and opens its popover. */

import * as stylex from "@stylexjs/stylex";
import type { RefObject } from "react";
import { AppIcon, type AppIconName } from "../../base/controls/app-icon.tsx";
import { looks } from "../../base/controls/looks.ts";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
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
} from "../../base/style/theme.stylex.ts";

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
  /** Show only the icon in a narrow app column. */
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
  iconOnlyWhenSmall = false,
  buttonRef,
  onClick,
}: PickerTriggerProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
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
      <span
        {...stylex.props(looks.truncate, styles.label, iconOnlyWhenSmall && styles.hiddenWhenSmall)}
      >
        {label}
      </span>
      {detail && (
        <span {...stylex.props(looks.truncate, styles.detail, styles.hiddenWhenSmall)}>
          {detail}
        </span>
      )}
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
    cursor: "pointer",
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
  },
  detail: {
    color: theme.textMuted,
  },
  hiddenWhenSmall: {
    display: { default: "inline", [when.narrowApp]: "none" },
  },
});
