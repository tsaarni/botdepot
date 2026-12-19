/** Questions about a session's status that the server and the browser both ask. */
import type { SessionStatus } from "../protocol/ws-ui.ts";

/** Whether a session is stopped on a permission or input request only the user can answer. */
export function waitsForUser(status: SessionStatus): boolean {
  return status === "waiting_permission" || status === "waiting_input";
}
