/** Versioned ACP agent adapter boundary (`AgentAdapter` interface + `AcpV1Adapter` implementation). */
import * as acp from "@agentclientprotocol/sdk/unstable";
import type {
  AgentFeatures,
  AvailableCommand,
  ConfigOption,
  ElicitationEnumOption,
  ElicitationPropertySchema,
  ElicitationResponse,
  ElicitationSchema,
  ElicitationStringFormat,
  NoticeSeverity,
  PermissionOption,
  PermissionScope,
  Plan,
  PlanEntry,
  QuotaMeter,
  QuotaPool,
  ToolCallContentItem,
  ToolCallLocation,
  ToolCallState,
  TurnStopReason,
  UsageInfo,
} from "../protocol/ws-ui.ts";
import { packageVersion } from "../shared/cli-command.ts";
import {
  type AgentHooks,
  type CommandOutput,
  commandField,
  type LifecycleRequest,
  record,
  type SteerRoute,
} from "./agent-extension.ts";
import { clientCapabilityMeta, resolveAgentExtension } from "./agent-extensions.ts";
import type { AgentTransport } from "./agent-transport.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

/** Whether a prompt is in flight and whether the agent works on its own without one. */
interface TurnTracker {
  inFlightPrompts: number;
  background: boolean;
}

const STOP_REASONS = new Set<string>([
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
]);

function turnStopReason(value: unknown): TurnStopReason | undefined {
  return typeof value === "string" && STOP_REASONS.has(value)
    ? (value as TurnStopReason)
    : undefined;
}

/** `session/update` kinds that end the reply block before them. */
const TURN_CONTENT = new Set<acp.SessionUpdate["sessionUpdate"]>([
  "user_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
]);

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

const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const TEXT_RESOURCE_MIME_TYPES = ["text/plain", "text/markdown"];
const BLOB_RESOURCE_MIME_TYPES = ["application/pdf"];

/** The attachment MIME types an agent takes, from its prompt capabilities. */
export function acceptedAttachmentTypesFrom(
  caps: acp.PromptCapabilities | undefined,
  textResourcesOnly: boolean,
): string[] {
  const types: string[] = [];
  if (caps?.image) types.push(...IMAGE_MIME_TYPES);
  if (caps?.embeddedContext) {
    types.push(...TEXT_RESOURCE_MIME_TYPES);
    if (!textResourcesOnly) types.push(...BLOB_RESOURCE_MIME_TYPES);
  }
  return types;
}

/** Build ACP prompt content blocks from text and loaded attachments. */
export function buildPromptBlocks(
  text: string,
  attachments?: ResolvedAttachment[],
): acp.ContentBlock[] {
  const blocks: acp.ContentBlock[] = [];
  if (text) blocks.push({ type: "text", text });
  for (const att of attachments ?? []) {
    if (att.mimeType.startsWith("image/")) {
      blocks.push({
        type: "image",
        data: Buffer.from(att.data).toString("base64"),
        mimeType: att.mimeType,
      });
    } else if (att.mimeType.startsWith("text/")) {
      blocks.push({
        type: "resource",
        resource: {
          uri: `attachment://${att.id}/${encodeURIComponent(att.name)}`,
          mimeType: att.mimeType,
          text: Buffer.from(att.data).toString("utf8"),
        },
      });
    } else {
      blocks.push({
        type: "resource",
        resource: {
          uri: `attachment://${att.id}/${encodeURIComponent(att.name)}`,
          mimeType: att.mimeType,
          blob: Buffer.from(att.data).toString("base64"),
        },
      });
    }
  }
  return blocks;
}

export interface AgentAdapter {
  readonly agentName: string;
  /** Stable agent identity for remembered preferences: ACP `agentInfo.name`, else the command. */
  readonly agentId: string;
  readonly features: AgentFeatures;
  readonly initialConfigOptions: ConfigOption[];
  /** The ACP session id; it changes on `newSession()`. */
  readonly acpSessionId: string;
  /** Set when `ConnectAcpOptions.restoreSessionId` was given. */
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

interface ConnectAcpOptions {
  cwd: string;
  command: string;
  instructions?: string;
  getMcpServers?: (supportsHttp: boolean) => acp.McpServer[];
  /**
   * Reopen this earlier ACP session instead of starting a new one: `session/resume` when
   * advertised, else `session/load` with its replay dropped (BotDepot already has the transcript).
   * Falls back to `session/new` when neither works.
   */
  restoreSessionId?: string;
  /**
   * When there is no session to reopen, start from a `session/fork` of this point instead of an
   * empty session: a copied BotDepot session's first agent. Falls back to `session/new`.
   */
  forkFrom?: ForkPoint;
}

/** Adapt an `AgentTransport` into an ACP `ndJsonStream`. */
function transportToAcpStream(transport: AgentTransport): acp.Stream {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const readable = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      transport.setCallbacks({
        onData: (text) => {
          try {
            controller?.enqueue(encoder.encode(text));
          } catch {}
        },
        onClosed: () => {
          try {
            controller?.close();
          } catch {}
        },
      });
    },
  });

  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      transport.send(decoder.decode(chunk));
    },
    close() {
      transport.close();
    },
  });

  return acp.ndJsonStream(writable, readable);
}

/**
 * Run ACP `initialize` + `session/new` over an agent transport and return the versioned adapter.
 * Currently instantiates `AcpV1Adapter`; future ACP v2 support dispatches here based on negotiated version.
 */
export async function connectAcpAgent(
  transport: AgentTransport,
  opts: ConnectAcpOptions,
  callbacks: AgentAdapterCallbacks,
): Promise<AgentAdapter> {
  const stream = transportToAcpStream(transport);
  /** Sessions replaced by `newSession()`; their late updates are dropped. */
  const retiredSessionIds = new Set<string>();
  /** Per ACP session, the prompt text sent with the instructions prepended; see `isPromptEchoTitle`. */
  const instructedPrompts = new Map<string, string>();
  /** A session being reopened with `session/load`; its history replay is dropped. */
  let replayingSessionId: string | undefined;
  const cursors = new CursorTracker();
  const compactions = new CompactionTracker();
  const turns: TurnTracker = { inFlightPrompts: 0, background: false };
  /** Set once `initialize` has answered; no session updates arrive before that. */
  let hooks: AgentHooks = {};

  /** Forward a turn event, first reporting work the agent starts without a prompt. */
  const emitTurnEvent = (event: AgentEvent) => {
    if (
      hooks.endsBackgroundTurn &&
      !turns.background &&
      turns.inFlightPrompts === 0 &&
      (event.type === "agent_message_delta" ||
        event.type === "agent_thought_delta" ||
        event.type === "tool_call")
    ) {
      turns.background = true;
      callbacks.onBackgroundTurn(true);
    }
    callbacks.onEvent(event);
  };

  const handleUpdate = (sessionId: string, update: acp.SessionUpdate) => {
    if (TURN_CONTENT.has(update.sessionUpdate)) {
      for (const event of hooks.endAgentMessage?.(sessionId) ?? []) callbacks.onEvent(event);
    }
    const extended = hooks.sessionUpdate?.(sessionId, update);
    if (extended) {
      for (const event of extended) emitTurnEvent(event);
      return;
    }
    if (update.sessionUpdate === "cursor_update") {
      const point = cursors.update(sessionId, update);
      if (point) callbacks.onEvent({ type: "rewind_point", point });
      return;
    }
    if (
      update.sessionUpdate === "compaction_update" ||
      update.sessionUpdate === "compaction_summary_chunk"
    ) {
      const event = compactions.update(sessionId, update);
      if (event) emitTurnEvent(event);
      return;
    }
    if (update.sessionUpdate === "session_info_update" && update.title) {
      const sent = instructedPrompts.get(sessionId);
      if (sent !== undefined && isPromptEchoTitle(update.title, sent)) return;
    }
    const event = normalizeSessionUpdate(update, hooks);
    if (event) emitTurnEvent(event);
  };

  const app = acp
    .client({ name: "botdepot" })
    .onNotification(acp.methods.client.session.update, ({ params }) => {
      if (retiredSessionIds.has(params.sessionId) || params.sessionId === replayingSessionId)
        return;
      handleUpdate(params.sessionId, params.update);
      if (
        turns.background &&
        turns.inFlightPrompts === 0 &&
        hooks.endsBackgroundTurn?.(params.update)
      ) {
        turns.background = false;
        for (const event of hooks.endAgentMessage?.(params.sessionId) ?? []) {
          callbacks.onEvent(event);
        }
        callbacks.onBackgroundTurn(false, "end_turn");
      }
    })
    .onRequest(acp.methods.client.session.requestPermission, async ({ params }) => {
      const decision = await callbacks.onPermissionRequest({
        title: params.toolCall?.title ?? "Permission requested",
        kind: params.toolCall?.kind ?? undefined,
        rawInput: params.toolCall?.rawInput,
        ...commandField(params.toolCall?.rawInput),
        ...(params.toolCall?.toolCallId ? { toolCallId: params.toolCall.toolCallId } : {}),
        ...(params.toolCall?.content
          ? { content: normalizeToolCallContent(params.toolCall.content) }
          : {}),
        ...(params.toolCall?.locations
          ? { locations: toLocations(params.toolCall.locations) }
          : {}),
        options: (params.options ?? []).map((o) => ({
          optionId: o.optionId,
          name: o.name,
          kind: o.kind,
        })),
        ...hooks.permissionPrompt?.(params),
      });
      const meta = hooks.permissionResponseMeta?.(decision);
      return {
        outcome:
          decision.outcome === "selected"
            ? { outcome: "selected" as const, optionId: decision.optionId }
            : { outcome: "cancelled" as const },
        ...(meta ? { _meta: meta } : {}),
      };
    })
    .onRequest(acp.methods.client.elicitation.create, async ({ params }) => {
      if ("sessionId" in params && typeof params.sessionId === "string") {
        if (retiredSessionIds.has(params.sessionId) || params.sessionId === replayingSessionId) {
          return { action: "cancel" as const };
        }
      }
      const prompt = normalizeElicitationRequest(params);
      if (!prompt) return { action: "cancel" as const };
      const response = await callbacks.onElicitationRequest(prompt);
      if (response.action === "accept") {
        return {
          action: "accept" as const,
          ...(response.content !== undefined ? { content: response.content } : {}),
        };
      }
      if (response.action === "decline") return { action: "decline" as const };
      return { action: "cancel" as const };
    })
    .onNotification(acp.methods.client.elicitation.complete, ({ params }) => {
      callbacks.onElicitationComplete(params.elicitationId);
    })
    .onNotification(acp.methods.client.quota.statusUpdate, ({ params }) => {
      callbacks.onEvent({ type: "quota", pools: quotaPoolsFromAcp(params.pools) });
    })
    .onRequest("*", async ({ method, params }) => {
      const question = hooks.question?.(method, params);
      if (!question) throw acp.RequestError.methodNotFound(method);
      const sessionId = record(params)?.sessionId;
      if (
        typeof sessionId === "string" &&
        (retiredSessionIds.has(sessionId) || sessionId === replayingSessionId)
      ) {
        return question.result({ action: "cancel" });
      }
      return question.result(await callbacks.onElicitationRequest(question.prompt));
    })
    .onNotification("*", ({ method, params }) => {
      const sessionId = record(params)?.sessionId;
      if (
        typeof sessionId === "string" &&
        (retiredSessionIds.has(sessionId) || sessionId === replayingSessionId)
      )
        return;
      for (const event of hooks.notification?.(method, params) ?? []) callbacks.onEvent(event);
    });

  const conn = app.connect(stream);
  conn.closed.then(() => {
    callbacks.onDisconnect();
  });

  const initRes = await conn.agent.request(acp.methods.agent.initialize, {
    protocolVersion: acp.PROTOCOL_VERSION,
    clientInfo: { name: "botdepot", version: packageVersion },
    // `session.cursors` asks for `cursor_update`, which marks where `session/fork` can cut;
    // `session.compaction` for `compaction_update` in place of Claude Code's "Compact conversation" tool call.
    clientCapabilities: {
      session: { cursors: {}, compaction: {} },
      elicitation: { form: {}, url: {} },
      _meta: clientCapabilityMeta(),
    },
  });

  // `title` is ACP's display name (Claude Code: "Claude Agent"); `name` may be a package name.
  const agentName = initRes.agentInfo?.title || initRes.agentInfo?.name || opts.command;
  const agentId = initRes.agentInfo?.name || opts.command;
  const supportsHttpMcp = Boolean(
    (initRes.agentCapabilities as { mcpCapabilities?: { http?: boolean } } | undefined)
      ?.mcpCapabilities?.http,
  );
  hooks = resolveAgentExtension(initRes).open(initRes, {
    request: (method, params) => conn.agent.request(method, params),
  });
  const steerRoute: SteerRoute | undefined = (
    initRes._meta as { steering?: { supported?: boolean } } | undefined
  )?.steering?.supported
    ? "steering-ext"
    : hooks.steer;
  // Translate ACP `initialize` capabilities and extension hooks into UI-facing feature flags.
  const features: AgentFeatures = {
    canSteer: steerRoute !== undefined,
    canRestore: Boolean(
      initRes.agentCapabilities?.sessionCapabilities?.resume ||
        initRes.agentCapabilities?.loadSession,
    ),
    canFork: Boolean(initRes.agentCapabilities?.sessionCapabilities?.fork),
    canReadQuota: Boolean(initRes.agentCapabilities?.quota) || hooks.quota !== undefined,
    acceptedAttachmentTypes: acceptedAttachmentTypesFrom(
      initRes.agentCapabilities?.promptCapabilities,
      hooks.textResourcesOnly === true,
    ),
  };

  const route = instructionsRoute(opts.instructions, initRes, hooks);
  const withMeta = (meta: Record<string, unknown> | undefined) => (meta ? { _meta: meta } : {});
  /**
   * The params that carry the instructions on a lifecycle `request`, merged with the request's own
   * `meta`. Every route outside the conversation is sent again on each request that needs it, so
   * reopening a session never adds a second copy to its history.
   */
  const lifecycleParams = (
    request: LifecycleRequest,
    meta?: Record<string, unknown>,
  ): Pick<acp.NewSessionRequest, "cwd" | "mcpServers" | "systemPrompt" | "_meta"> => {
    const base = { cwd: opts.cwd, mcpServers: opts.getMcpServers?.(supportsHttpMcp) ?? [] };
    const text = opts.instructions;
    if (text && route === "system-prompt") {
      return {
        ...base,
        systemPrompt: { mode: "append", content: [{ type: "text", text }] },
        ...withMeta(meta),
      };
    }
    const own = text && route === "meta" ? hooks.instructionsMeta?.(text, request) : undefined;
    return { ...base, ...withMeta(mergeMeta(meta, own)) };
  };
  const openSession = () =>
    conn.agent.request(acp.methods.agent.session.new, {
      ...lifecycleParams("new"),
    });

  /** `session/load` with its history replay dropped: BotDepot already has the transcript. */
  const loadSession = async (sessionId: string) => {
    replayingSessionId = sessionId;
    try {
      return await conn.agent.request(acp.methods.agent.session.load, {
        sessionId,
        ...lifecycleParams("load", hooks.reopenMeta),
      });
    } finally {
      replayingSessionId = undefined;
    }
  };

  const forkSession = async (
    point: ForkPoint,
  ): Promise<SessionSetupResponse & { sessionId: string }> => {
    if (!initRes.agentCapabilities?.sessionCapabilities?.fork) {
      throw new Error("the agent does not support session/fork");
    }
    const fork = await conn.agent.request(acp.methods.agent.session.fork, {
      sessionId: point.acpSessionId,
      ...(hooks.forkParams
        ? hooks.forkParams(point)
        : point.cursorId
          ? { cursorId: point.cursorId }
          : {}),
      ...lifecycleParams("fork"),
    });
    if (!hooks.loadAfterFork) return fork;
    return { ...(await loadSession(fork.sessionId)), sessionId: fork.sessionId };
  };

  /** Reopen an earlier session; throws when the agent cannot. */
  const reopenSession = async (sessionId: string) => {
    if (initRes.agentCapabilities?.sessionCapabilities?.resume) {
      return conn.agent.request(acp.methods.agent.session.resume, {
        sessionId,
        ...lifecycleParams("resume"),
      });
    }
    if (initRes.agentCapabilities?.loadSession) return loadSession(sessionId);
    throw new Error("the agent does not support session/resume or session/load");
  };

  /**
   * Reopen `opts.restoreSessionId`, or fork `opts.forkFrom`, or start a new session when there is
   * neither or it fails.
   */
  const startSession = async (): Promise<{
    sessionId: string;
    setup: SessionSetupResponse;
    restore?: RestoreOutcome;
  }> => {
    let restore: RestoreOutcome | undefined;
    try {
      if (opts.restoreSessionId) {
        const setup = await reopenSession(opts.restoreSessionId);
        return { sessionId: opts.restoreSessionId, setup, restore: { kind: "restored" } };
      }
      if (opts.forkFrom) {
        const setup = await forkSession(opts.forkFrom);
        return { sessionId: setup.sessionId, setup, restore: { kind: "forked" } };
      }
    } catch (err) {
      restore = { kind: "failed", reason: err instanceof Error ? err.message : String(err) };
    }
    const setup = await openSession();
    return { sessionId: setup.sessionId, setup, restore };
  };
  const { sessionId, setup, restore } = await startSession();

  const readQuota = async (acpSessionId: string): Promise<QuotaPool[]> => {
    if (initRes.agentCapabilities?.quota) {
      const res = await conn.agent.request(acp.methods.agent.quota.status, {});
      return quotaPoolsFromAcp(res.pools);
    }
    if (hooks.quota) return hooks.quota(acpSessionId);
    throw new Error("the agent does not report usage limits");
  };

  return new AcpV1Adapter({
    transport,
    conn,
    acpSessionId: sessionId,
    agentName,
    agentId,
    features,
    steerRoute,
    initialConfigOptions: extractInitialConfigOptions(setup, hooks),
    // A reopened or forked conversation already holds them; `newSession()` starts a new one.
    instructions: route === "first-prompt" ? opts.instructions : undefined,
    instructionsPending: restore?.kind !== "restored" && restore?.kind !== "forked",
    restore,
    openSession,
    forkSession,
    reopenSession,
    readQuota,
    hooks,
    canClose: Boolean(initRes.agentCapabilities?.sessionCapabilities?.close),
    retiredSessionIds,
    instructedPrompts,
    turns,
    callbacks,
  });
}

interface AcpV1AdapterInit {
  transport: AgentTransport;
  conn: acp.ClientConnection;
  acpSessionId: string;
  agentName: string;
  agentId: string;
  features: AgentFeatures;
  steerRoute: SteerRoute | undefined;
  initialConfigOptions: ConfigOption[];
  /** Prepended to the first non-slash prompt of each new conversation, on the `first-prompt` route. */
  instructions: string | undefined;
  /** False when the first session was reopened and already has the instructions. */
  instructionsPending: boolean;
  restore?: RestoreOutcome;
  openSession: () => Promise<acp.NewSessionResponse>;
  forkSession: (point: ForkPoint) => Promise<SessionSetupResponse & { sessionId: string }>;
  reopenSession: (sessionId: string) => Promise<SessionSetupResponse>;
  readQuota: (acpSessionId: string) => Promise<QuotaPool[]>;
  /** The extension's hooks: compaction and config option fixes. */
  hooks: AgentHooks;
  canClose: boolean;
  retiredSessionIds: Set<string>;
  instructedPrompts: Map<string, string>;
  turns: TurnTracker;
  callbacks: AgentAdapterCallbacks;
}

class AcpV1Adapter implements AgentAdapter {
  readonly agentName: string;
  readonly agentId: string;
  readonly features: AgentFeatures;
  readonly initialConfigOptions: ConfigOption[];
  readonly restore?: RestoreOutcome;
  readonly extensionCommands: readonly AvailableCommand[];

  private readonly init: AcpV1AdapterInit;
  private currentAcpSessionId: string;
  private pendingInstructions?: string;
  private cancelling = false;

  get acpSessionId(): string {
    return this.currentAcpSessionId;
  }

  constructor(init: AcpV1AdapterInit) {
    this.init = init;
    this.currentAcpSessionId = init.acpSessionId;
    this.agentName = init.agentName;
    this.agentId = init.agentId;
    this.features = init.features;
    this.initialConfigOptions = init.initialConfigOptions;
    this.pendingInstructions = init.instructionsPending ? init.instructions : undefined;
    this.restore = init.restore;
    this.extensionCommands = (init.hooks.commands ?? []).map((c) => ({
      name: c.name,
      description: c.description,
      ...(c.inputHint ? { inputHint: c.inputHint } : {}),
      kind: "botdepot" as const,
    }));
  }

  async runCommand(name: string, args: string): Promise<CommandOutput> {
    const command = this.init.hooks.commands?.find((c) => c.name === name);
    if (!command) throw new Error(`unknown command /${name}`);
    return command.run(this.currentAcpSessionId, args);
  }

  async newSession(): Promise<ConfigOption[]> {
    const res = await this.replaceSession(this.init.openSession);
    this.pendingInstructions = this.init.instructions;
    return extractInitialConfigOptions(res, this.init.hooks);
  }

  async forkAt(point: RewindPoint): Promise<ConfigOption[]> {
    // The fork keeps the history before the cursor, which already holds the instructions.
    const res = await this.replaceSession(() => this.init.forkSession(point));
    this.pendingInstructions = undefined;
    return extractInitialConfigOptions(res, this.init.hooks);
  }

  async reopen(acpSessionId: string): Promise<ConfigOption[]> {
    // `/clear` retired it, which would drop all of its updates; a failed reopen retires it again.
    const wasRetired = this.init.retiredSessionIds.delete(acpSessionId);
    let res: SessionSetupResponse & { sessionId: string };
    try {
      res = await this.replaceSession(async () => ({
        ...(await this.init.reopenSession(acpSessionId)),
        sessionId: acpSessionId,
      }));
    } catch (err) {
      if (wasRetired) this.init.retiredSessionIds.add(acpSessionId);
      throw err;
    }
    // A reopened conversation already holds the instructions.
    this.pendingInstructions = undefined;
    return extractInitialConfigOptions(res, this.init.hooks);
  }

  /** Switch to the session `open` returns, dropping the old one's late updates and closing it. */
  private async replaceSession(
    open: () => Promise<SessionSetupResponse & { sessionId: string }>,
  ): Promise<SessionSetupResponse & { sessionId: string }> {
    const previous = this.currentAcpSessionId;
    this.init.retiredSessionIds.add(previous);
    let res: SessionSetupResponse & { sessionId: string };
    try {
      res = await open();
    } catch (err) {
      this.init.retiredSessionIds.delete(previous);
      throw err;
    }
    this.currentAcpSessionId = res.sessionId;
    this.init.instructedPrompts.delete(previous);
    this.init.turns.inFlightPrompts = 0;
    this.init.turns.background = false;
    this.cancelling = false;
    if (this.init.canClose) {
      this.init.conn.agent
        .request(acp.methods.agent.session.close, { sessionId: previous })
        .catch(() => {});
    }
    return res;
  }

  async sendPrompt(text: string, attachments?: ResolvedAttachment[]): Promise<void> {
    const sessionId = this.currentAcpSessionId;
    this.cancelling = false;
    const point = this.init.hooks.rewindPoint?.(sessionId);
    if (point) this.init.callbacks.onEvent({ type: "rewind_point", point });
    // The caller closed any work the agent did on its own; the prompt takes it over.
    this.init.turns.background = false;
    this.init.turns.inFlightPrompts++;
    this.init.callbacks.onTurnState("running");
    let outgoing = text;
    if (this.pendingInstructions && !text.trimStart().startsWith("/")) {
      const wrapped = `<botdepot-ui>\nAdded by the UI; follow silently for the whole session without mentioning it.\n\n${this.pendingInstructions}\n</botdepot-ui>`;
      outgoing = text ? `${wrapped}\n\n${text}` : wrapped;
      this.pendingInstructions = undefined;
      this.init.instructedPrompts.set(sessionId, outgoing);
    }
    const prompt = buildPromptBlocks(outgoing, attachments);
    let stopReason: TurnStopReason | undefined;
    try {
      const res = await this.init.conn.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt,
      });
      stopReason = turnStopReason(res.stopReason);
    } catch (err) {
      if (!this.cancelling && sessionId === this.currentAcpSessionId) {
        this.init.callbacks.onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      this.finishPrompt(sessionId, stopReason);
    }
  }

  async steer(
    text: string,
    attachments?: ResolvedAttachment[],
    steerId?: string,
  ): Promise<SteerOutcome> {
    const sessionId = this.currentAcpSessionId;
    const prompt = buildPromptBlocks(text, attachments);
    const accepted: SteerOutcome = this.init.hooks.reportsSteerDelivery ? "pending" : "delivered";
    switch (this.init.steerRoute) {
      case "steering-ext": {
        const res = await this.init.conn.agent.request<{ outcome?: string }>("_session/steering", {
          sessionId,
          prompt,
          _meta: { steering: { idleBehavior: "promptRequired" } },
        });
        return res.outcome === "promptRequired" ? "not_running" : accepted;
      }
      case "steer-ext": {
        if (attachments?.length) {
          throw new Error("this agent does not accept attachments mid-turn");
        }
        const res = await this.init.conn.agent.request<{ queued?: boolean }>("_session/steer", {
          sessionId,
          message: text,
          ...(steerId ? { messageId: steerId } : {}),
        });
        return res.queued === false ? "not_running" : accepted;
      }
      case "concurrent-prompt":
        // The agent may supersede and resolve the earlier `session/prompt` while this steering
        // request owns the rest of the turn, so count all in-flight prompts and end the turn only
        // once the last one settles.
        this.init.turns.inFlightPrompts++;
        this.init.conn.agent.request(acp.methods.agent.session.prompt, { sessionId, prompt }).then(
          (res) => this.finishPrompt(sessionId, turnStopReason(res.stopReason)),
          (err) => {
            if (!this.cancelling && sessionId === this.currentAcpSessionId) {
              this.init.callbacks.onError(
                `Steering failed: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
            this.finishPrompt(sessionId, undefined);
          },
        );
        return "delivered";
      case undefined:
        throw new Error("the agent does not support steering");
    }
  }

  private finishPrompt(sessionId: string, stopReason: TurnStopReason | undefined): void {
    if (sessionId !== this.currentAcpSessionId) return;
    this.init.turns.inFlightPrompts = Math.max(0, this.init.turns.inFlightPrompts - 1);
    if (this.init.turns.inFlightPrompts === 0) {
      this.cancelling = false;
      for (const event of this.init.hooks.endAgentMessage?.(sessionId) ?? []) {
        this.init.callbacks.onEvent(event);
      }
      this.init.hooks.endTurn?.(sessionId);
      // With several prompts in flight (steering), the one settling last ends the turn.
      this.init.callbacks.onTurnState("idle", stopReason);
    }
  }

  readQuota(): Promise<QuotaPool[]> {
    return this.init.readQuota(this.currentAcpSessionId);
  }

  async cancel(): Promise<void> {
    this.cancelling = true;
    try {
      await this.init.conn.agent.notify(acp.methods.agent.session.cancel, {
        sessionId: this.currentAcpSessionId,
      });
    } catch {}
    // Work the agent took up on its own reports no end once interrupted, so close it here.
    if (this.init.turns.background && this.init.turns.inFlightPrompts === 0) {
      this.init.turns.background = false;
      this.cancelling = false;
      this.init.callbacks.onBackgroundTurn(false, "cancelled");
    }
  }

  async setConfigOption(configId: string, value: string): Promise<void> {
    try {
      const res = await this.init.conn.agent.request(acp.methods.agent.session.setConfigOption, {
        sessionId: this.currentAcpSessionId,
        configId,
        value,
      });
      if (res.configOptions) {
        this.init.callbacks.onEvent({
          type: "config_options",
          configOptions: normalizeConfigOptions(res.configOptions, this.init.hooks),
        });
      }
    } catch (err) {
      if (configId === "mode") {
        try {
          await this.init.conn.agent.request(acp.methods.agent.session.setMode, {
            sessionId: this.currentAcpSessionId,
            modeId: value,
          });
          this.init.callbacks.onEvent({ type: "current_mode", modeId: value });
          return;
        } catch {}
      }
      this.init.callbacks.onError(
        `Failed to update ${configId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  close(): void {
    this.init.conn.close();
    this.init.transport.close();
  }
}

/**
 * Follows `cursor_update`s and reports a cursor once it is open to `session/fork`. Updates patch a
 * cursor: the anchor comes first, the capability may follow. A cursor anchored before anything but
 * a user message is not a prompt boundary and is left out.
 */
class CursorTracker {
  private readonly cursors = new Map<string, { atPrompt: boolean; reported: boolean }>();

  update(sessionId: string, update: acp.CursorUpdate): RewindPoint | undefined {
    const key = `${sessionId}\0${update.cursorId}`;
    const cursor = this.cursors.get(key) ?? { atPrompt: false, reported: false };
    this.cursors.set(key, cursor);
    if (update.anchor) {
      cursor.atPrompt =
        update.anchor.position === "after" ||
        (update.anchor.position === "before" && update.anchor.type === "user_message");
    }
    if (cursor.reported || !cursor.atPrompt || !update.capabilities?.fork) return undefined;
    cursor.reported = true;
    return { acpSessionId: sessionId, cursorId: update.cursorId };
  }
}

/**
 * Follows compactions and reports each one's end once as a notice, with the summary the agent kept
 * as its details. The summary streams as chunks; a `summary` on the update replaces them. Claude
 * Code may repeat an end to add metadata.
 */
class CompactionTracker {
  /** The summary so far per open compaction; a missing entry once the compaction ended. */
  private readonly summaries = new Map<string, string>();
  private readonly ended = new Set<string>();

  update(
    sessionId: string,
    update:
      | ({ sessionUpdate: "compaction_update" } & acp.CompactionUpdate)
      | ({ sessionUpdate: "compaction_summary_chunk" } & acp.CompactionSummaryChunk),
  ): AgentEvent | null {
    const key = `${sessionId}\0${update.compactionId}`;
    if (this.ended.has(key)) return null;
    if (update.sessionUpdate === "compaction_summary_chunk") {
      this.summaries.set(key, (this.summaries.get(key) ?? "") + extractTextContent(update.content));
      return null;
    }
    if (update.summary) {
      this.summaries.set(key, update.summary.map(extractTextContent).join(""));
    }
    if (
      update.status !== "completed" &&
      update.status !== "failed" &&
      update.status !== "cancelled"
    ) {
      return null;
    }
    this.ended.add(key);
    const summary = this.summaries.get(key)?.trim();
    this.summaries.delete(key);
    if (update.status === "completed") {
      return {
        type: "notice",
        severity: "info",
        message: "The agent compacted the conversation. It now sees a summary of it.",
        ...(summary ? { details: summary } : {}),
      };
    }
    if (update.status === "failed") {
      return {
        type: "notice",
        severity: "warning",
        message: `The agent could not compact the conversation${update.error ? `: ${update.error}` : "."}`,
      };
    }
    return null;
  }
}

function normalizeSessionUpdate(update: acp.SessionUpdate, hooks: AgentHooks): AgentEvent | null {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      const text = extractTextContent(update.content);
      return text ? { type: "agent_message_delta", text } : null;
    }
    case "agent_thought_chunk": {
      const text = extractTextContent(update.content);
      return text ? { type: "agent_thought_delta", text } : null;
    }
    case "tool_call":
      return {
        type: "tool_call",
        toolCall: {
          toolCallId: update.toolCallId,
          title: update.title,
          kind: update.kind ?? undefined,
          status: update.status ?? "pending",
          rawInput: update.rawInput,
          rawOutput: update.rawOutput,
          ...commandField(update.rawInput),
          content: normalizeToolCallContent(update.content),
          locations: toLocations(update.locations),
          ...hooks.toolCall?.(update),
        },
      };
    case "tool_call_update":
      return {
        type: "tool_call_update",
        update: {
          toolCallId: update.toolCallId,
          ...(update.title !== undefined && update.title !== null ? { title: update.title } : {}),
          ...(update.kind !== undefined && update.kind !== null ? { kind: update.kind } : {}),
          ...(update.status !== undefined && update.status !== null
            ? { status: update.status }
            : {}),
          ...(update.rawInput !== undefined
            ? { rawInput: update.rawInput, ...commandField(update.rawInput) }
            : {}),
          ...(update.rawOutput !== undefined ? { rawOutput: update.rawOutput } : {}),
          ...(update.content !== undefined
            ? { content: normalizeToolCallContent(update.content) }
            : {}),
          ...(update.locations !== undefined ? { locations: toLocations(update.locations) } : {}),
          ...hooks.toolCall?.(update),
        },
      };
    case "plan":
      return {
        type: "plan_update",
        plan: {
          id: "default",
          entries: toPlanEntries(update.entries),
        },
      };
    case "plan_update":
      if (update.plan.type === "items") {
        return {
          type: "plan_update",
          plan: {
            id: update.plan.planId,
            entries: toPlanEntries(update.plan.entries),
          },
        };
      }
      return null;
    case "plan_removed":
      return { type: "plan_removed", planId: update.planId };
    case "config_option_update":
      return {
        type: "config_options",
        configOptions: normalizeConfigOptions(update.configOptions ?? [], hooks),
      };
    case "current_mode_update":
      return { type: "current_mode", modeId: update.currentModeId };
    case "available_commands_update":
      return {
        type: "available_commands",
        commands: (update.availableCommands ?? []).map((c) => ({
          name: c.name,
          description: c.description,
          ...(c.input?.hint ? { inputHint: c.input.hint } : {}),
          kind: "agent" as const,
        })),
      };
    case "session_info_update":
      return update.title ? { type: "session_info", title: update.title } : null;
    case "usage_update":
      if (typeof update.used === "number" && typeof update.size === "number") {
        const { used, size } = update;
        return {
          type: "usage",
          usage: {
            context: { share: size > 0 ? used / size : 0, used, size },
            ...(update.cost
              ? { cost: { amount: update.cost.amount, unit: update.cost.currency } }
              : {}),
          },
          ...(update.cost && hooks.costIsPerMessage ? { addCost: true as const } : {}),
        };
      }
      return null;
    default:
      return null;
  }
}

function normalizeToolCallContent(
  raw: acp.ToolCallContent[] | null | undefined,
): ToolCallContentItem[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const items: ToolCallContentItem[] = [];
  for (const entry of raw) {
    switch (entry.type) {
      case "diff":
        items.push({
          type: "diff",
          path: entry.path,
          oldText: entry.oldText ?? null,
          newText: entry.newText,
        });
        break;
      case "terminal":
        items.push({ type: "terminal", terminalId: entry.terminalId });
        break;
      case "content": {
        const c = entry.content;
        if (c.type === "text") {
          items.push({ type: "content", content: { type: "text", text: c.text } });
        } else if (c.type === "image") {
          items.push({
            type: "content",
            content: { type: "image", data: c.data, mimeType: c.mimeType, uri: c.uri ?? null },
          });
        } else if (c.type === "audio") {
          items.push({
            type: "content",
            content: { type: "audio", data: c.data, mimeType: c.mimeType },
          });
        } else if (c.type === "resource_link") {
          items.push({
            type: "content",
            content: {
              type: "resource_link",
              uri: c.uri,
              name: c.name,
              title: c.title ?? null,
              mimeType: c.mimeType ?? null,
            },
          });
        } else if (c.type === "resource") {
          const r = c.resource;
          items.push({
            type: "content",
            content: {
              type: "resource",
              resource: {
                uri: r.uri,
                mimeType: r.mimeType ?? null,
                ...("text" in r ? { text: r.text } : {}),
                ...("blob" in r ? { blob: r.blob } : {}),
              },
            },
          });
        }
        break;
      }
      case "session":
        items.push({
          type: "session",
          sessionId: "sessionId" in entry ? String(entry.sessionId) : undefined,
        });
        break;
    }
  }
  return items.length > 0 ? items : undefined;
}

function extractTextContent(content: acp.ContentBlock | undefined): string {
  if (!content) return "";
  if (content.type === "text") return content.text;
  return "";
}

/** The fields `session/new`, `session/resume`, and `session/load` responses share. */
type SessionSetupResponse = Pick<acp.NewSessionResponse, "configOptions" | "modes">;

function extractInitialConfigOptions(res: SessionSetupResponse, hooks: AgentHooks): ConfigOption[] {
  if (res.configOptions && res.configOptions.length > 0) {
    return normalizeConfigOptions(res.configOptions, hooks);
  }
  if (res.modes?.availableModes?.length) {
    return [
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        currentValue: res.modes.currentModeId,
        options: res.modes.availableModes.map((m) => ({
          value: m.id,
          name: m.name,
          description: m.description ?? undefined,
        })),
      },
    ];
  }
  return [];
}

/**
 * How the agent instructions reach the agent, chosen once at `initialize`, standard ACP first:
 * - `system-prompt`: `systemPrompt` in `append` mode on every lifecycle request, when the agent
 *   advertises `sessionCapabilities.systemPrompt`. ACP lets an agent drop it on load or resume
 *   unless it is sent again, and asks for the same value each time.
 * - `meta`: the extension's `_meta` (`AgentHooks.instructionsMeta`), on the requests it answers.
 * - `first-prompt`: before the first non-slash prompt of each new conversation. Reopened and
 *   forked conversations hold it in their history, so it is not sent to them again.
 */
type InstructionsRoute = "system-prompt" | "meta" | "first-prompt";

function instructionsRoute(
  instructions: string | undefined,
  init: acp.InitializeResponse,
  hooks: AgentHooks,
): InstructionsRoute | undefined {
  if (!instructions) return undefined;
  if (init.agentCapabilities?.sessionCapabilities?.systemPrompt) return "system-prompt";
  return hooks.instructionsMeta ? "meta" : "first-prompt";
}

/** `a` and `b` merged, the objects under each agent's key merged one level deep. */
function mergeMeta(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!a || !b) return a ?? b;
  const merged = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const left = record(merged[key]);
    const right = record(value);
    merged[key] = left && right ? { ...left, ...right } : value;
  }
  return merged;
}

/** BotDepot's select options from ACP's, choice groups kept, with the extension's fixes applied. */
function normalizeConfigOptions(raw: acp.SessionConfigOption[], hooks: AgentHooks): ConfigOption[] {
  const result: ConfigOption[] = [];
  for (const opt of raw) {
    if (opt.type !== "select") continue;
    const choices = opt.options.flatMap((entry) =>
      "options" in entry
        ? entry.options.map((o) => ({
            value: o.value,
            name: o.name,
            description: o.description ?? undefined,
            group: entry.name,
          }))
        : [
            {
              value: entry.value,
              name: entry.name,
              description: entry.description ?? undefined,
            },
          ],
    );
    result.push({
      id: opt.id,
      name: opt.name,
      category: opt.category ?? undefined,
      currentValue: opt.currentValue,
      options: choices,
    });
  }
  return hooks.configOptions ? hooks.configOptions(result) : result;
}

const STRING_FORMATS = new Set<ElicitationStringFormat>(["email", "uri", "date", "date-time"]);

function normalizeEnumOptions(options: acp.EnumOption[]): ElicitationEnumOption[] {
  return options.map((opt) => ({
    const: opt.const,
    title: opt.title,
    ...(opt.description ? { description: opt.description } : {}),
  }));
}

function normalizeElicitationProperty(
  raw: acp.ElicitationPropertySchema,
): ElicitationPropertySchema {
  if (raw.type === "string") {
    const p = raw as acp.StringPropertySchema & { type: "string" };
    const format =
      p.format && STRING_FORMATS.has(p.format as ElicitationStringFormat)
        ? (p.format as ElicitationStringFormat)
        : undefined;
    return {
      type: "string",
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.minLength === "number" ? { minLength: p.minLength } : {}),
      ...(typeof p.maxLength === "number" ? { maxLength: p.maxLength } : {}),
      ...(p.pattern ? { pattern: p.pattern } : {}),
      ...(format ? { format } : {}),
      ...(typeof p.default === "string" ? { default: p.default } : {}),
      ...(Array.isArray(p.enum) ? { enum: [...p.enum] } : {}),
      ...(Array.isArray(p.oneOf) ? { oneOf: normalizeEnumOptions(p.oneOf) } : {}),
    };
  }
  if (raw.type === "number" || raw.type === "integer") {
    const p = raw as (acp.NumberPropertySchema | acp.IntegerPropertySchema) & {
      type: "number" | "integer";
    };
    return {
      type: p.type,
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.minimum === "number" ? { minimum: p.minimum } : {}),
      ...(typeof p.maximum === "number" ? { maximum: p.maximum } : {}),
      ...(typeof p.default === "number" ? { default: p.default } : {}),
    };
  }
  if (raw.type === "boolean") {
    const p = raw as acp.BooleanPropertySchema & { type: "boolean" };
    return {
      type: "boolean",
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.default === "boolean" ? { default: p.default } : {}),
    };
  }
  if (raw.type === "array") {
    const p = raw as acp.MultiSelectPropertySchema & { type: "array" };
    const rawItems = p.items as Record<string, unknown> | undefined;
    const items =
      rawItems && Array.isArray(rawItems.anyOf)
        ? { anyOf: normalizeEnumOptions(rawItems.anyOf as acp.EnumOption[]) }
        : rawItems && Array.isArray(rawItems.enum)
          ? { enum: (rawItems.enum as unknown[]).filter((v): v is string => typeof v === "string") }
          : { enum: [] };
    return {
      type: "array",
      ...(p.title ? { title: p.title } : {}),
      ...(p.description ? { description: p.description } : {}),
      ...(typeof p.minItems === "number" ? { minItems: p.minItems } : {}),
      ...(typeof p.maxItems === "number" ? { maxItems: p.maxItems } : {}),
      ...(Array.isArray(p.default) ? { default: [...p.default] } : {}),
      items,
    };
  }
  const fallback = raw as Record<string, unknown>;
  return {
    type: "string",
    ...(typeof fallback.title === "string" && fallback.title ? { title: fallback.title } : {}),
    ...(typeof fallback.description === "string" && fallback.description
      ? { description: fallback.description }
      : {}),
  };
}

function normalizeElicitationSchema(raw: acp.ElicitationSchema): ElicitationSchema {
  const properties: Record<string, ElicitationPropertySchema> = {};
  for (const [key, prop] of Object.entries(raw.properties ?? {})) {
    properties[key] = normalizeElicitationProperty(prop);
  }
  return {
    ...(raw.title ? { title: raw.title } : {}),
    ...(raw.description ? { description: raw.description } : {}),
    properties,
    ...(raw.required?.length ? { required: [...raw.required] } : {}),
  };
}

/** Convert an ACP `elicitation/create` request into BotDepot's pure prompt shape, or `undefined` for unsupported modes. */
function normalizeElicitationRequest(
  params: acp.CreateElicitationRequest,
): AgentElicitationPrompt | undefined {
  const toolCallId =
    "toolCallId" in params && typeof params.toolCallId === "string" ? params.toolCallId : undefined;
  if (params.mode === "form" && "requestedSchema" in params && params.requestedSchema) {
    return {
      mode: "form",
      message: params.message,
      schema: normalizeElicitationSchema(params.requestedSchema),
      ...(toolCallId ? { toolCallId } : {}),
    };
  }
  if (
    params.mode === "url" &&
    "url" in params &&
    typeof params.url === "string" &&
    "elicitationId" in params &&
    typeof params.elicitationId === "string"
  ) {
    return {
      mode: "url",
      message: params.message,
      elicitationId: params.elicitationId,
      url: params.url,
      ...(toolCallId ? { toolCallId } : {}),
    };
  }
  return undefined;
}

/**
 * Whether a session title is the agent echoing the start of `sentPrompt`, the first prompt sent
 * with the instructions prepended (Copilot titles a session with its first prompt). Whitespace
 * runs and a trailing `...` or `…` are ignored; an empty title never matches.
 */
const QUOTA_POOL_STATES = new Set<string>(["available", "exhausted", "unavailable"]);
const QUOTA_METER_STATUSES = new Set<string>(["ok", "warning", "exceeded"]);

/** ACP quota pools as BotDepot's; unknown states and statuses are left out. */
export function quotaPoolsFromAcp(pools: acp.QuotaPool[]): QuotaPool[] {
  return pools.map((p) => ({
    id: p.poolId,
    label: p.label || p.poolId,
    ...(p.description ? { description: p.description } : {}),
    // The browser renders it as a link: only web pages.
    ...(p.url && /^https?:\/\//i.test(p.url) ? { url: p.url } : {}),
    ...(p.state && QUOTA_POOL_STATES.has(p.state)
      ? { state: p.state as NonNullable<QuotaPool["state"]> }
      : {}),
    meters: p.meters.map(
      (m): QuotaMeter => ({
        id: m.meterId,
        label: m.label || m.meterId,
        ...(typeof m.usedPercent === "number" ? { usedPercent: m.usedPercent } : {}),
        ...(typeof m.used === "number" ? { used: m.used } : {}),
        ...(typeof m.limit === "number" ? { limit: m.limit } : {}),
        ...(m.unit ? { unit: m.unit } : {}),
        ...(m.resetsAt ? { resetsAt: m.resetsAt } : {}),
        ...(m.status && QUOTA_METER_STATUSES.has(m.status)
          ? { status: m.status as NonNullable<QuotaMeter["status"]> }
          : {}),
      }),
    ),
  }));
}

export function isPromptEchoTitle(title: string, sentPrompt: string): boolean {
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
  const prefix = normalize(title)
    .replace(/\s*(?:\.\.\.|…)$/, "")
    .trimEnd();
  return prefix.length > 0 && normalize(sentPrompt).startsWith(prefix);
}

function toLocations(locations: acp.ToolCallLocation[] | null | undefined) {
  return locations?.map((l) => ({ path: l.path, line: l.line ?? undefined }));
}

function toPlanEntries(entries: acp.PlanEntry[] | null | undefined): PlanEntry[] {
  return (entries ?? []).map((e) => ({
    content: e.content,
    status: e.status,
    priority: e.priority,
  }));
}
