/** Fixed-height footer of a picker that shows the description of the choice in view. */
import * as stylex from "@stylexjs/stylex";
import { styled } from "../../base/style/styled.ts";
import { fontSize, lineHeight, space, theme } from "../../base/style/theme.stylex.ts";

/**
 * Two lines for `text`, clamped, so hovering choices with longer or no descriptions never resizes
 * the popover. Screen readers get each description from its choice instead.
 */
export function DescriptionFooter({ text }: { text?: string }) {
  return (
    <div aria-hidden="true" {...styled("description-footer", styles.footer)}>
      <span {...stylex.props(styles.text)}>{text}</span>
    </div>
  );
}

const styles = stylex.create({
  footer: {
    flexShrink: 0,
    marginTop: space.xs,
    paddingTop: space.sm,
    paddingInline: space.sm,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  text: {
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    overflow: "hidden",
    height: `calc(2em * ${lineHeight.snug})`,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.snug,
  },
});
