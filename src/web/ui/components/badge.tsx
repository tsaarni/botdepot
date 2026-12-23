/** `Badge`, a short label in a status color: on a tinted pill, or as plain text after a dot. */
import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { styled } from "../../base/style/styled.ts";
import { fontSize, fontWeight, radius, space, theme } from "../../base/style/theme.stylex.ts";
import { Dot } from "./dot.tsx";

/** The dot's color for each tone. */
const DOT_COLORS = {
  muted: theme.borderStrong,
  accent: theme.accent,
  success: theme.success,
  warning: theme.warning,
  error: theme.error,
};

type Tone = keyof typeof DOT_COLORS;

const isTone = (tone: unknown): tone is Tone =>
  typeof tone === "string" && Object.hasOwn(DOT_COLORS, tone);

/**
 * A missing or unknown `tone` is `muted`. `dot` replaces the pill with a dot: `true` for a filled
 * one, or a string with `hollow`, `pulse`, or both.
 */
export function Badge({
  tone,
  dot,
  children,
}: {
  tone?: string;
  dot?: string | boolean;
  children?: ReactNode;
}) {
  const known = isTone(tone) ? tone : "muted";
  if (dot === undefined || dot === false) {
    return <span {...styled("badge", styles.pill, styles[known])}>{children}</span>;
  }
  const look = String(dot).split(/\s+/);
  return (
    <span {...styled("badge", styles.state)}>
      <span {...stylex.props(styles.dot)}>
        <Dot
          color={DOT_COLORS[known]}
          hollow={look.includes("hollow")}
          pulse={look.includes("pulse")}
        />
      </span>
      {children}
    </span>
  );
}

const styles = stylex.create({
  pill: {
    display: "inline-block",
    paddingInline: space.sm,
    borderRadius: radius.full,
    fontSize: fontSize.xs,
    fontWeight: fontWeight.semibold,
    whiteSpace: "nowrap",
  },
  muted: { color: theme.textMuted, backgroundColor: theme.surfaceRaised },
  accent: { color: theme.accentStrong, backgroundColor: theme.accentSurface },
  success: {
    color: theme.success,
    backgroundColor: `color-mix(in srgb, ${theme.success} 15%, transparent)`,
  },
  warning: { color: theme.warning, backgroundColor: theme.warningSurface },
  error: { color: theme.error, backgroundColor: theme.errorSurface },
  state: {
    color: theme.text,
    fontWeight: fontWeight.medium,
    whiteSpace: "nowrap",
  },
  dot: {
    marginInlineEnd: space.sm,
  },
});
