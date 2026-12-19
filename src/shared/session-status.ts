/** Questions about a session's status that the server and the browser both ask. */
import type { SessionStatus } from "../protocol/ws-ui.ts";

/** Whether a session is stopped on a permission or input request only the user can answer. */
export function waitsForUser(status: SessionStatus): boolean {
  return status === "waiting_permission" || status === "waiting_input";
}

/** Whether a session's agent is gone, ended or failed, so the session is a read-only transcript. */
export function isStopped(status: SessionStatus): status is "ended" | "error" {
  return status === "ended" || status === "error";
}
