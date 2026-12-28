/** `PresenceDot`, a small dot that shows what a session is doing, pulsing while it is busy. */
import type { SessionStatus } from "../../../protocol/ws-ui.ts";
import { theme } from "../../base/style/theme.stylex.ts";
import { Dot } from "../../ui/dot.tsx";
import { formatStatus } from "./status-label.ts";

interface DotLook {
  color: string;
  hollow?: true;
  pulse?: true;
}

/** The dot for each status: a fill or ring in a color, pulsing while busy. */
const DOTS: Record<SessionStatus, DotLook> = {
  idle: { color: theme.success },
  connecting: { color: theme.accent, hollow: true, pulse: true },
  running: { color: theme.accent, pulse: true },
  waiting_permission: { color: theme.warning },
  waiting_input: { color: theme.warning },
  disconnected: { color: theme.warning, hollow: true },
  ended: { color: theme.borderStrong, hollow: true },
  error: { color: theme.error },
};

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
  const look: DotLook = status === "idle" && unread ? { color: theme.accent } : DOTS[status];
  const label = status === "idle" && unread ? "finished, unread" : formatStatus(status);
  return <Dot {...look} label={label} />;
}
