/** Reusable collapsible disclosure control with lazy body mounting in inline, card, and bar variants. */

import type { StyleXStyles } from "@stylexjs/stylex";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useState } from "react";
import { focus } from "../style/focus.ts";
import { duration, fontSize, lineHeight, radius, space, theme } from "../style/theme.stylex.ts";
import { AppIcon } from "./app-icon.tsx";

export type DisclosureVariant = "inline" | "card" | "bar";

export interface DisclosureProps {
  /** Content rendered inside the clickable header row. */
  summary: ReactNode;
  /** Collapsible body, mounted lazily only when expanded. */
  children?: ReactNode;
  variant?: DisclosureVariant;
  /** Controlled expanded state; omit to manage state internally. */
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Optional replacement for the default chevron icon (e.g. a live activity dot). */
  leading?: ReactNode;
  /** When true, renders the header as non-interactive and hides the body. */
  disabled?: boolean;
  /** A card's edge color: `error` marks a failed tool call even while it is folded. */
  tone?: "default" | "error";
  /** Extra styles for the header row, such as a narrower width than the body. */
  toggleStyle?: StyleXStyles;
}

export function Disclosure({
  summary,
  children,
  variant = "inline",
  expanded: controlledExpanded,
  defaultExpanded = false,
  onExpandedChange,
  leading,
  disabled = false,
  tone = "default",
  toggleStyle,
}: DisclosureProps) {
  const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
  const isControlled = controlledExpanded !== undefined;
  const isExpanded = isControlled ? controlledExpanded : uncontrolledExpanded;

  function toggle() {
    if (disabled) return;
    const next = !isExpanded;
    if (!isControlled) setUncontrolledExpanded(next);
    onExpandedChange?.(next);
  }

  return (
    <div
      {...stylex.props(
        styles.wrap,
        variant === "card" && styles.wrapCard,
        variant === "card" && tone === "error" && styles.wrapError,
      )}
    >
      <button
        type="button"
        disabled={disabled}
        aria-expanded={disabled ? undefined : isExpanded}
        onClick={toggle}
        {...stylex.props(
          styles.toggle,
          focus.ring,
          variant === "inline" && styles.toggleInline,
          variant === "card" && styles.toggleCard,
          variant === "bar" && styles.toggleBar,
          disabled && styles.toggleDisabled,
          toggleStyle,
        )}
      >
        {leading !== undefined ? (
          leading
        ) : (
          <span
            aria-hidden="true"
            {...stylex.props(styles.chevron, isExpanded && styles.chevronOpen)}
          >
            <AppIcon name="next" />
          </span>
        )}
        {summary}
      </button>

      {isExpanded && !disabled && children != null && (
        <div
          {...stylex.props(
            variant === "inline" && styles.bodyInline,
            variant === "card" && styles.bodyCard,
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

const styles = stylex.create({
  wrap: {
    display: "flex",
    flexDirection: "column",
    gap: space.xs,
  },
  wrapCard: {
    gap: 0,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.md,
    fontSize: fontSize.xs,
  },
  wrapError: {
    borderColor: theme.errorBorder,
  },
  toggle: {
    display: "flex",
    alignItems: "center",
    gap: space.sm,
    /** No hover box: the summary text darkens instead. */
    backgroundColor: "transparent",
    borderWidth: 0,
    color: { default: theme.textMuted, ":hover": theme.text },
    transitionProperty: "color",
    transitionDuration: duration.fast,
    fontFamily: "inherit",
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
    cursor: "pointer",
    textAlign: "left",
  },
  /** The chevron sits on the text edge. */
  toggleInline: {
    display: "inline-flex",
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingBlock: space.xs,
    paddingInline: 0,
    borderRadius: radius.sm,
  },
  toggleCard: {
    width: "100%",
    /** A card's one-line summary truncates; only its body sets how wide the card grows. */
    contain: "inline-size",
    paddingBlock: space.xs,
    paddingInline: space.md,
    borderRadius: radius.md,
  },
  toggleBar: {
    width: "100%",
    paddingBlock: space.xxs,
    paddingInline: space.xs,
    borderRadius: radius.sm,
  },
  toggleDisabled: {
    cursor: "default",
    color: theme.textMuted,
  },
  chevron: {
    display: "inline-flex",
    flexShrink: 0,
    color: "inherit",
    transitionProperty: "transform",
    transitionDuration: duration.fast,
    transitionTimingFunction: "ease-out",
  },
  chevronOpen: {
    transform: "rotate(90deg)",
  },
  /** Steps start on the same left edge as the text around them, without an indent. */
  bodyInline: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  bodyCard: {
    paddingInline: space.md,
    paddingBottom: space.sm,
  },
});
