/**
 * `SessionStatusIcon`, a session's status as a Lucide icon whose shape and color both carry it, for
 * places where the status stands alone. Its colors match the presence dots on `SessionAvatar`.
 */
import * as stylex from "@stylexjs/stylex";
import type { SessionStatus } from "../../protocol/ws-ui.ts";
import { AppIcon, type AppIconName } from "../controls/app-icon.tsx";
import { duration, theme } from "../style/theme.stylex.ts";

/** The words for a status, as menus and tooltips show them. */
export function formatStatus(status: SessionStatus): string {
  if (status === "waiting_permission") return "needs permission";
  if (status === "waiting_input") return "needs input";
  if (status === "disconnected") return "reconnecting";
  return status;
}

const icons: Record<SessionStatus, AppIconName> = {
  connecting: "pending",
  idle: "done",
  running: "running",
  waiting_permission: "permission",
  waiting_input: "input",
  disconnected: "offline",
  ended: "terminate",
  error: "failed",
};

/**
 * A session's status icon. `unread` draws a finished session in the accent until it is seen.
 * `decorative` hides it from screen readers where the status is also written out beside it.
 */
export function SessionStatusIcon({
  status,
  unread = false,
  decorative = false,
  size = 14,
}: {
  status: SessionStatus;
  unread?: boolean;
  decorative?: boolean;
  size?: number;
}) {
  const style = stylex.props(
    styles.icon,
    colors[status],
    unread && status === "idle" && styles.unread,
    status === "running" && styles.spin,
  );
  const icon = <AppIcon name={icons[status]} size={size} />;
  if (decorative) {
    return (
      <span aria-hidden="true" {...style}>
        {icon}
      </span>
    );
  }
  return (
    <span role="img" aria-label={formatStatus(status)} title={formatStatus(status)} {...style}>
      {icon}
    </span>
  );
}

const spin = stylex.keyframes({
  to: { transform: "rotate(360deg)" },
});

const styles = stylex.create({
  icon: {
    display: "inline-flex",
    flexShrink: 0,
  },
  unread: {
    color: theme.accent,
  },
  spin: {
    animationName: spin,
    animationDuration: duration.live,
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
});

const colors = stylex.create({
  connecting: { color: theme.accent },
  idle: { color: theme.textMuted },
  running: { color: theme.accent },
  waiting_permission: { color: theme.warning },
  waiting_input: { color: theme.warning },
  disconnected: { color: theme.warning },
  ended: { color: theme.textMuted },
  error: { color: theme.error },
});
