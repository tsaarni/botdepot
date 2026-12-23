/** `Dot`, a small colored dot for a state: filled or a ring, pulsing while something runs. */
import * as stylex from "@stylexjs/stylex";
import { duration, theme } from "../../base/style/theme.stylex.ts";

/** Pixel size of the dot. */
const DOT_SIZE = 8;

/** Without a `label` the dot is hidden from screen readers; the text beside it must say the state. */
export function Dot({
  color,
  hollow = false,
  pulse = false,
  label,
}: {
  color: string;
  hollow?: boolean;
  pulse?: boolean;
  label?: string;
}) {
  return (
    <span
      {...(label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true })}
      {...stylex.props(
        styles.dot(color),
        hollow && styles.dotHollow,
        pulse && (hollow ? styles.dotPulseHollow : styles.dotPulse),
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
