/** The server's side of an agent: its adapter, events, and requests, in BotDepot's own types instead of the ACP SDK's. */
import type {
  AgentFeatures,
  AvailableCommand,
  ConfigOption,
  ElicitationResponse,
  ElicitationSchema,
  NoticeSeverity,
  PermissionOption,
  PermissionScope,
  Plan,
  QuotaPool,
  ToolCallContentItem,
  ToolCallLocation,
  ToolCallState,
  TurnStopReason,
  UsageInfo,
} from "../../protocol/ws-ui.ts";

export type AgentEvent =
  | { type: "agent_message_delta"; text: string }
  | { type: "agent_thought_delta"; text: string }
  | { type: "tool_call"; toolCall: ToolCallState }
  | { type: "tool_call_update"; update: Partial<ToolCallState> & { toolCallId: string } }
  | { type: "plan_update"; plan: Plan }
  | { type: "plan_removed"; planId: string }
  | { type: "config_options"; configOptions: ConfigOption[] }
  | { type: "current_mode"; modeId: string }
  | { type: "available_commands"; commands: AvailableCommand[] }
  | { type: "session_info"; title: string }
  /** The parts of the usage that changed; the others keep their last value. With `addCost`, `usage.cost.amount` adds to the running session total. */
  | { type: "usage"; usage: UsageInfo; addCost?: true }
  /** The agent pushed the account's usage limits (ACP `quota/status_update`). */
  | { type: "quota"; pools: QuotaPool[] }
  /**
   * A point `session/fork` accepts, announced as a prompt is taken in, just before that prompt: an
   * ACP cursor anchored `before` it or, since ACP v1 does not echo the client's prompt, `after`
   * the entity before it; or the agent's last message before it.
   */
  | { type: "rewind_point"; point: RewindPoint }
  /** The agent replaced its history with a summary; earlier rewind points no longer fork. */
  | { type: "compacted" }
  /** The agent reported delivery or discard of specific steered messages (by steer id). */
  | { type: "steer_status"; ids: string[]; status: "delivered" | "dropped" }
  /** Snapshot of how many steered messages remain buffered in the agent's queue. */
  | { type: "steer_queue"; remaining: number }
  /** The agent's own note on how it handled a steered message (by steer id). */
  | { type: "steer_note"; id: string; text: string }
  /** A status line from the agent that is not part of its reply. */
  | {
      type: "notice";
      severity: NoticeSeverity;
      message: string;
      /** Markdown the reader can open under the notice, such as a compaction's summary. */
      details?: string;
    };

/**
 * Where `session/fork` cuts an ACP session: at `cursorId`, or the whole session without one.
 * `cursorId` is opaque outside the adapter: an ACP cursor id, or for agents that fork by message
 * (`AgentHooks.forkParams`) the id of the last message to keep. It stays valid on its own session
 * after BotDepot moves on.
 */
export interface ForkPoint {
  acpSessionId: string;
  cursorId?: string;
}

/** A fork point just before a user message, which `forkAt()` rewinds to. */
export type RewindPoint = Required<ForkPoint>;

export interface AgentPermissionPrompt {
  title: string;
  kind?: string;
  rawInput?: unknown;
  command?: string;
  options: PermissionOption[];
  /** Where an "always" answer can be remembered, when the agent lets the user choose. */
  scopes?: PermissionScope[];
  /** The MCP tool the request is for, when the agent's extension can name its server. */
  mcpTool?: { server: string; name: string };
  /** The tool call the request is for, which may also appear in the timeline. */
  toolCallId?: string;
  /** The request's own diff or output preview, when the agent sends one. */
  content?: ToolCallContentItem[];
  locations?: ToolCallLocation[];
}

export type PermissionDecision =
  | { outcome: "selected"; optionId: string; scope?: PermissionScope }
  | { outcome: "cancelled" };

export type AgentElicitationPrompt =
  | {
      mode: "form";
      message: string;
      schema: ElicitationSchema;
      toolCallId?: string;
    }
  | {
      mode: "url";
      message: string;
      elicitationId: string;
      url: string;
      toolCallId?: string;
    };

export interface AgentAdapterCallbacks {
  onEvent(event: AgentEvent): void;
  /**
   * A prompt turn starts (`running`) or settles (`idle`); v1 settles when the last in-flight
   * `session/prompt` resolves, with its stop reason (undefined when the prompt failed).
   */
  onTurnState(state: "running" | "idle", stopReason?: TurnStopReason): void;
  /**
   * The agent started (`true`) or stopped work it took up on its own while no prompt was in flight.
   * Reported only for agents whose extension marks the end (`AgentHooks.endsBackgroundTurn`). A
   * prompt ends such work without a report: the caller closes it before sending one.
   */
  onBackgroundTurn(active: boolean, stopReason?: TurnStopReason): void;
  onPermissionRequest(req: AgentPermissionPrompt): Promise<PermissionDecision>;
  onElicitationRequest(req: AgentElicitationPrompt): Promise<ElicitationResponse>;
  onElicitationComplete(elicitationId: string): void;
  onError(message: string): void;
  onDisconnect(): void;
}

/** Whether a steered message was delivered, buffered pending delivery, or the turn had ended. */
export type SteerOutcome = "delivered" | "pending" | "not_running";

/** How `connectAcpAgent` treated a request to reopen or fork an earlier ACP session. */
export type RestoreOutcome =
  | { kind: "restored" }
  | { kind: "forked" }
  | { kind: "failed"; reason: string };

/** An attachment with its raw bytes loaded, ready to encode into an ACP `ContentBlock`. */
export interface ResolvedAttachment {
  id: string;
  mimeType: string;
  name: string;
  data: Uint8Array;
}

/** What an extension command shows: a notice line and optional Markdown the reader can open. */
export interface CommandOutput {
  message: string;
  details?: string;
}

/** An MCP server the agent starts over stdio, offered to it with each ACP session. */
export interface McpServerConfig {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

export interface AgentAdapter {
  readonly agentName: string;
  /** Stable agent identity for remembered preferences: ACP `agentInfo.name`, else the command. */
  readonly agentId: string;
  readonly features: AgentFeatures;
  readonly initialConfigOptions: ConfigOption[];
  /** The ACP session id; it changes on `newSession()`. */
  readonly acpSessionId: string;
  /** Set when the connection was asked to reopen or fork an earlier session. */
  readonly restore?: RestoreOutcome;
  /** Slash commands BotDepot runs through the agent's extension; empty when it has none. */
  readonly extensionCommands: readonly AvailableCommand[];
  /**
   * Run the extension command `name` with `args` on the current ACP session. Call only while no
   * turn is active. Throws when the command is unknown or the agent refuses it.
   */
  runCommand(name: string, args: string): Promise<CommandOutput>;
  sendPrompt(text: string, attachments?: ResolvedAttachment[]): Promise<void>;
  /**
   * Replace the ACP session with a fresh `session/new` on the same connection, then `session/close`
   * the old one when the agent supports it. Returns the new session's config options.
   */
  newSession(): Promise<ConfigOption[]>;
  /**
   * Replace the ACP session with a `session/fork` of `point`'s session at its cursor, so the
   * agent's history ends just before that user message. Returns the fork's config options.
   */
  forkAt(point: RewindPoint): Promise<ConfigOption[]>;
  /**
   * Replace the ACP session with the earlier session `acpSessionId`, reopened with
   * `session/resume` or `session/load`, for Resume. Throws when the agent cannot reopen it.
   * Returns its config options.
   */
  reopen(acpSessionId: string): Promise<ConfigOption[]>;
  /**
   * Send a message into the running turn. Call only when `features.canSteer`; throws when the agent
   * refuses it. The agent does not echo the message, so the caller adds it to the timeline.
   */
  steer(text: string, attachments?: ResolvedAttachment[], steerId?: string): Promise<SteerOutcome>;
  /**
   * The account's usage limits. Call only when `features.canReadQuota`; throws when the agent
   * cannot answer.
   */
  readQuota(): Promise<QuotaPool[]>;
  cancel(): Promise<void>;
  setConfigOption(configId: string, value: string): Promise<void>;
  close(): void;
}
