/**
 * The seams where agent-specific behavior plugs into the ACP adapter. An `AgentExtension` turns an
 * agent's vendor extensions (`_meta.<vendor>`, `_<vendor>/*` methods) into BotDepot's own events and
 * types, so `Session` and the browser never see vendor names. Facts cite
 * `docs/acp-capabilities-<agent>.md`.
 */
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  ConfigOption,
  ElicitationResponse,
  QuotaPool,
  ToolCallState,
} from "../protocol/ws-ui.ts";
import type {
  AgentElicitationPrompt,
  AgentEvent,
  AgentPermissionPrompt,
  ForkPoint,
  PermissionDecision,
  RewindPoint,
} from "./agent-adapter.ts";

/**
 * How a message reaches a running turn: `_session/steering` (advertised by `_meta.steering`),
 * Kiro's `_session/steer`, or a second `session/prompt` that the agent folds into the turn.
 */
export type SteerRoute = "steering-ext" | "steer-ext" | "concurrent-prompt";

/** Requests an extension sends to the agent over the adapter's connection. */
export interface ExtensionConnection {
  request<T>(method: string, params: Record<string, unknown>): Promise<T>;
}

/** One agent's extension, picked once per connection from the `initialize` response. */
export interface AgentExtension {
  /** Stable identifier, for logs and tests. */
  readonly id: string;
  /**
   * `clientCapabilities._meta` opt-ins. They are sent to every agent, because the agent is known
   * only after `initialize`; agents ignore `_meta` keys they do not know. Declare only what
   * `open()`'s hooks handle.
   */
  readonly clientMeta?: Record<string, unknown>;
  /**
   * True when the `initialize` response shows this agent: by capability shape, or by
   * `agentInfo.name` when the agent advertises no vendor `_meta`.
   */
  match(init: acp.InitializeResponse): boolean;
  /** The hooks for one connection; they may keep per-connection state. */
  open(init: acp.InitializeResponse, conn: ExtensionConnection): AgentHooks;
}

/** What an extension command shows: a notice line and optional Markdown the reader can open. */
export interface CommandOutput {
  message: string;
  details?: string;
}

/**
 * A slash command that BotDepot runs through an agent's vendor method instead of sending it as a
 * prompt. Its output is a notice in the timeline and stays out of the agent's context. Runs only
 * while no turn is active.
 */
export interface ExtensionCommand {
  name: string;
  description: string;
  /** Hint for the text after the command, when it takes input. */
  inputHint?: string;
  /** Throws to show an error notice. `args` is the trimmed text after the name, empty for none. */
  run(acpSessionId: string, args: string): Promise<CommandOutput>;
}

/** A vendor request that asks the user something, as BotDepot's question form. */
export interface VendorQuestion {
  prompt: AgentElicitationPrompt;
  /** The answer to send the agent for the user's response, a dismissal included. */
  result(response: ElicitationResponse): unknown;
}

/** A session lifecycle request, which can carry the agent instructions. */
export type LifecycleRequest = "new" | "load" | "resume" | "fork";

/** The fields of a `tool_call` or `tool_call_update` an extension may read. */
export type ToolCallUpdateFields = Pick<acp.ToolCallUpdate, "kind" | "rawInput" | "_meta">;

/**
 * What an extension changes. Every hook is optional; standard ACP handling applies where a hook is
 * absent or returns `undefined`.
 */
export interface AgentHooks {
  /**
   * The `_meta` that carries the instructions on a session lifecycle `request`, for an agent that
   * takes them outside the conversation without the standard `systemPrompt`. Undefined for a
   * request whose session already holds them. Without this hook, and without `systemPrompt`, the
   * instructions go before the conversation's first prompt.
   */
  instructionsMeta?(
    instructions: string,
    request: LifecycleRequest,
  ): Record<string, unknown> | undefined;
  /** `session/load` `_meta` for reopening a session whose transcript BotDepot already has. */
  readonly reopenMeta?: Record<string, unknown>;
  /** The agent's `session/fork` only stores the copy; a `session/load` opens it (Kiro). */
  readonly loadAfterFork?: boolean;
  /** Steering the agent supports without advertising it. */
  readonly steer?: SteerRoute;
  /** The extension emits `steer_status` or `steer_queue` events to track mid-turn steer delivery. */
  readonly reportsSteerDelivery?: boolean;
  /** `usage_update.cost.amount` is per LLM call rather than cumulative for the session (Pi). */
  readonly costIsPerMessage?: boolean;
  /** `embeddedContext` covers text resources only; a `blob` resource fails the prompt (Pi). */
  readonly textResourcesOnly?: boolean;
  /**
   * The `session/fork` params that cut at `point`, for agents that fork by their own position ids
   * instead of ACP cursors. Replaces the standard `cursorId` param.
   */
  forkParams?(point: ForkPoint): Partial<acp.ForkSessionRequest>;
  /**
   * The fork point to attach to a prompt about to be sent, for agents that do not emit a cursor
   * or user-message-id update as each prompt is taken in (Pi).
   */
  rewindPoint?(acpSessionId: string): RewindPoint | undefined;
  /**
   * The account's usage limits, for an agent without ACP `quota/status`; present when the agent
   * can report them. Throws when the agent cannot answer.
   */
  quota?(acpSessionId: string): Promise<QuotaPool[]>;
  /** Slash commands the extension runs itself, offered after BotDepot's own and the agent's. */
  readonly commands?: readonly ExtensionCommand[];
  /**
   * Translate a vendor notification (`_<vendor>/*`) that the adapter has no handler for, such as
   * an agent's own error or status report, into events; an empty or missing result ignores it.
   */
  notification?(method: string, params: unknown): AgentEvent[] | undefined;
  /**
   * Translate a vendor request (`_<vendor>/*`) that asks the user something into a question
   * form. Undefined answers the agent with method not found.
   */
  question?(method: string, params: unknown): VendorQuestion | undefined;
  /** Translate a `session/update` the extension understands; `undefined` leaves it to ACP. */
  sessionUpdate?(acpSessionId: string, update: acp.SessionUpdate): AgentEvent[] | undefined;
  /**
   * Release the reply text `sessionUpdate` held back from `agent_message_chunk`s. Called when the
   * reply block ends: before other turn content (thoughts, tool calls) and when the turn ends.
   */
  endAgentMessage?(acpSessionId: string): AgentEvent[];
  /** Called once when a prompt turn finishes so the extension can reset per-turn state. */
  endTurn?(acpSessionId: string): void;
  /**
   * Whether `update` closes work the agent started on its own while no prompt was in flight, such
   * as after a background command finished. Present when the agent marks that end; only then does
   * the session show such work as running.
   */
  endsBackgroundTurn?(update: acp.SessionUpdate): boolean;
  /** Fields read from a `tool_call` or `tool_call_update`, such as its `_meta` or `rawInput`. */
  toolCall?(update: ToolCallUpdateFields): Partial<ToolCallState>;
  /** Fields read from a `session/request_permission` request. */
  permissionPrompt?(params: acp.RequestPermissionRequest): Partial<AgentPermissionPrompt>;
  /** `_meta` for the permission response that carries `decision`. */
  permissionResponseMeta?(decision: PermissionDecision): Record<string, unknown> | undefined;
  /** Fix the agent's config options, such as a non-standard `category`, before BotDepot places them. */
  configOptions?(options: ConfigOption[]): ConfigOption[];
}

/** The fields of `value`, or of the object at `path` under it, when that is a plain object, else undefined. */
export function record(value: unknown, ...path: string[]): Record<string, unknown> | undefined {
  for (const key of path) value = record(value)?.[key];
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * `value` as Markdown text that shows as written: Markdown syntax is escaped and line breaks fold
 * to spaces, so it is safe inside a table cell or list item.
 */
export function markdownText(value: string): string {
  return value.replace(/([\\`*_[\]<>|#~])/g, "\\$1").replace(/[\r\n]+/g, " ");
}

/** A non-empty string after trimming, else undefined. */
export function nonEmpty(value: unknown): string | undefined {
  return (typeof value === "string" ? value.trim() : "") || undefined;
}

/**
 * The shell command in a tool's raw input, as `{ command }`. ACP has no command field; most agents
 * name it `command`, and an extension passes any other `key`.
 */
export function commandField(rawInput: unknown, key = "command"): { command?: string } {
  const command = nonEmpty(record(rawInput)?.[key]);
  return command ? { command } : {};
}
