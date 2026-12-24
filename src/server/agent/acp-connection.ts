/** Connects to an agent over ACP: `initialize`, the first session, and the client side of its requests. */
import * as acp from "@agentclientprotocol/sdk/unstable";
import type { AgentFeatures, QuotaPool } from "../../protocol/ws-ui.ts";
import { packageVersion } from "../../shared/cli-command.ts";
import { AcpV1Adapter, type OpenedSession, type TurnTracker } from "./acp-adapter.ts";
import { normalizeElicitationRequest } from "./acp-elicitation.ts";
import {
  CompactionTracker,
  CursorTracker,
  extractInitialConfigOptions,
  normalizeSessionUpdate,
  normalizeToolCallContent,
  quotaPoolsFromAcp,
  toLocations,
} from "./acp-updates.ts";
import type {
  AgentAdapter,
  AgentAdapterCallbacks,
  AgentEvent,
  ForkPoint,
  McpServerConfig,
  RestoreOutcome,
} from "./agent.ts";
import {
  type AgentHooks,
  commandField,
  type LifecycleRequest,
  record,
  type SteerRoute,
} from "./agent-extension.ts";
import type { AgentTransport } from "./agent-transport.ts";
import { clientCapabilityMeta, resolveAgentExtension } from "./extension-registry.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `session/update` kinds that end the reply block before them. */
const TURN_CONTENT = new Set<acp.SessionUpdate["sessionUpdate"]>([
  "user_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
]);

interface ConnectAcpOptions {
  cwd: string;
  command: string;
  instructions?: string;
  mcpServers?: McpServerConfig[];
  /**
   * Reopen this earlier ACP session instead of starting a new one: `session/resume` when
   * advertised, else `session/load` with its replay dropped (BotDepot already has the transcript).
   * Falls back to `session/new` when neither works.
   */
  restoreSessionId?: string;
  /**
   * Used when there is no session to reopen, for the first agent of a copied BotDepot session:
   * start from a `session/fork` of the original at this point. Falls back to `session/new`.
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
 * Connect to the agent on `transport` and open its first ACP session: reopened, forked, or new, as
 * `opts` asks. Throws when the agent refuses `initialize` or a new session.
 */
export async function connectAcpAgent(
  transport: AgentTransport,
  opts: ConnectAcpOptions,
  callbacks: AgentAdapterCallbacks,
): Promise<AgentAdapter> {
  const stream = transportToAcpStream(transport);
  /** Sessions replaced by a new, forked, or reopened one; their late updates are dropped. */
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
   * The params of a session `request`, with the instructions added when they go in `systemPrompt`
   * or `_meta`. Those are not part of the conversation, so sending them again when a session is
   * reopened does not repeat them in its history.
   */
  const lifecycleParams = (
    request: LifecycleRequest,
    meta?: Record<string, unknown>,
  ): Pick<acp.NewSessionRequest, "cwd" | "mcpServers" | "systemPrompt" | "_meta"> => {
    const base = { cwd: opts.cwd, mcpServers: opts.mcpServers ?? [] };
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
  const openSession = async (): Promise<OpenedSession> => {
    const res = await conn.agent.request(acp.methods.agent.session.new, {
      ...lifecycleParams("new"),
    });
    return { sessionId: res.sessionId, configOptions: extractInitialConfigOptions(res, hooks) };
  };

  /** `session/load` with its history replay dropped: BotDepot already has the transcript. */
  const loadSession = async (sessionId: string): Promise<OpenedSession> => {
    replayingSessionId = sessionId;
    try {
      const res = await conn.agent.request(acp.methods.agent.session.load, {
        sessionId,
        ...lifecycleParams("load", hooks.reopenMeta),
      });
      return { sessionId, configOptions: extractInitialConfigOptions(res, hooks) };
    } finally {
      replayingSessionId = undefined;
    }
  };

  const forkSession = async (point: ForkPoint): Promise<OpenedSession> => {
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
    if (hooks.loadAfterFork) return loadSession(fork.sessionId);
    return { sessionId: fork.sessionId, configOptions: extractInitialConfigOptions(fork, hooks) };
  };

  /** Reopen an earlier session; throws when the agent cannot. */
  const reopenSession = async (sessionId: string): Promise<OpenedSession> => {
    if (initRes.agentCapabilities?.sessionCapabilities?.resume) {
      const res = await conn.agent.request(acp.methods.agent.session.resume, {
        sessionId,
        ...lifecycleParams("resume"),
      });
      return { sessionId, configOptions: extractInitialConfigOptions(res, hooks) };
    }
    if (initRes.agentCapabilities?.loadSession) return loadSession(sessionId);
    throw new Error("the agent does not support session/resume or session/load");
  };

  /**
   * Reopen `opts.restoreSessionId`, or fork `opts.forkFrom`, or start a new session when there is
   * neither or it fails.
   */
  const startSession = async (): Promise<OpenedSession & { restore?: RestoreOutcome }> => {
    let restore: RestoreOutcome | undefined;
    try {
      if (opts.restoreSessionId) {
        return { ...(await reopenSession(opts.restoreSessionId)), restore: { kind: "restored" } };
      }
      if (opts.forkFrom) {
        return { ...(await forkSession(opts.forkFrom)), restore: { kind: "forked" } };
      }
    } catch (err) {
      restore = { kind: "failed", reason: err instanceof Error ? err.message : String(err) };
    }
    return { ...(await openSession()), restore };
  };
  const { sessionId, configOptions, restore } = await startSession();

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
    initialConfigOptions: configOptions,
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

/**
 * Merge two `_meta` objects. When both have an object under the same key, its fields are merged
 * too; otherwise the value from `b` wins.
 */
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

/**
 * Whether a session title is the agent echoing the start of `sentPrompt`, the first prompt sent
 * with the instructions prepended (Copilot titles a session with its first prompt). Whitespace
 * runs and a trailing `...` or `…` are ignored; an empty title never matches.
 */
export function isPromptEchoTitle(title: string, sentPrompt: string): boolean {
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
  const prefix = normalize(title)
    .replace(/\s*(?:\.\.\.|…)$/, "")
    .trimEnd();
  return prefix.length > 0 && normalize(sentPrompt).startsWith(prefix);
}
