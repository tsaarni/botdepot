/**
 * The Kiro CLI (V3 engine) extension: Approve for me, rewind by message id, context and credit
 * usage, account limits, remembered permission scopes, `/compact`, `/recap` and `/context`,
 * notices for Kiro's own errors and warnings, steer notes, and hiding sub-agent text. See
 * `docs/acp-capabilities-kiro.md`.
 */
import type {
  NoticeSeverity,
  PermissionScope,
  QuotaMeter,
  QuotaPool,
  ToolCallState,
} from "../protocol/ws-ui.ts";
import type { AgentEvent } from "./agent-adapter.ts";
import {
  type AgentExtension,
  type AgentHooks,
  type CommandOutput,
  type ExtensionCommand,
  markdownText,
  nonEmpty,
  record,
  type ToolCallUpdateFields,
  type VendorQuestion,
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

/**
 * Turns Kiro's own error and status notifications (§2, agent→client) into notices: rate limits,
 * system messages, a missing or broken custom agent, policy errors, and an MCP server that failed
 * to start. `_kiro/mcp/status` repeats every server's state, so a server's failure shows once
 * until it recovers. One per connection.
 */
export class KiroNotices {
  private readonly mcpFailed = new Set<string>();

  /** The notices for one notification; empty for those it does not report. */
  events(method: string, params: unknown): AgentEvent[] {
    const p = record(params);
    const message = nonEmpty(p?.message);
    switch (method) {
      case "_kiro/error/rate_limit":
        return [notice("warning", message ?? "Kiro is rate limited; it retries on its own.")];
      case "_kiro/system/notify":
        return message ? [notice(severity(p?.level), message)] : [];
      case "_kiro/customAgent/not_found": {
        const requested = nonEmpty(p?.requestedAgent);
        const fallback = nonEmpty(p?.fallbackAgent);
        if (!requested) return [];
        return [
          notice(
            "warning",
            `Kiro has no agent "${requested}"${fallback ? `; it uses "${fallback}" instead` : ""}.`,
          ),
        ];
      }
      case "_kiro/customAgent/config_error":
        return [notice("warning", message ?? "A Kiro custom agent has a configuration error.")];
      case "_kiro/policy/error":
        return [notice("warning", message ?? "Kiro could not apply its permission policy.")];
      case "_kiro/mcp/status":
        return this.mcpStatus(p?.servers);
      default:
        return [];
    }
  }

  private mcpStatus(servers: unknown): AgentEvent[] {
    const events: AgentEvent[] = [];
    for (const entry of Array.isArray(servers) ? servers : []) {
      const server = record(entry);
      const name = nonEmpty(server?.name);
      if (!name) continue;
      if (server?.status !== "failed") {
        this.mcpFailed.delete(name);
        continue;
      }
      if (this.mcpFailed.has(name)) continue;
      this.mcpFailed.add(name);
      const reason = nonEmpty(server.errorMessage);
      events.push(
        notice("warning", `MCP server "${name}" failed to start${reason ? `: ${reason}` : "."}`),
      );
    }
    return events;
  }
}

function notice(severity: NoticeSeverity, message: string): AgentEvent {
  return { type: "notice", severity, message };
}

/** A notice severity for Kiro's `level`; unknown levels show as info. */
function severity(level: unknown): NoticeSeverity {
  if (level === "error") return "error";
  return level === "warn" || level === "warning" ? "warning" : "info";
}

/**
 * A `_kiro/userInput` request (§2) as a question form: one required `answer`, a choice among the
 * options' titles when there are any, else free text. Kiro bolds the whole question, so a bold
 * wrapper is dropped. The answer goes back as `answered`; anything else reads to Kiro as the user
 * closing the question. Undefined without a question.
 */
export function kiroQuestion(params: unknown): VendorQuestion | undefined {
  const p = record(params);
  const question = nonEmpty(p?.question)?.replace(/^\*\*([^*]+)\*\*$/, "$1");
  if (!question) return undefined;
  const titles = (Array.isArray(p?.options) ? p.options : []).flatMap(
    (o: unknown) => nonEmpty(record(o)?.title) ?? [],
  );
  const toolCallId = nonEmpty(p?.toolCallId);
  return {
    prompt: {
      mode: "form",
      message: question,
      schema: {
        properties: {
          answer: {
            type: "string",
            title: "Answer",
            ...(titles.length > 0 ? { enum: titles } : {}),
          },
        },
        required: ["answer"],
      },
      ...(toolCallId ? { toolCallId } : {}),
    },
    result(response) {
      const answer = response.action === "accept" ? response.content?.answer : undefined;
      return typeof answer === "string" && answer.trim()
        ? { action: "answered", answer }
        : { action: "dismissed" };
    },
  };
}

/** Names for the categories of a `_kiro/session/context` breakdown (§2); others show their key. */
const CONTEXT_CATEGORIES: Record<string, string> = {
  contextFiles: "Context files",
  tools: "Tools",
  memory: "Memory",
  kiroResponses: "Agent replies",
  yourPrompts: "Your prompts",
  sessionFiles: "Session files",
};

/**
 * The `/context` notice for a `_kiro/session/context` `show` answer (§2): the tokens in use, a
 * table of the breakdown's categories, and the context files that take tokens. Files that load
 * on demand (`progressivelyLoaded`, such as skills) are only counted.
 */
export function kiroContextOutput(answer: unknown): CommandOutput {
  const breakdown = record(answer, "breakdown") ?? {};
  const tokens = (v: unknown) => (typeof v === "number" && v >= 0 ? v : undefined);
  const count = (n: number) => n.toLocaleString("en");
  const rows: string[] = [];
  let total = 0;
  const row = (label: string, category: Record<string, unknown>) => {
    const t = tokens(category.tokens);
    if (t === undefined) return;
    total += t;
    const percent = typeof category.percent === "number" ? `${category.percent}%` : "";
    rows.push(`| ${markdownText(label)} | ${count(t)} | ${percent} |`);
  };
  for (const [key, value] of Object.entries(breakdown)) {
    const category = record(value);
    if (!category) continue;
    const label = CONTEXT_CATEGORIES[key] ?? key;
    const builtin = record(category.builtin);
    const mcp = record(category.mcp);
    if (key === "tools" && builtin && mcp) {
      row("Tools: built-in", builtin);
      row("Tools: MCP", mcp);
    } else {
      row(label, category);
    }
  }
  const lines = ["| Category | Tokens | Share |", "|:--|--:|--:|", ...rows];
  const items = record(breakdown.contextFiles)?.items;
  const files = Array.isArray(items)
    ? items.flatMap((i: unknown) => {
        const file = record(i);
        return file ? [file] : [];
      })
    : [];
  const loaded = files.filter((f) => f.progressivelyLoaded !== true);
  const onDemand = files.length - loaded.length;
  if (loaded.length > 0 || onDemand > 0) {
    lines.push("", "**Context files**", "");
    for (const f of loaded) {
      const name = nonEmpty(f.name) ?? nonEmpty(f.uri) ?? "?";
      lines.push(`- ${markdownText(name)}: ${count(tokens(f.tokens) ?? 0)} tokens`);
    }
    if (onDemand > 0) lines.push(`- ${onDemand} more load when the agent needs them`);
  }
  return {
    message: `${count(total)} tokens in use`,
    ...(rows.length > 0 ? { details: lines.join("\n") } : {}),
  };
}

/** The longest `_kiro/session/compact` `value` Kiro takes (§2). */
const COMPACT_INSTRUCTIONS_MAX = 4000;

/** `/compact`, `/recap`, and `/context` through Kiro's session methods, for those `methods` advertises (§2). */
function kiroCommands(
  conn: { request<T>(method: string, params: Record<string, unknown>): Promise<T> },
  methods: readonly unknown[],
): ExtensionCommand[] {
  const commands: ExtensionCommand[] = [];
  if (methods.includes("_kiro/session/compact")) {
    commands.push({
      name: "compact",
      description: "Summarize the conversation so far to free context",
      inputHint: "[what the summary should keep]",
      async run(sessionId, args) {
        if (args.length > COMPACT_INSTRUCTIONS_MAX) {
          throw new Error(`the instructions are over ${COMPACT_INSTRUCTIONS_MAX} characters`);
        }
        const res = await conn.request<{ success?: boolean }>("_kiro/session/compact", {
          sessionId,
          ...(args ? { value: args } : {}),
        });
        // §2: `success: false` while a turn, subagent, or another compaction runs.
        if (res.success === false) throw new Error("the agent is busy; try again when it is idle");
        return { message: "Compacted the conversation. The agent now sees a summary of it." };
      },
    });
  }
  if (methods.includes("_kiro/session/recap")) {
    commands.push({
      name: "recap",
      description: "Summarize where the conversation stands",
      async run(sessionId) {
        // §2: `{}` while a turn runs and before the first turn.
        const res = await conn.request<{ text?: unknown }>("_kiro/session/recap", { sessionId });
        const text = nonEmpty(res.text);
        return text
          ? { message: "Where the conversation stands", details: text }
          : { message: "Nothing to recap yet." };
      },
    });
  }
  if (methods.includes("_kiro/session/context")) {
    commands.push({
      name: "context",
      description: "Show what fills the agent's context window",
      async run(sessionId) {
        const res = await conn.request<{ success?: boolean; message?: string }>(
          "_kiro/session/context",
          { sessionId, subcommand: "show" },
        );
        if (res.success === false) throw new Error(res.message || "the agent could not answer");
        return kiroContextOutput(res);
      },
    });
  }
  return commands;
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
  // `userInput` sends questions as `_kiro/userInput`; without it a question with no options is never asked (§2).
  clientMeta: {
    kiro: { approveForMeOption: true, userInput: true, hooks: { enabled: true, v2: true } },
  },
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

    const notices = new KiroNotices();
    const hooks: AgentHooks = {
      commands: kiroCommands(conn, methods),
      notification: (method, params) => notices.events(method, params),
      question: (method, params) =>
        method === "_kiro/userInput" ? kiroQuestion(params) : undefined,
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
