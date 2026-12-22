/** `formatStatus`, the words for a session status. */
import type { SessionStatus } from "../../../protocol/ws-ui.ts";

/** The words for a status, as menus, tooltips, and the hover card show them. */
export function formatStatus(status: SessionStatus): string {
  if (status === "waiting_permission") return "needs permission";
  if (status === "waiting_input") return "needs input";
  if (status === "disconnected") return "reconnecting";
  return status;
}
