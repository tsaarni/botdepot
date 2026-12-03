/**
 * The Kiro CLI (V3 engine) extension: Approve for me, rewind by message id, context and credit
 * usage, remembered permission scopes, and compaction. See `docs/acp-capabilities-kiro.md`.
 */
import type { PermissionScope } from "../protocol/ws-ui.ts";
import type { AgentEvent } from "./agent-adapter.ts";
import { type AgentExtension, type AgentHooks, record } from "./agent-extension.ts";

/** The places Kiro can remember an "always" answer that BotDepot offers. */
const SCOPES: readonly PermissionScope[] = ["session", "workspace", "user"];

/** The `kiro` object of a `_meta` field. */
function kiroMeta(meta: unknown): Record<string, unknown> | undefined {
  return record(record(meta)?.kiro);
}

export const kiroExtension: AgentExtension = {
  id: "kiro",
  // §1 clientCapabilities: `approveForMeOption` adds the `approveForMe` config option.
  clientMeta: { kiro: { approveForMeOption: true } },
  match(init) {
    return kiroMeta(init.agentCapabilities?._meta) !== undefined;
  },
  open(init, conn) {
    const caps = kiroMeta(init.agentCapabilities?._meta);
    const methods = Array.isArray(caps?.extensionMethods) ? caps.extensionMethods : [];
    // §3 session/fork: advertised as `sessionCapabilities.fork._meta.kiro.messageId`.
    const forkByMessage =
      kiroMeta(record(init.agentCapabilities?.sessionCapabilities?.fork)?._meta)?.messageId ===
      true;
    /** The last message of each ACP session, which a fork just before the next prompt keeps. */
    const lastMessage = new Map<string, string>();

    const hooks: AgentHooks = {
      // §3 session/new: client steering documents join the system prompt, so the instructions
      // stay out of the conversation and the title Kiro derives from the first prompt. They are
      // not stored with the session, so `session/load` takes them again; a fork is loaded next.
      instructionsMeta(instructions, request) {
        if (request !== "new" && request !== "load") return undefined;
        return {
          kiro: {
            steering: [{ name: "botdepot", inclusion: "always", content: instructions }],
          },
        };
      },
      // §3 session/fork only writes the copy; Kiro's own client loads it next.
      loadAfterFork: true,
      // §8: `_session/steer` is handled but not in `extensionMethods`, and Kiro reports delivery
      // through `steering_queued` / `steering_injected` / `steering_cleared`.
      steer: "steer-ext",
      reportsSteerDelivery: true,
      // §3 session/load: `noReplay` skips the replay, `requireExisting` refuses an unknown id.
      reopenMeta: { kiro: { noReplay: true, requireExisting: true } },
      sessionUpdate(acpSessionId, update) {
        if (update.sessionUpdate !== "session_info_update") return undefined;
        return infoEvents(acpSessionId, kiroMeta(update._meta));
      },
      toolCall(meta) {
        // §5 tool calls: set when Approve for me let the call run without asking.
        return kiroMeta(meta)?.trustClassifierApproved === true ? { autoApproved: true } : {};
      },
      permissionPrompt(params) {
        const meta = kiroMeta(params._meta);
        const consent = record(meta?.consent);
        const offered = Array.isArray(consent?.scopes) ? consent.scopes : [];
        const scopes = SCOPES.filter((s) => offered.includes(s));
        // The request's tool call carries the command only as its title.
        const command = typeof meta?.command === "string" ? meta.command : undefined;
        return {
          ...(scopes.length > 0 ? { scopes } : {}),
          ...(params.toolCall?.rawInput === undefined && command ? { rawInput: { command } } : {}),
        };
      },
      permissionResponseMeta(decision) {
        // §5: `consent.scope` says where an allow_always or reject_always answer is kept.
        if (decision.outcome !== "selected" || !decision.scope) return undefined;
        return { kiro: { consent: { scope: decision.scope } } };
      },
      configOptions(options) {
        // §3 configOption ids: `thinking` is not an ACP category; it configures the model.
        return options.map((o) =>
          o.category === "thinking" ? { ...o, category: "model_config" } : o,
        );
      },
    };
    if (forkByMessage) {
      // Forking at a message keeps it and the rest of its turn.
      hooks.forkParams = (point) =>
        point.cursorId ? { _meta: { kiro: { messageId: point.cursorId } } } : {};
    }
    if (methods.includes("_kiro/session/compact")) {
      hooks.compact = async (sessionId) => {
        const res = await conn.request<{ success?: boolean }>("_kiro/session/compact", {
          sessionId,
        });
        // §2: `success: false` while a turn, subagent, or another compaction runs.
        if (res.success === false) throw new Error("the agent is busy; try again when it is idle");
      };
    }
    return hooks;

    /** Events for one `session_info_update`, by its `_meta.kiro.kind` (§4). */
    function infoEvents(
      acpSessionId: string,
      meta: Record<string, unknown> | undefined,
    ): AgentEvent[] | undefined {
      switch (meta?.kind) {
        case "user_message_id_assigned": {
          const before = lastMessage.get(acpSessionId);
          if (typeof meta.userMessageId === "string") {
            lastMessage.set(acpSessionId, meta.userMessageId);
          }
          return forkByMessage && before
            ? [{ type: "rewind_point", point: { acpSessionId, cursorId: before } }]
            : [];
        }
        case "turn_end":
          if (typeof meta.messageId === "string") lastMessage.set(acpSessionId, meta.messageId);
          return [];
        case "summarization_completed":
          // Forking at a message from before the summary fails with "Message … not found".
          lastMessage.delete(acpSessionId);
          return [{ type: "compacted" }];
        case "context_usage":
          return typeof meta.usagePercentage === "number"
            ? [{ type: "usage", usage: { context: { share: meta.usagePercentage / 100 } } }]
            : [];
        case "session_usage": {
          const credit = record(Array.isArray(meta.credits) ? meta.credits[0] : undefined);
          if (typeof credit?.usage !== "number") return [];
          const unit = credit.unitPlural ?? credit.unit;
          return [
            {
              type: "usage",
              usage: {
                cost: { amount: credit.usage, unit: typeof unit === "string" ? unit : "credits" },
              },
            },
          ];
        }
        case "steering_queued":
          return [];
        case "steering_injected":
          return typeof meta.messageId === "string"
            ? [{ type: "steer_status", ids: [meta.messageId], status: "delivered" }]
            : [];
        case "steering_cleared": {
          const ids = Array.isArray(meta.messageIds)
            ? meta.messageIds.filter((id): id is string => typeof id === "string")
            : [];
          return ids.length > 0 ? [{ type: "steer_status", ids, status: "dropped" }] : [];
        }
        default:
          return undefined;
      }
    }
  },
};
