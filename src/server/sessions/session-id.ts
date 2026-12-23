/** `newSessionId`, which picks random session ids. */
import { randomBytes } from "node:crypto";

/** A new random 8-character hex session id not in `existing`. */
export function newSessionId(existing: ReadonlySet<string> | ReadonlyMap<string, unknown>): string {
  for (;;) {
    const id = randomBytes(4).toString("hex");
    if (!existing.has(id)) return id;
  }
}
