/** `SettingsSection`, one titled group of the settings page: a heading, a line on what it covers, and a panel of rows. */
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useId } from "react";
import { styled } from "../../base/style/styled.ts";
import {
  fontSize,
  fontWeight,
  lineHeight,
  radius,
  space,
  theme,
} from "../../base/style/theme.stylex.ts";

export interface SettingsSectionProps {
  title: string;
  description?: ReactNode;
  /** Shown between the description and the panel, such as a security warning. */
  notice?: ReactNode;
  children: ReactNode;
}

export function SettingsSection({ title, description, notice, children }: SettingsSectionProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} {...styled("settings-section", styles.section)}>
      <h2 id={id} {...stylex.props(styles.title)}>
        {title}
      </h2>
      {description && <p {...stylex.props(styles.description)}>{description}</p>}
      {notice}
      <div {...stylex.props(styles.panel)}>{children}</div>
    </section>
  );
}

const styles = stylex.create({
  section: {
    display: "flex",
    flexDirection: "column",
    gap: space.sm,
  },
  title: {
    margin: 0,
    color: theme.text,
    fontSize: fontSize.lg,
    fontWeight: fontWeight.semibold,
    lineHeight: lineHeight.tight,
  },
  description: {
    margin: 0,
    color: theme.textMuted,
    fontSize: fontSize.sm,
    lineHeight: lineHeight.normal,
  },
  panel: {
    display: "flex",
    flexDirection: "column",
    marginTop: space.xs,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: theme.border,
    borderRadius: radius.lg,
    backgroundColor: theme.surface,
  },
});
