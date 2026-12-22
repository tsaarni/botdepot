/** `PresenceDot`, a small dot that shows what a session is doing, pulsing while it is busy. */
import * as stylex from "@stylexjs/stylex";
import type { SessionStatus } from "../../../protocol/ws-ui.ts";
import { duration, theme } from "../../base/style/theme.stylex.ts";
import { formatStatus } from "./status-label.ts";

interface Dot {
  color: string;
  hollow?: true;
  pulse?: true;
}

/** The dot for each status: a fill or ring in a color, pulsing while busy. */
const DOTS: Record<SessionStatus, Dot> = {
  idle: { color: theme.success },
  connecting: { color: theme.accent, hollow: true, pulse: true },
  running: { color: theme.accent, pulse: true },
  waiting_permission: { color: theme.warning },
  waiting_input: { color: theme.warning },
  disconnected: { color: theme.warning, hollow: true },
  ended: { color: theme.borderStrong, hollow: true },
  error: { color: theme.error },
};

/** Pixel size of the dot. */
const DOT_SIZE = 8;

/**
 * A session's presence dot, labeled for screen readers with the status in words. `unread` marks a
 * finished session not yet seen; an idle, seen session's agent is running and ready (green).
 */
export function PresenceDot({
  status,
  unread = false,
}: {
  status: SessionStatus;
  unread?: boolean;
}) {
  const dot: Dot = status === "idle" && unread ? { color: theme.accent } : DOTS[status];
  const label = status === "idle" && unread ? "finished, unread" : formatStatus(status);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      {...stylex.props(
        styles.dot(dot.color),
        dot.hollow && styles.dotHollow,
        dot.pulse && (dot.hollow ? styles.dotPulseHollow : styles.dotPulse),
      )}
    />
  );
}

const pulseFill = stylex.keyframes({
  "0%, 100%": {
    borderColor: theme.accentStrong,
    backgroundColor: theme.accentStrong,
  },
  "50%": {
    borderColor: theme.accentSurface,
    backgroundColor: theme.accentSurface,
  },
});

const pulseRing = stylex.keyframes({
  "0%, 100%": {
    borderColor: theme.accentStrong,
  },
  "50%": {
    borderColor: theme.accentSurface,
  },
});

const styles = stylex.create({
  dot: (color: string) => ({
    display: "inline-block",
    flexShrink: 0,
    verticalAlign: "middle",
    boxSizing: "border-box",
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: "50%",
    borderWidth: 1.5,
    borderStyle: "solid",
    borderColor: color,
    backgroundColor: color,
  }),
  dotHollow: {
    backgroundColor: "transparent",
  },
  // Swing from the strongest accent to its pale surface tone, so a working session is easy to spot.
  dotPulse: {
    animationName: { default: pulseFill, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: duration.live,
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
  dotPulseHollow: {
    animationName: { default: pulseRing, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: duration.live,
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
});
