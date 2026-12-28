/**
 * `SettingsField`, one row of a settings panel: the setting's name and description on the left, its
 * control on the right. Rows after the first are divided by a line.
 */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useId } from "react";
import { styled } from "../../base/style/styled.ts";
import { fontSize, fontWeight, lineHeight, space, theme } from "../../base/style/theme.stylex.ts";
import type { RowFieldProps } from "../../ui/control-props.ts";

export interface SettingsFieldProps {
  label: string;
  description?: ReactNode;
  /** `wide` puts the control under the text at full width, for text fields. */
  layout?: "inline" | "wide";
  /** Draws the control, which takes the props it is given. */
  control: (field: RowFieldProps) => ReactNode;
}

export function SettingsField({
  label,
  description,
  layout = "inline",
  control,
}: SettingsFieldProps) {
  const base = useId();
  const field = {
    id: `${base}c`,
    labelledBy: `${base}l`,
    describedBy: description ? `${base}d` : undefined,
  };
  return (
    <div {...styled("settings-field", styles.row, layout === "wide" && styles.wide)}>
      <div {...stylex.props(styles.text, layout === "wide" && styles.wideText)}>
        <label id={field.labelledBy} htmlFor={field.id} {...stylex.props(styles.label)}>
          {label}
        </label>
        {description && (
          <p id={field.describedBy} {...stylex.props(styles.description)}>
            {description}
          </p>
        )}
      </div>
      <div {...stylex.props(layout === "wide" ? styles.wideControl : styles.control)}>
        {control(field)}
      </div>
    </div>
  );
}

const styles = stylex.create({
  row: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.lg,
    rowGap: space.sm,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderTopWidth: { default: 1, ":first-child": 0 },
    borderTopStyle: "solid",
    borderTopColor: theme.border,
  },
  wide: {
    flexDirection: "column",
    alignItems: "stretch",
  },
  text: {
    display: "flex",
    flexDirection: "column",
    gap: space.xxs,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "240px",
    minWidth: 0,
  },
  /** In a column, a flex basis is a height: let the text take only the height it needs. */
  wideText: {
    flexBasis: "auto",
  },
  label: {
    color: theme.text,
    fontSize: fontSize.sm,
    fontWeight: fontWeight.medium,
    lineHeight: lineHeight.snug,
  },
  description: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.xs,
    lineHeight: lineHeight.normal,
  },
  control: {
    flexShrink: 0,
  },
  wideControl: {
    minWidth: 0,
  },
});
