/**
 * The Kiro CLI (V3 engine) extension: Approve for me, rewind by message id, context and credit
 * usage, remembered permission scopes, compaction, steer notes, and hiding sub-agent text. See
 * `docs/acp-capabilities-kiro.md`.
 */
import type { PermissionScope, ToolCallState } from "../protocol/ws-ui.ts";
import type { AgentEvent } from "./agent-adapter.ts";
import {
  type AgentExtension,
  type AgentHooks,
  record,
  type ToolCallUpdateFields,
} from "./agent-extension.ts";

/** The places Kiro can remember an "always" answer that BotDepot offers. */
const SCOPES: readonly PermissionScope[] = ["session", "workspace", "user"];

/** The `kiro` object of a `_meta` field. */
function kiroMeta(meta: unknown): Record<string, unknown> | undefined {
  return record(record(meta)?.kiro);
}

/** A non-empty string after trimming, else undefined. */
function nonEmpty(value: unknown): string | undefined {
  const s = typeof value === "string" ? value.trim() : "";
  return s || undefined;
}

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
          kiroMeta(update._meta)?.agentSubtaskId !== undefined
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
        return infoEvents(acpSessionId, kiroMeta(update._meta));
      },
      endAgentMessage(acpSessionId) {
        const filter = noteFilters.get(acpSessionId);
        return filter ? noteEvents(filter.end()) : [];
      },
      toolCall(update) {
        return {
          ...searchInput(update),
          // §5 tool calls: set when Approve for me let the call run without asking.
          ...(kiroMeta(update._meta)?.trustClassifierApproved === true
            ? { autoApproved: true as const }
            : {}),
        };
      },
      permissionPrompt(params) {
        const meta = kiroMeta(params._meta);
        const consent = record(meta?.consent);
        const offered = Array.isArray(consent?.scopes) ? consent.scopes : [];
        const scopes = SCOPES.filter((s) => offered.includes(s));
        // The request's tool call carries the command only as its title.
        const command = typeof meta?.command === "string" ? meta.command.trim() : "";
        // §9 (3.10.2): an MCP tool's request names it in `mcpTool.identity`.
        const identity = record(record(meta?.mcpTool)?.identity);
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
