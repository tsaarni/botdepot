/**
 * The Pi (`@openma/pi-acp`) extension: mid-turn steering delivery via queue snapshots, per-message
 * cost accumulation, and inclusive message-id fork/rewind (`_meta.jetbrains.air.fork`).
 * See `docs/acp-capabilities-pi.md`.
 */
import { type AgentExtension, type AgentHooks, record } from "./agent-extension.ts";

/** The `pi` object of a `_meta` field. */
function piMeta(meta: unknown): Record<string, unknown> | undefined {
  return record(record(meta)?.pi);
}

/** The `messageId` field on unstable ACP message/thought chunks. */
function chunkMessageId(update: unknown): string | undefined {
  const id = record(update)?.messageId;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

export const piExtension: AgentExtension = {
  id: "pi",
  match(init) {
    return piMeta(init.agentCapabilities?._meta) !== undefined;
  },
  open(init) {
    // §1 & §3: inclusive fork by assistant message id (`_meta.jetbrains.air.fork`, version 1).
    const airFork = record(
      record(record(record(init.agentCapabilities?._meta)?.jetbrains)?.air)?.fork,
    );
    const forkByMessage = airFork?.version === 1;
    /** Latest streaming chunk `messageId` per ACP session, before `assistant_message` closes it. */
    const activeMessage = new Map<string, string>();
    /** Last completed forkable assistant `messageId` per ACP session. */
    const lastAssistantMessage = new Map<string, string>();

    const hooks: AgentHooks = {
      // §5: Pi reports pending steered messages via `session_info_update` `_meta.pi.event: "queue"`.
      reportsSteerDelivery: true,
      // §4: `usage_update.cost.amount` is per assistant message, not cumulative session cost.
      costIsPerMessage: true,
      // docs/acp-capabilities-pi.md §6: a PDF `blob` resource fails the prompt with -32602.
      textResourcesOnly: true,
      sessionUpdate(acpSessionId, update) {
        if (update.sessionUpdate === "session_info_update") {
          const meta = piMeta(update._meta);
          if (meta?.event === "queue" && Array.isArray(meta.steering)) {
            return [{ type: "steer_queue", remaining: meta.steering.length }];
          }
          return undefined;
        }
        if (
          forkByMessage &&
          (update.sessionUpdate === "agent_message_chunk" ||
            update.sessionUpdate === "agent_thought_chunk")
        ) {
          const msgId = chunkMessageId(update);
          if (msgId) activeMessage.set(acpSessionId, msgId);
          const meta = piMeta(update._meta);
          if (
            update.sessionUpdate === "agent_message_chunk" &&
            meta?.event === "assistant_message"
          ) {
            const id = msgId ?? activeMessage.get(acpSessionId);
            activeMessage.delete(acpSessionId);
            const stop = typeof meta.stopReason === "string" ? meta.stopReason : undefined;
            if (id && stop && stop !== "aborted" && stop !== "error") {
              lastAssistantMessage.set(acpSessionId, id);
            } else {
              lastAssistantMessage.delete(acpSessionId);
            }
            return [];
          }
        }
        return undefined;
      },
    };

    if (forkByMessage) {
      hooks.rewindPoint = (acpSessionId) => {
        const id = lastAssistantMessage.get(acpSessionId);
        return id ? { acpSessionId, cursorId: id } : undefined;
      };
      hooks.forkParams = (point) =>
        point.cursorId
          ? { _meta: { jetbrains: { air: { fork: { version: 1, messageId: point.cursorId } } } } }
          : {};
    }

    return hooks;
  },
};
