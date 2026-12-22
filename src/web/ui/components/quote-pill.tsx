/** The floating Quote pill shown over selected chat text and selected file lines. */
import * as stylex from "@stylexjs/stylex";
import { AppIcon } from "../../base/controls/app-icon.tsx";
import { focus } from "../../base/style/focus.ts";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  layer,
  radius,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";

export interface QuotePillProps {
  /** Center of the pill's top edge, in px: viewport coordinates when `fixed`, else relative to the positioned parent. */
  top: number;
  left: number;
  fixed?: boolean;
  title?: string;
  onQuote: () => void;
}

/** A pill-shaped Quote button; pressing it keeps the page's text selection. */
export function QuotePill({ top, left, fixed = false, title, onQuote }: QuotePillProps) {
  return (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onQuote}
      style={{ top, left }}
      {...styled("quote-pill", styles.pill, fixed && styles.fixed, focus.ring)}
    >
      <AppIcon name="quote" size={13} />
      Quote
    </button>
  );
}

const styles = stylex.create({
  pill: {
    position: "absolute",
    transform: "translateX(-50%)",
    zIndex: layer.popover,
    display: "inline-flex",
    alignItems: "center",
    gap: space.xs,
    height: 28,
    paddingBlock: 0,
    paddingInline: space.sm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: theme.borderControl, ":hover": theme.borderStrong },
    borderRadius: radius.full,
    backgroundColor: { default: theme.surface, ":hover": theme.surfaceHover },
    color: { default: theme.textBody, ":hover": theme.text },
    fontFamily: theme.sans,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.medium,
    whiteSpace: "nowrap",
    boxShadow: theme.shadowRaised,
    cursor: "pointer",
  },
  fixed: {
    position: "fixed",
  },
});
