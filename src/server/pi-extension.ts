/**
 * The Pi (`@openma/pi-acp`) extension: mid-turn steering delivery via queue snapshots.
 * See `docs/acp-capabilities-pi.md`.
 */
import { type AgentExtension, record } from "./agent-extension.ts";

/** The `pi` object of a `_meta` field. */
function piMeta(meta: unknown): Record<string, unknown> | undefined {
  return record(record(meta)?.pi);
}

export const piExtension: AgentExtension = {
  id: "pi",
  match(init) {
    return piMeta(init.agentCapabilities?._meta) !== undefined;
  },
  open() {
    return {
      // §5: Pi reports pending steered messages via `session_info_update` `_meta.pi.event: "queue"`.
      reportsSteerDelivery: true,
      // §4: `usage_update.cost.amount` is per assistant message, not cumulative session cost.
      costIsPerMessage: true,
      sessionUpdate(_acpSessionId, update) {
        if (update.sessionUpdate !== "session_info_update") return undefined;
        const meta = piMeta(update._meta);
        if (meta?.event === "queue" && Array.isArray(meta.steering)) {
          return [{ type: "steer_queue", remaining: meta.steering.length }];
        }
        return undefined;
      },
    };
  },
};
