/**
 * The Kiro CLI (V3 engine) extension: Approve for me, rewind by message id, context and credit
 * usage, account limits, remembered permission scopes, compaction, steer notes, and hiding sub-agent text. See
 * `docs/acp-capabilities-kiro.md`.
 */
import type { PermissionScope, QuotaMeter, QuotaPool, ToolCallState } from "../protocol/ws-ui.ts";
import type { AgentEvent } from "./agent-adapter.ts";
import {
  type AgentExtension,
  type AgentHooks,
  nonEmpty,
  record,
  type ToolCallUpdateFields,
} from "./agent-extension.ts";

/**
 * The account's limits from a `_kiro/account/getUsage` answer (§2): one pool for the plan, one
 * meter per `usageBreakdowns` entry, resetting at `billingCycleReset` (`YYYY-MM-DD`). The percent is
 * computed from `used` and `limit`: `percentage` is a whole percent (3 for 3.84%). Empty when the
 * answer has no breakdowns.
 */
export function kiroQuotaPools(answer: unknown): QuotaPool[] {
  const data = record(answer, "data");
  const breakdowns = Array.isArray(data?.usageBreakdowns) ? data.usageBreakdowns : [];
  const resetsAt = nonEmpty(data?.billingCycleReset);
  const meters = breakdowns.flatMap((entry, i): QuotaMeter[] => {
    const b = record(entry);
    if (!b) return [];
    const used = typeof b.used === "number" ? b.used : undefined;
    const limit = typeof b.limit === "number" && b.hasLimit !== false ? b.limit : undefined;
    const usedPercent =
      used !== undefined && limit !== undefined && limit > 0
        ? Math.round((used / limit) * 1000) / 10
        : undefined;
    const label = nonEmpty(b.displayName) ?? nonEmpty(b.resourceType) ?? "Usage";
    return [
      {
        id: nonEmpty(b.resourceType)?.toLowerCase() ?? `usage-${i}`,
        label,
        ...(usedPercent !== undefined ? { usedPercent } : {}),
        ...(used !== undefined ? { used } : {}),
        ...(limit !== undefined ? { limit } : {}),
        unit: label.toLowerCase(),
        ...(resetsAt ? { resetsAt } : {}),
        ...(usedPercent !== undefined && usedPercent >= 100 ? { status: "exceeded" as const } : {}),
      },
    ];
  });
  if (meters.length === 0) return [];
  return [{ id: "plan", label: nonEmpty(data?.planName) ?? "Plan", meters }];
}

/** The places Kiro can remember an "always" answer that BotDepot offers. */
const SCOPES: readonly PermissionScope[] = ["session", "workspace", "user"];

/**
 * What Kiro's built-in search tools work on, which ACP leaves in `rawInput` (seen in session logs):
 * Grep Search `{ query, includePattern?, excludePattern?, caseSensitive? }`, File Search
 * `{ query }`, and List Directory `{ path, depth? }`. A listed directory becomes a standard
 * location, so it shows and opens like a read file.
 */
function searchInput(update: ToolCallUpdateFields): Partial<ToolCallState> {
  if (update.kind && update.kind !== "search") return {};
  const input = record(update.rawInput);
  const query = nonEmpty(input?.query);
  if (query) {
    const scope = nonEmpty(input?.includePattern);
    return { search: { query, ...(scope ? { scope } : {}) } };
  }
  const dir = nonEmpty(input?.path);
  return dir && "depth" in (input ?? {}) ? { locations: [{ path: dir }] } : {};
}

/**
 * The steer id BotDepot sent for a Kiro message id. §8: Kiro prefixes the `messageId` given to
 * `_session/steer` with `steer-` and reports the prefixed id in `steering_*` updates.
 */
function steerId(kiroId: string): string {
  return kiroId.startsWith("steer-") ? kiroId.slice("steer-".length) : kiroId;
}

/** A note the agent wrote about how it handled one steer. */
interface SteerNote {
  /** The id as the agent wrote it. */
  id: string;
  text: string;
}

/** The reply text to show and the notes taken out of it. */
export interface SteerNoteOutput {
  text: string;
  notes: SteerNote[];
}

const MARK = "[STEERING ";
const ID = /^([^\s:]+): /;
const ID_SO_FAR = /^[^\s:]*:?$/;

/**
 * Takes steer notes out of reply text as it streams in. §8: Kiro asks the agent to answer each
 * steer with a paragraph `[STEERING steer-<id>: <note>]`. A note counts only when it starts a line
 * outside a code fence, names an id `isKnown` accepts, and fills its paragraph up to a closing
 * `]`. Text that may still become a note is held back until it does or cannot.
 */
export class SteerNoteFilter {
  private held = "";
  private lineStart = true;
  private line = "";
  private inFence = false;
  private readonly isKnown: (id: string) => boolean;

  constructor(isKnown: (id: string) => boolean) {
    this.isKnown = isKnown;
  }

  /** Add reply text. */
  push(text: string): SteerNoteOutput {
    return this.run(this.held + text, false);
  }

  /** End the reply block: release held text and start the next block at a line start. */
  end(): SteerNoteOutput {
    const out = this.run(this.held, true);
    this.lineStart = true;
    this.line = "";
    this.inFence = false;
    return out;
  }

  private run(buf: string, final: boolean): SteerNoteOutput {
    this.held = "";
    const notes: SteerNote[] = [];
    let text = "";
    let i = 0;
    while (i < buf.length) {
      if (this.lineStart && !this.inFence && buf[i] === "[") {
        const match = this.match(buf.slice(i), final);
        if (match === "partial") {
          this.held = buf.slice(i);
          break;
        }
        if (match) {
          notes.push(match.note);
          i += match.length;
          continue;
        }
      }
      const ch = buf[i];
      text += ch;
      if (ch === "\n") {
        if (this.line.trimStart().startsWith("```")) this.inFence = !this.inFence;
        this.line = "";
        this.lineStart = true;
      } else {
        this.line += ch;
        this.lineStart = false;
      }
      i++;
    }
    return { text, notes };
  }

  /** The note at the start of `rest`, `"partial"` while more text may complete it, or null. */
  private match(
    rest: string,
    final: boolean,
  ): { note: SteerNote; length: number } | "partial" | null {
    if (rest.length < MARK.length) return !final && MARK.startsWith(rest) ? "partial" : null;
    if (!rest.startsWith(MARK)) return null;
    const after = rest.slice(MARK.length);
    const id = ID.exec(after);
    if (!id) return !final && ID_SO_FAR.test(after) ? "partial" : null;
    if (!this.isKnown(id[1])) return null;
    const bodyStart = MARK.length + id[0].length;
    const paragraphEnd = rest.indexOf("\n\n", bodyStart);
    if (paragraphEnd === -1 && !final) return "partial";
    const end = paragraphEnd === -1 ? rest.length : paragraphEnd;
    const body = rest.slice(bodyStart, end).trimEnd();
    if (!body.endsWith("]")) return null;
    return {
      note: { id: id[1], text: body.slice(0, -1).trim() },
      length: paragraphEnd === -1 ? end : end + 2,
    };
  }
}

export const kiroExtension: AgentExtension = {
  id: "kiro",
  // §1 clientCapabilities: `approveForMeOption` adds the `approveForMe` config option.
  // `hooks: { enabled, v2 }` lets Kiro run the agent's own hooks (agentSpawn, preToolUse, ...)
  // itself. Without `v2` Kiro asks the client for hooks through `_kiro/hooks/list`, which
  // BotDepot does not answer; without `hooks` Kiro runs no agent hooks at all.
  clientMeta: { kiro: { approveForMeOption: true, hooks: { enabled: true, v2: true } } },
  match(init) {
    return record(init.agentCapabilities?._meta, "kiro") !== undefined;
  },
  open(init, conn) {
    const caps = record(init.agentCapabilities?._meta, "kiro");
    const methods = Array.isArray(caps?.extensionMethods) ? caps.extensionMethods : [];
    // §3 session/fork: advertised as `sessionCapabilities.fork._meta.kiro.messageId`.
    const forkByMessage =
      record(init.agentCapabilities?.sessionCapabilities?.fork, "_meta", "kiro")?.messageId ===
      true;
    /** The last message of each ACP session, which a fork just before the next prompt keeps. */
    const lastMessage = new Map<string, string>();
    /** §8: the ids of steers Kiro queued, as Kiro reports them (`steer-<id>`). */
    const queuedSteers = new Set<string>();
    /** Per ACP session, the filter that takes steer notes out of the streamed reply. */
    const noteFilters = new Map<string, SteerNoteFilter>();

    /** Reply text and steer notes from one filter step, as events. */
    function noteEvents(out: SteerNoteOutput): AgentEvent[] {
      return [
        ...(out.text ? [{ type: "agent_message_delta", text: out.text } as const] : []),
        ...out.notes.map(
          (note) => ({ type: "steer_note", id: steerId(note.id), text: note.text }) as const,
        ),
      ];
    }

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
        // §9 sub-agents: a sub-agent's text streams on this session tagged with its
        // `agentSubtaskId`. BotDepot has no sub-agent view: its replies and thoughts are dropped
        // (the sub-agent tool call's `rawOutput` holds its report), and its tool calls show among
        // this agent's steps.
        if (
          (update.sessionUpdate === "agent_message_chunk" ||
            update.sessionUpdate === "agent_thought_chunk") &&
          record(update._meta, "kiro")?.agentSubtaskId !== undefined
        ) {
          return [];
        }
        if (update.sessionUpdate === "agent_message_chunk") {
          if (update.content.type !== "text") return undefined;
          let filter = noteFilters.get(acpSessionId);
          if (!filter) {
            filter = new SteerNoteFilter((id) => queuedSteers.has(id));
            noteFilters.set(acpSessionId, filter);
          }
          return noteEvents(filter.push(update.content.text));
        }
        if (update.sessionUpdate !== "session_info_update") return undefined;
        return infoEvents(acpSessionId, record(update._meta, "kiro"));
      },
      endAgentMessage(acpSessionId) {
        const filter = noteFilters.get(acpSessionId);
        return filter ? noteEvents(filter.end()) : [];
      },
      toolCall(update) {
        return {
          ...searchInput(update),
          // §5 tool calls: set when Approve for me let the call run without asking.
          ...(record(update._meta, "kiro")?.trustClassifierApproved === true
            ? { autoApproved: true as const }
            : {}),
        };
      },
      permissionPrompt(params) {
        const meta = record(params._meta, "kiro");
        const consent = record(meta?.consent);
        const offered = Array.isArray(consent?.scopes) ? consent.scopes : [];
        const scopes = SCOPES.filter((s) => offered.includes(s));
        // The request's tool call carries the command only as its title.
        const command = nonEmpty(meta?.command);
        // §9 (3.10.2): an MCP tool's request names it in `mcpTool.identity`.
        const identity = record(meta, "mcpTool", "identity");
        const server = nonEmpty(identity?.serverName);
        const name = nonEmpty(identity?.toolName);
        return {
          ...(scopes.length > 0 ? { scopes } : {}),
          ...(params.toolCall?.rawInput === undefined && command ? { command } : {}),
          ...(server && name ? { mcpTool: { server, name } } : {}),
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
    // §2: `getUsage` is handled but missing from the advertised `extensionMethods`.
    hooks.quota = async (sessionId) => {
      const res = await conn.request<{ success?: boolean; message?: string }>(
        "_kiro/account/getUsage",
        { sessionId },
      );
      if (res.success === false) throw new Error(res.message || "the agent could not read usage");
      return kiroQuotaPools(res);
    };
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
          if (typeof meta.messageId === "string") queuedSteers.add(meta.messageId);
          return [];
        case "steering_injected":
          return typeof meta.messageId === "string"
            ? [{ type: "steer_status", ids: [steerId(meta.messageId)], status: "delivered" }]
            : [];
        case "steering_cleared": {
          const ids = Array.isArray(meta.messageIds)
            ? meta.messageIds.filter((id): id is string => typeof id === "string").map(steerId)
            : [];
          return ids.length > 0 ? [{ type: "steer_status", ids, status: "dropped" }] : [];
        }
        default:
          return undefined;
      }
    }
  },
};
