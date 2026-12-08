/**
 * `SessionAvatar`, a session's glyph-on-a-tile avatar, the same wherever the session appears, with
 * an optional presence dot for its status.
 */
import * as stylex from "@stylexjs/stylex";
import type { SessionStatus } from "../../protocol/ws-ui.ts";
import {
  AVATAR_CORNER,
  AVATAR_GLYPHS,
  AVATAR_HUES,
  AVATAR_STROKE,
  type AvatarPath,
  sessionAvatar,
} from "../../shared/session-avatar.ts";
import { duration, theme } from "../style/theme.stylex.ts";
import { formatStatus } from "./session-status-icon.tsx";

/** One glyph path as SVG: filled paths get a round-join stroke that softens their corners. */
function GlyphPath({ path }: { path: AvatarPath }) {
  if (path.paint === "line") {
    return <path d={path.d} fill="none" strokeWidth={AVATAR_STROKE} strokeLinejoin="round" />;
  }
  return (
    <path
      d={path.d}
      fillRule={path.paint === "holes" ? "evenodd" : undefined}
      strokeWidth={AVATAR_CORNER}
      strokeLinejoin="round"
    />
  );
}

/** The presence dot for each status: a fill or ring in a color, pulsing while busy. */
const DOTS: Record<SessionStatus, { color: string; hollow?: true; pulse?: true } | undefined> = {
  idle: undefined,
  connecting: { color: theme.accent, hollow: true, pulse: true },
  running: { color: theme.accent, pulse: true },
  waiting_permission: { color: theme.warning },
  waiting_input: { color: theme.warning },
  disconnected: { color: theme.warning, hollow: true },
  ended: { color: theme.borderStrong, hollow: true },
  error: { color: theme.error },
};

/**
 * The avatar of the session with `sessionId`, `size` pixels square. The glyph is decorative: the
 * session's name always appears beside it. With `status`, a presence dot on its corner shows what
 * the session is doing, labeled for screen readers with the status in words (the places that show it
 * also say it in words: a tooltip, the hover card, or a metadata line); `unread` marks a finished session not
 * yet seen. An ended session's avatar dims. The dot's ring takes `--presence-ring` (default: the
 * canvas), which a container on another surface sets to its own background.
 */
export function SessionAvatar({
  sessionId,
  size = 16,
  status,
  unread = false,
}: {
  sessionId: string;
  size?: number;
  status?: SessionStatus;
  unread?: boolean;
}) {
  const { glyph, hue, polarity } = sessionAvatar(sessionId);
  const angle = AVATAR_HUES[hue];
  const tile = (
    <svg
      aria-hidden="true"
      viewBox="-10 -10 20 20"
      width={size}
      height={size}
      {...stylex.props(
        styles.tile,
        polarity === "solid" ? styles.solid(angle) : styles.tint(angle),
        status === "ended" && styles.dimmed,
      )}
    >
      <g fill="currentColor" stroke="currentColor">
        {AVATAR_GLYPHS[glyph].paths.map((path) => (
          <GlyphPath key={path.d} path={path} />
        ))}
      </g>
    </svg>
  );
  if (!status) return tile;
  const dot = status === "idle" && unread ? { color: theme.accent } : DOTS[status];
  const label = status === "idle" && unread ? "finished, unread" : formatStatus(status);
  return (
    <span {...stylex.props(styles.holder)}>
      {tile}
      {dot && (
        <span
          role="img"
          aria-label={label}
          {...stylex.props(
            styles.dot(Math.max(6, Math.round(size * 0.4)), dot.color),
            dot.hollow && styles.dotHollow,
            dot.pulse && (dot.hollow ? styles.dotPulseHollow : styles.dotPulse),
          )}
        />
      )}
    </span>
  );
}

const pulseFill = stylex.keyframes({
  "0%, 100%": {
    borderColor: theme.accentStrong,
    backgroundColor: theme.accentStrong,
  },
  "50%": {
    borderColor: theme.accentBorder,
    backgroundColor: theme.accentBorder,
  },
});

const pulseRing = stylex.keyframes({
  "0%, 100%": {
    borderColor: theme.accentStrong,
  },
  "50%": {
    borderColor: theme.accentBorder,
  },
});

const styles = stylex.create({
  tile: {
    flexShrink: 0,
    borderRadius: "25%",
    verticalAlign: "middle",
  },
  dimmed: {
    opacity: 0.55,
  },
  holder: {
    position: "relative",
    display: "inline-flex",
    flexShrink: 0,
    verticalAlign: "middle",
  },
  dot: (px: number, color: string) => ({
    position: "absolute",
    insetInlineEnd: -2,
    bottom: -2,
    boxSizing: "border-box",
    width: px,
    height: px,
    borderRadius: "50%",
    borderWidth: 1.5,
    borderStyle: "solid",
    borderColor: color,
    backgroundColor: color,
    boxShadow: `0 0 0 2px var(--presence-ring, ${theme.canvas})`,
  }),
  dotHollow: {
    backgroundColor: `var(--presence-ring, ${theme.canvas})`,
  },
  // Shift between accent tones instead of fading opacity, so the dot stays opaque over the tile.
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
  // Fixed lightness and chroma per theme and polarity, so every hue has the same contrast.
  tint: (angle: number) => ({
    color: `light-dark(oklch(0.52 0.11 ${angle}), oklch(0.76 0.08 ${angle}))`,
    backgroundColor: `light-dark(oklch(0.94 0.025 ${angle}), oklch(0.29 0.03 ${angle}))`,
  }),
  solid: (angle: number) => ({
    color: `light-dark(oklch(0.98 0.01 ${angle}), oklch(0.22 0.03 ${angle}))`,
    backgroundColor: `light-dark(oklch(0.56 0.11 ${angle}), oklch(0.72 0.09 ${angle}))`,
  }),
});
