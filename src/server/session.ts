/** Protocol-agnostic session state: timeline, prompt queue, artifacts, MDX, persistence, and permissions. */
import { randomUUID } from "node:crypto";
import path from "node:path";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { WebSocket } from "ws";
import type { CompiledDiagram } from "../diagram/drawing.ts";
import type { ClientOs } from "../protocol/ws-agent.ts";
import type { HostWriteResult } from "../protocol/ws-host.ts";
import type {
  AgentFeatures,
  ArtifactDiagnostic,
  ArtifactEntry,
  AvailableCommand,
  CompiledBlock,
  ConfigOption,
  ElicitationRequest,
  ElicitationResponse,
  NoticeSeverity,
  PermissionRequest,
  PermissionScope,
  Plan,
  PromptAttachment,
  PromptOrigin,
  PromptReference,
  QueuedPrompt,
  ServerToUiMessage,
  SessionData,
  SessionInfo,
  SessionLiveState,
  SessionStatus,
  SessionSummary,
  SourceArtifactKind,
  SteerStatus,
  TimelineItem,
  ToolCallContentItem,
  ToolCallLocation,
  ToolCallState,
  TurnStopReason,
  UsageInfo,
} from "../protocol/ws-ui.ts";
import { HostFsError, tildePath } from "../shared/host-fs.ts";
import { formatMemberPart, formatPost, type TeamPost } from "../shared/team-frame.ts";
import {
  type AgentAdapter,
  type AgentElicitationPrompt,
  type AgentEvent,
  type AgentPermissionPrompt,
  connectAcpAgent,
  type ForkPoint,
  type PermissionDecision,
  type ResolvedAttachment,
  type RewindPoint,
  type SteerOutcome,
} from "./agent-adapter.ts";
import type { AgentPreferences } from "./agent-preferences.ts";
import type { AgentTransport } from "./agent-transport.ts";
import { artifactReference, compileArtifact, type SubmitArtifactResult } from "./artifacts.ts";
import { type AppConfig, defaultConfig } from "./config.ts";
import { detectFile } from "./file-kind.ts";
import { type GuestSessionRef, type Guests, parseLeadingMentions } from "./guests.ts";
import type { HostRpcClient, SessionFileProvider } from "./host-rpc.ts";
import { LocalFileProvider } from "./local-file-provider.ts";
import { compileMarkdownBlocks } from "./mdx.ts";
import { mcpAllowPolicy, type PermissionPolicy } from "./permission-policy.ts";
import { diagramPictureFile } from "./picture.ts";
import { type PictureFile, pictureFormatOf } from "./picture-file.ts";
import { ProcessAgentTransport, type ProcessExit, type ProcessSpec } from "./process-transport.ts";
import { withPrompt } from "./prompt-history.ts";
import { formatPromptWithReferences } from "./prompt-references.ts";
import { agentInstructions, groupChatIntro, memberJoin, teamMessage } from "./prompts.ts";
import { ResumableAgentTransport } from "./resumable-ws.ts";
import { sessionName } from "./session-name.ts";
import {
  type ArchivedSession,
  appendSessionLog,
  type ForkSource,
  readAttachment,
  removeArtifactData,
  type SessionLogRecord,
  writeArtifact,
  writeArtifactData,
} from "./store.ts";
import { TeamContext } from "./team-context.ts";
import type { PictureTheme } from "./theme-values.ts";
import { toolCallTarget } from "./tool-call-target.ts";
import { isAutoApprovedToolRequest } from "./tools.ts";

/** Largest file an agent may submit as an artifact. */
const MAX_ARTIFACT_FILE_BYTES = 10 * 1024 * 1024;
/** Artifact ids: short names of letters, digits, `.`, `_`, and `-`, which are also their file names. */
const ARTIFACT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** A failed submit result when `id` is not a valid artifact id, else undefined. */
function invalidArtifactId(id: string): SubmitArtifactResult | undefined {
  if (ARTIFACT_ID_RE.test(id)) return undefined;
  return {
    ok: false,
    rev: 0,
    diagnostics: [
      {
        severity: "error",
        code: "INVALID_ID",
        message: `Artifact id "${id}" must be up to 80 letters, digits, ".", "_", or "-", starting with a letter or digit.`,
      },
    ],
  };
}

/** The revision after every revision `prev` has had, good or failed. */
function nextArtifactRev(prev: ArtifactEntry | undefined): number {
  return Math.max(prev?.rev ?? 0, prev?.error?.rev ?? 0) + 1;
}

/** How much of the latest prompt the session summary carries. */
const LAST_PROMPT_CHARS = 280;
/** Statuses of a turn in progress; leaving one for `idle` ends a turn. */
const ACTIVE_TURN_STATUSES: ReadonlySet<SessionStatus> = new Set([
  "running",
  "waiting_permission",
  "waiting_input",
]);
/** How many of a launched agent's last stderr lines a failure notice shows. */
const STDERR_NOTICE_LINES = 8;

/** `/clear`, run by BotDepot unless the agent advertises its own `clear` command. */
const CLEAR_COMMAND: AvailableCommand = {
  name: "clear",
  description: "Start a new conversation with the same agent and hide the earlier one",
  builtin: true,
};

/** `/compact`, run by BotDepot when the agent can compact but has no `compact` command. */
const COMPACT_COMMAND: AvailableCommand = {
  name: "compact",
  description: "Summarize the conversation so far to free context",
  builtin: true,
};

/** `/invite`, always owned by BotDepot. */
const INVITE_COMMAND: AvailableCommand = {
  name: "invite",
  description: "Invite another session into this chat as a @guest",
  inputHint: "<session>",
  builtin: true,
};

/** `/part`, always owned by BotDepot. */
const PART_COMMAND: AvailableCommand = {
  name: "part",
  description: "Remove a @guest from this chat, or leave a @host's chat",
  inputHint: "<@name>",
  builtin: true,
};

interface PendingPermissionRequest {
  request: PermissionRequest;
  /** The tool call the request is for, with the request's own content and locations if it sent any. */
  toolCallId?: string;
  content?: ToolCallContentItem[];
  locations?: ToolCallLocation[];
  resolve: (decision: PermissionDecision) => void;
}

interface PendingElicitationRequest {
  request: ElicitationRequest;
  resolve: (response: ElicitationResponse) => void;
}

export interface SessionInit {
  id: string;
  cwd: string;
  title?: string;
  command: string;
  args: string[];
  hostId?: string;
  hostname?: string;
  os?: ClientOs;
  homeDir?: string;
  hostCommand?: string;
  hostArgs?: string[];
  config?: AppConfig;
  /** When the session started, for one loaded from its log; otherwise now (or the continued one's). */
  createdAt?: number;
  /** The config values users chose per agent: a new session starts with them, and user picks update them. */
  agentPreferences?: AgentPreferences;
  emit: (msg: ServerToUiMessage) => void;
  getMcpServers?: (sessionId: string, supportsHttp: boolean) => acp.McpServer[];
  /** Cross-session guest coordinator shared across sessions on the server. */
  guests?: Guests;
  /**
   * An ended session with the same id to continue: its timeline, artifacts, title, ACP session
   * id, and config values carry over, and `attachAndStart` reopens the agent's session.
   */
  continueFrom?: Session;
}

export class Session {
  readonly id: string;
  readonly cwd: string;
  readonly command: string;
  readonly args: string[];
  readonly hostId?: string;
  readonly hostname?: string;
  readonly os?: ClientOs;
  readonly homeDir?: string;
  readonly hostCommand?: string;
  readonly hostArgs?: string[];
  readonly createdAt: number;

  private title: string;
  /** The user named the session (`--title` or a rename), so the agent's titles no longer apply. */
  private titleByUser: boolean;
  private agentName?: string;
  private features?: AgentFeatures;
  private status: SessionStatus = "connecting";
  private statusBeforeDisconnect?: SessionStatus;
  private updatedAt: number;
  private items: TimelineItem[] = [];
  private configOptions: ConfigOption[] = [];
  /** The ACP session id, persisted so a later attach can reopen it. */
  private acpSessionId?: string;
  /** Config option values as last persisted; restored on continue. */
  private configValues: Record<string, string> = {};
  /** Where the agent can rewind to, by the id of the prompt it comes just before. */
  private rewindPoints = new Map<string, RewindPoint>();
  /**
   * The point the last rewind forked at, until the next prompt takes it: the history before that
   * prompt is that point. Agents announce no cursor for the first prompt of a fork.
   */
  private forkedAt?: RewindPoint;
  private copiedFrom?: { sessionId: string; title: string };
  /** A copy's source to fork, until its first agent has started. */
  private forkSource?: ForkSource;
  /**
   * Set from the start of opening an ACP session (attach, `/clear`, rewind) until the saved config
   * values are applied to it. Meanwhile config updates show but are not persisted: the agent may
   * announce the new session's defaults (Kiro does during `session/new`), and they must not
   * replace the values that are about to be applied.
   */
  private openingSession = false;
  private availableCommands: AvailableCommand[] = [];
  private usage?: UsageInfo;
  private usageDirty = false;
  private adapter?: AgentAdapter;
  private transport?: AgentTransport;
  private hostClient?: HostRpcClient;
  /** The server's own file system, for an agent the server launched. */
  private localFiles?: SessionFileProvider;
  /** A launched agent's failed start or exit is already in the timeline. */
  private exitReported = false;
  /** The user terminated the agent, so a failed start that follows is no error. */
  private terminated = false;

  private activeAssistantId?: string;
  private activeThoughtId?: string;
  /** A prompt turn runs (or `/compact`, `/clear`, rewind, or the agent's start holds the session). */
  private turnActive = false;
  /** The agent works on its own without a prompt; see `AgentAdapterCallbacks.onBackgroundTurn`. */
  private backgroundActive = false;
  /** Steered `user_message` ids still buffered by the agent, in send order. */
  private pendingSteers: string[] = [];
  /** Steer ids whose `adapter.steer()` has not resolved yet, in send order. */
  private inflightSteers: string[] = [];
  /** Delivery updates that arrived before `adapter.steer()` resolved. */
  private earlySteerStatus = new Map<string, "delivered" | "dropped">();
  /** Last pending steer count reported by `steer_queue` snapshots (Pi). */
  private lastSteerQueueLen = 0;
  /** Set by `cancel()` until the turn settles, so a cleared `steer_queue` marks steers dropped. */
  private cancelling = false;
  private queuedPrompts: QueuedPrompt[] = [];
  private plans = new Map<string, Plan>();
  private sessionHeaderWritten = false;
  private readonly config: AppConfig;
  /** Answer permission requests before the user sees them. */
  private readonly permissionPolicies: readonly PermissionPolicy[];
  private readonly agentPreferences?: AgentPreferences;
  private toolCalls = new Map<string, ToolCallState>();
  private promptHistory: string[] = [];
  private dirtyToolCalls = new Set<string>();
  private artifacts = new Map<string, ArtifactEntry>();
  private blockCache = new Map<string, CompiledBlock>();
  private compileQueue: Promise<void> = Promise.resolve();
  private permissionRequests = new Map<string, PendingPermissionRequest>();
  private elicitationRequests = new Map<string, PendingElicitationRequest>();
  private emit: (msg: ServerToUiMessage) => void;
  /** Set once the session is deleted; it then neither emits nor persists. */
  private disposed = false;
  private getMcpServers?: (sessionId: string, supportsHttp: boolean) => acp.McpServer[];
  private readonly guests?: Guests;
  /** Whether the one-time group-chat intro has been prepended in the current ACP conversation. */
  private groupChatIntroSent = false;
  /** Guest `agent_message` items buffered while this host session is running a turn. */
  private pendingGuestReplies: Array<Extract<TimelineItem, { kind: "agent_message" }>> = [];
  /** Incoming cross-session prompts buffered while this session is running a turn. */
  private pendingIncomingPrompts: Array<() => Promise<void>> = [];
  /** Team chat messages this agent was not sent (`@guest` prompts, guest notes), for its next prompt. */
  private teamContext = new TeamContext();
  /** `botdepot-team-join` and `botdepot-team-part` frames for the agent, sent with its next team chat prompt. */
  private memberChanges: string[] = [];
  /** Whether the current agent process has reached BotDepot's MCP server (`POST /api/mcp`). */
  private mcpContacted = false;
  /** Whether the session has shown the notice that the agent never reached the MCP server. */
  private mcpWarned = false;

  constructor(init: SessionInit) {
    this.id = init.id;
    this.cwd = init.cwd;
    this.command = init.command;
    this.args = init.args;
    this.hostId = init.hostId;
    this.hostname = init.hostname;
    this.os = init.os;
    this.homeDir = init.homeDir;
    this.hostCommand = init.hostCommand;
    this.hostArgs = init.hostArgs;
    this.config = init.config ?? defaultConfig;
    this.permissionPolicies = [mcpAllowPolicy(this.config.permissions.allow)];
    this.agentPreferences = init.agentPreferences;
    const explicitTitle = init.title?.trim();
    this.title = explicitTitle || path.basename(init.cwd) || init.cwd;
    this.titleByUser = Boolean(explicitTitle);
    this.createdAt = init.continueFrom?.createdAt ?? init.createdAt ?? Date.now();
    this.updatedAt = this.createdAt;
    this.emit = init.emit;
    this.getMcpServers = init.getMcpServers;
    this.guests = init.guests;
    const prev = init.continueFrom;
    // A continued session keeps its name unless `--title` gives it a new one.
    if (this.guests && (!prev || explicitTitle)) {
      this.title = this.guests.uniqueTitle(this.id, this.title);
    }
    if (prev) {
      this.items = prev.items;
      this.promptHistory = prev.promptHistory;
      this.artifacts = prev.artifacts;
      this.usage = prev.usage;
      this.acpSessionId = prev.acpSessionId;
      this.configValues = prev.configValues;
      this.rewindPoints = prev.rewindPoints;
      this.copiedFrom = prev.copiedFrom;
      this.forkSource = prev.forkSource;
      this.teamContext = prev.teamContext;
      this.sessionHeaderWritten = true;
      if (explicitTitle) {
        // The header holds the first name; a new `--title` on continue is logged like a rename.
        this.logRecord({ type: "session_info", title: this.title, byUser: true, ts: Date.now() });
      } else {
        this.title = prev.title;
        this.titleByUser = prev.titleByUser;
      }
    }
  }

  static fromArchived(
    archived: ArchivedSession,
    emit: (msg: ServerToUiMessage) => void,
    guests?: Guests,
  ): Session {
    const { data } = archived;
    const s = new Session({
      id: data.id,
      cwd: data.cwd,
      command: data.command,
      args: data.args,
      hostId: data.hostId,
      hostname: data.hostname,
      os: data.os,
      homeDir: archived.homeDir,
      hostCommand: data.hostCommand,
      hostArgs: data.hostArgs,
      createdAt: data.createdAt,
      emit,
      guests,
    });
    s.title = data.title;
    s.titleByUser = archived.titleByUser;
    s.agentName = data.agentName;
    s.features = data.features;
    s.status = data.status;
    s.updatedAt = data.updatedAt;
    s.items = data.items;
    s.configOptions = data.configOptions;
    s.availableCommands = data.availableCommands;
    s.usage = data.usage;
    s.promptHistory = data.promptHistory;
    s.acpSessionId = archived.acpSessionId;
    s.configValues = archived.configValues;
    s.rewindPoints = archived.rewindPoints;
    s.copiedFrom = archived.copiedFrom;
    s.forkSource = archived.forkSource;
    s.sessionHeaderWritten = true;
    for (const art of data.artifacts ?? []) {
      s.artifacts.set(art.id, art);
    }
    return s;
  }

  info(): SessionInfo {
    const guests = this.guests?.listGuests(this.id);
    const hosts = this.guests?.listHosts(this.id);
    return {
      id: this.id,
      title: this.title,
      name: sessionName(this.title),
      cwd: this.cwd,
      command: this.command,
      args: this.args,
      ...(this.hostId ? { hostId: this.hostId } : {}),
      ...(this.hostname ? { hostname: this.hostname } : {}),
      ...(this.os ? { os: this.os } : {}),
      displayCwd: tildePath(this.cwd, this.homeDir),
      ...(this.hostCommand ? { hostCommand: this.hostCommand } : {}),
      ...(this.hostArgs ? { hostArgs: this.hostArgs } : {}),
      agentName: this.agentName,
      features: this.features,
      ...(this.copiedFrom ? { copiedFrom: this.copiedFrom } : {}),
      ...(this.forkSource ? { awaitingAgent: true as const } : {}),
      status: this.status,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      summary: this.summary(),
      ...(guests?.length ? { guests } : {}),
      ...(hosts?.length ? { hosts } : {}),
    };
  }

  /** Lightweight view for `Guests` without calling `info()` (avoids recursive guest lookups). */
  guestRef(): GuestSessionRef {
    return {
      id: this.id,
      title: this.title,
      agentName: this.agentName,
      status: this.status,
      artifacts: this.artifacts,
    };
  }

  /** Append a record initiated by `Guests` (e.g. `guest_invite` / `guest_uninvite`) to this session's log. */
  appendExternalLog(record: SessionLogRecord): void {
    this.logRecord(record);
  }

  /** Broadcast updated `SessionInfo` after guest links change. */
  notifyInfoChanged(): void {
    this.emitInfo();
  }

  /** Push a notice initiated by `Guests` (e.g. when addressing an ended guest). */
  pushExternalNotice(severity: NoticeSeverity, message: string): void {
    this.pushNotice(severity, message);
  }

  /** Prompt and tool call counts, the latest prompt, the model, and context usage. */
  private summary(): SessionSummary {
    let prompts = 0;
    let toolCalls = 0;
    let lastPrompt: string | undefined;
    for (const item of this.items) {
      if (item.kind === "user_message") {
        prompts++;
        lastPrompt = item.text || item.attachments?.map((a) => a.name).join(", ");
      } else if (item.kind === "tool_call") {
        toolCalls++;
      }
    }
    const modelOption = this.configOptions.find(
      (o) => o.category === "model" || o.id === "model" || o.name.toLowerCase() === "model",
    );
    const model = modelOption?.options.find((c) => c.value === modelOption.currentValue)?.name;
    return {
      prompts,
      toolCalls,
      ...(lastPrompt ? { lastPrompt: lastPrompt.slice(0, LAST_PROMPT_CHARS) } : {}),
      ...(model ? { model } : {}),
      ...(this.usage ? { usage: this.usage } : {}),
    };
  }

  attachHostClient(client: HostRpcClient): void {
    this.hostClient?.close();
    this.hostClient = client;
  }

  detachHostClient(client: HostRpcClient): void {
    if (this.hostClient === client) {
      this.hostClient = undefined;
    }
  }

  /** The live `/ws/host` provider, the server's file system for a launched agent, or `null`. */
  getFileProvider(): SessionFileProvider | null {
    if (this.hostClient?.isOpen) return this.hostClient;
    return this.localFiles ?? null;
  }

  /** Explicit default config values saved for the attached agent. */
  configDefaults(): Record<string, string> {
    return this.adapter && this.agentPreferences
      ? this.agentPreferences.get(this.adapter.agentId)
      : {};
  }

  /** Stable agent identity while attached (`AgentAdapter.agentId`). */
  agentId(): string | undefined {
    return this.adapter?.agentId;
  }

  /** Broadcast the agent's current saved defaults to subscribed UI clients. */
  syncConfigDefaults(): void {
    this.emitPatch({ configDefaults: this.configDefaults() });
  }

  data(): SessionData {
    return {
      ...this.info(),
      items: this.items.map((item) => this.uiItem(item)),
      artifacts: this.listArtifacts(),
      configOptions: this.configOptions,
      configDefaults: this.configDefaults(),
      availableCommands: this.listCommands(),
      usage: this.usage,
      queuedPrompts: this.queuedPrompts,
      permissionRequests: this.listPermissionRequests(),
      elicitationRequests: this.listElicitationRequests(),
      plans: this.listPlans(),
      promptHistory: this.promptHistory,
    };
  }

  /** The agent's slash commands, plus BotDepot's own (`/invite` and `/part` always take precedence). */
  listCommands(): AvailableCommand[] {
    const ownedNames = this.guests ? new Set(["invite", "part"]) : null;
    const agentCommands = ownedNames
      ? this.availableCommands.filter((c) => !ownedNames.has(c.name))
      : this.availableCommands;
    return [...agentCommands, ...this.builtinCommands()];
  }

  /** BotDepot's commands the session offers: `/invite` and `/part` when group chat is active, plus `/clear` and `/compact`. */
  private builtinCommands(): AvailableCommand[] {
    const builtins: AvailableCommand[] = [];
    if (this.adapter) {
      const adapterBuiltins = this.adapter.features.canCompact
        ? [CLEAR_COMMAND, COMPACT_COMMAND]
        : [CLEAR_COMMAND];
      for (const cmd of adapterBuiltins) {
        if (!this.agentHasCommand(cmd.name)) builtins.push(cmd);
      }
    }
    if (this.guests) {
      builtins.push(INVITE_COMMAND, PART_COMMAND);
    }
    return builtins;
  }

  private agentHasCommand(name: string): boolean {
    return this.availableCommands.some((c) => c.name === name);
  }

  listPermissionRequests(): PermissionRequest[] {
    return [...this.permissionRequests.values()].map((p) => {
      const timeline = p.toolCallId ? this.toolCalls.get(p.toolCallId) : undefined;
      const content = p.content ?? timeline?.content;
      const locations = p.locations ?? timeline?.locations;
      if (!content && !locations) return p.request;
      const target = toolCallTarget(
        { toolCallId: p.toolCallId ?? "", title: "", status: "pending", content, locations },
        this.cwd,
        this.homeDir,
      );
      return {
        ...p.request,
        toolCall: {
          ...(content ? { content } : {}),
          ...(locations ? { locations } : {}),
          ...(target ? { target } : {}),
        },
      };
    });
  }

  listElicitationRequests(): ElicitationRequest[] {
    return [...this.elicitationRequests.values()].map((p) => p.request);
  }

  listPlans(): Plan[] {
    return [...this.plans.values()];
  }

  getArtifact(id: string): ArtifactEntry | undefined {
    return this.artifacts.get(id);
  }

  listArtifacts(): ArtifactEntry[] {
    return [...this.artifacts.values()];
  }

  /** Compile `source` as a `kind` artifact `id`; a failed compile keeps the last good revision. */
  async submitSource(
    kind: SourceArtifactKind,
    id: string,
    source: string,
    caption?: string,
  ): Promise<SubmitArtifactResult> {
    const invalid = invalidArtifactId(id);
    if (invalid) return invalid;
    const compiled = await compileArtifact(kind, source);
    // Read the revision after compiling, since another submit of `id` may have finished meanwhile.
    const prev = this.artifacts.get(id);
    const rev = nextArtifactRev(prev);
    if (!compiled.ok) return this.failArtifact(id, rev, compiled.diagnostics, caption, kind);
    if (prev?.file) removeArtifactData(this.id, id);
    return this.storeArtifact({
      kind,
      id,
      caption: caption ?? prev?.caption,
      rev,
      source,
      compiled: compiled.compiled,
      diagnostics: compiled.diagnostics,
      updatedAt: Date.now(),
    });
  }

  /**
   * Store a copy of the file at `filePath` on the session's host as artifact `id`, with its kind
   * detected from the content; a file that cannot be read keeps the last good revision.
   */
  async submitFile(id: string, filePath: string, caption?: string): Promise<SubmitArtifactResult> {
    const invalid = invalidArtifactId(id);
    if (invalid) return invalid;
    const rev = nextArtifactRev(this.artifacts.get(id));
    const provider = this.getFileProvider();
    if (!provider) {
      return this.failArtifact(id, rev, [
        {
          severity: "error",
          code: "HOST_UNAVAILABLE",
          message: "The session's host is not connected, so the file cannot be read.",
        },
      ]);
    }
    let read: Awaited<ReturnType<SessionFileProvider["read"]>>;
    try {
      read = await provider.read(filePath, MAX_ARTIFACT_FILE_BYTES);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return this.failArtifact(id, rev, [{ severity: "error", code: "FILE_UNREADABLE", message }]);
    }
    if (read.data.length === 0) {
      return this.failArtifact(id, rev, [
        { severity: "error", code: "FILE_EMPTY", message: `${read.displayPath} is empty.` },
      ]);
    }
    const prev = this.artifacts.get(id);
    const { kind, mimeType } = detectFile(read.data);
    try {
      if (!this.disposed) writeArtifactData(this.id, id, read.data);
    } catch {
      // Non-fatal persistence error.
    }
    return this.storeArtifact({
      kind,
      id,
      caption: caption ?? prev?.caption,
      rev,
      file: { name: path.basename(read.resolvedPath), mimeType, size: read.data.length },
      diagnostics: [],
      updatedAt: Date.now(),
    });
  }

  /**
   * Save diagram artifact `id` as an SVG or PNG file at `filePath` on the session's host, by its
   * extension, in `theme`, `width` pixels wide when given. Fails on an unknown id, a file artifact,
   * or an unsupported extension.
   */
  async savePicture(
    id: string,
    filePath: string,
    theme: PictureTheme,
    width?: number,
  ): Promise<{ ok: boolean; text: string }> {
    const fail = (text: string) => ({ ok: false, text });
    const entry = this.artifacts.get(id);
    if (!entry) {
      const diagrams = this.listArtifacts().filter((a) => a.kind === "diagram" && a.compiled);
      return fail(
        `There is no artifact "${id}". ${
          diagrams.length
            ? `Diagrams in this session: ${diagrams.map((a) => a.id).join(", ")}.`
            : "Submit a diagram first."
        }`,
      );
    }
    if (entry.kind !== "diagram") {
      return fail(
        `"${id}" is a ${entry.kind} artifact, which is already a file. Only diagrams have pictures.`,
      );
    }
    if (!entry.compiled) {
      return fail(`"${id}" has not compiled yet. Fix its diagnostics and submit it again.`);
    }
    const format = pictureFormatOf(filePath);
    if (!format) return fail(`${filePath} must end in .svg or .png, which picks the format.`);
    const provider = this.getFileProvider();
    if (!provider) {
      return fail("The session's host is not connected, so the picture cannot be saved.");
    }
    let picture: PictureFile;
    let written: HostWriteResult;
    try {
      picture = await diagramPictureFile(entry.compiled as CompiledDiagram, theme, format, width);
      written = await provider.write(filePath, picture.data);
    } catch (err) {
      if (err instanceof HostFsError && err.code === "METHOD_NOT_FOUND") {
        return fail(
          "This host's `botdepot attach` cannot write files. Restart it with the current version.",
        );
      }
      return fail(
        `Could not save ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const stale = entry.error
      ? ` This is revision ${entry.rev}; revision ${entry.error.rev} failed to compile.`
      : "";
    const kb = (written.size / 1024).toFixed(1);
    return {
      ok: true,
      text: `Saved ${written.displayPath}: ${theme} ${format.toUpperCase()}, ${picture.width} × ${picture.height} px, ${kb} KB.${stale}`,
    };
  }

  /** Record a failed revision: the last good one stays shown, with the failure beside it. */
  private failArtifact(
    id: string,
    rev: number,
    diagnostics: ArtifactDiagnostic[],
    caption?: string,
    kind?: SourceArtifactKind,
  ): SubmitArtifactResult {
    const prev = this.artifacts.get(id);
    if (!prev && !kind) return { ok: false, rev, diagnostics };
    const updatedAt = Date.now();
    const entry: ArtifactEntry = prev
      ? { ...prev, caption: caption ?? prev.caption, error: { rev, diagnostics }, updatedAt }
      : {
          kind: kind ?? "diagram",
          id,
          caption,
          rev,
          diagnostics,
          error: { rev, diagnostics },
          updatedAt,
        };
    this.storeArtifact(entry);
    return { ok: false, rev, diagnostics };
  }

  /** Keep, persist, and broadcast a successful revision. */
  private storeArtifact(entry: ArtifactEntry): SubmitArtifactResult {
    this.artifacts.set(entry.id, entry);
    this.touch(entry.updatedAt);
    try {
      if (!this.disposed) writeArtifact(this.id, entry);
    } catch {
      // Non-fatal persistence error.
    }
    this.emit({ type: "artifact.upsert", sessionId: this.id, artifact: entry });
    if (entry.error)
      return { ok: false, rev: entry.error.rev, diagnostics: entry.error.diagnostics };
    return {
      ok: true,
      kind: entry.kind,
      rev: entry.rev,
      diagnostics: entry.diagnostics,
      reference: artifactReference(entry),
    };
  }

  /** Compile any agent_message items that do not yet have compiled MDX blocks (e.g. archived sessions). */
  async ensureCompiledBlocks(): Promise<void> {
    for (const item of this.items) {
      if (item.kind === "agent_message" && !item.blocks && item.text.trim()) {
        item.blocks = await compileMarkdownBlocks(item.text, this.blockCache, false);
      }
    }
  }

  canResume(): boolean {
    return (
      this.transport instanceof ResumableAgentTransport &&
      this.transport.isResumable &&
      this.status !== "ended"
    );
  }

  resumeTransport(ws: WebSocket, clientLastReceivedSeq: number): number {
    if (!(this.transport instanceof ResumableAgentTransport) || !this.transport.isResumable) {
      throw new Error("Session transport is not resumable");
    }
    return this.transport.resume(ws, clientLastReceivedSeq);
  }

  /** Start the agent that `botdepot attach` relays over `ws`. */
  attachAndStart(ws: WebSocket, resumable = false): Promise<void> {
    const transport = new ResumableAgentTransport(ws, resumable, {
      onDisconnected: () => {
        if (this.status !== "ended" && this.status !== "error" && this.status !== "disconnected") {
          this.statusBeforeDisconnect = this.status;
          this.setStatus("disconnected");
        }
      },
      onResumed: () => {
        if (this.status === "disconnected") {
          const restored =
            this.statusBeforeDisconnect ??
            (this.turnActive || this.backgroundActive ? "running" : "idle");
          this.statusBeforeDisconnect = undefined;
          this.setStatus(restored);
        }
      },
    });
    return this.start(transport);
  }

  /**
   * Run the agent process on the server host in this session's `cwd`. Files open from the
   * server's file system, and an abnormal exit shows as a notice with the agent's last stderr lines.
   */
  launch(spec: ProcessSpec): Promise<void> {
    this.localFiles = new LocalFileProvider(this.cwd);
    return this.start(new ProcessAgentTransport(spec, (exit) => this.reportExit(exit)));
  }

  private reportExit(exit: ProcessExit): void {
    const detail = exit.stderr.slice(-STDERR_NOTICE_LINES).join("\n");
    const suffix = detail ? `\n${detail}` : "";
    if (exit.error) {
      this.exitReported = true;
      this.ensureSessionHeader();
      this.pushNotice("error", `The agent could not start: ${exit.error}${suffix}`);
    } else if (exit.code !== null && exit.code !== 0) {
      this.exitReported = true;
      this.ensureSessionHeader();
      this.pushNotice("error", `The agent exited with code ${exit.code}.${suffix}`);
    } else if (exit.signal && exit.signal !== "SIGTERM" && exit.signal !== "SIGKILL") {
      this.exitReported = true;
      this.ensureSessionHeader();
      this.pushNotice("error", `The agent was stopped by ${exit.signal}.${suffix}`);
    }
  }

  private async start(transport: AgentTransport): Promise<void> {
    const getMcpServers = this.config.tools === "mcp" ? this.getMcpServers : undefined;
    // Agents reach the MCP server during `session/new`, inside `connectAcpAgent`, so reset first.
    this.mcpContacted = false;
    if (this.status !== "connecting") this.setStatus("connecting");
    this.transport = transport;
    this.openingSession = true;
    try {
      const adapter = await connectAcpAgent(
        transport,
        {
          cwd: this.cwd,
          command: this.command,
          instructions: this.config.prompts.instructions.enabled
            ? agentInstructions(this.config.tools, this.config.prompts.instructions.additions)
            : undefined,
          getMcpServers: getMcpServers
            ? (supportsHttp) => getMcpServers(this.id, supportsHttp)
            : undefined,
          restoreSessionId: this.restoreTarget(),
          forkFrom: this.acpSessionId ? undefined : this.forkSource?.point,
        },
        {
          onEvent: (ev) => this.handleAgentEvent(ev),
          onTurnState: (state, stopReason) =>
            void this.handleTurnState(state, state === "idle" ? { stopReason } : undefined),
          onBackgroundTurn: (active, stopReason) => {
            if (active) this.startBackgroundTurn();
            else void this.endBackgroundTurn(stopReason);
          },
          onPermissionRequest: (req) => this.handlePermissionRequest(req),
          onElicitationRequest: (req) => this.handleElicitationRequest(req),
          onElicitationComplete: (id) => this.handleElicitationComplete(id),
          onError: (msg) => {
            if (this.status !== "ended") this.pushNotice("error", msg);
          },
          onDisconnect: () => this.onDisconnect(),
        },
      );
      await this.startAdapter(adapter);
    } catch (err) {
      this.openingSession = false;
      this.ensureSessionHeader();
      if (this.terminated) {
        this.setStatus("ended");
        return;
      }
      if (!this.exitReported) {
        this.pushNotice(
          "error",
          `Failed to initialize ACP session: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      this.touch();
      this.setStatus("error");
    }
  }

  /**
   * The ACP session to reopen when this session continues, or `undefined` to start a new one.
   * Only a conversation where the agent thought, used a tool, or wrote is reopened: agents such as
   * Claude Code save a conversation only after its first prompt, and one without agent output holds
   * nothing to lose. A host that only ever addressed its guests is such a session.
   */
  restoreTarget(): string | undefined {
    const agentWrote = this.items.some(
      (i) =>
        i.kind === "agent_thought" ||
        i.kind === "tool_call" ||
        (i.kind === "agent_message" && (!i.from || i.from.sessionId === this.id)),
    );
    return agentWrote ? this.acpSessionId : undefined;
  }

  /**
   * Attach an initialized `AgentAdapter`: report how a continued session was restored, apply its
   * saved config values, then accept prompts. Prompts sent meanwhile queue.
   */
  async startAdapter(adapter: AgentAdapter): Promise<void> {
    this.openingSession = true;
    this.adapter = adapter;
    this.agentName = adapter.agentName;
    this.logRecord({
      type: "agent",
      agentName: adapter.agentName,
      features: adapter.features,
      ts: Date.now(),
    });
    this.features = adapter.features;
    this.configOptions = adapter.initialConfigOptions;
    if (Object.keys(this.configValues).length === 0 && this.agentPreferences) {
      // A new session starts with what the user last chose for this agent.
      this.configValues = this.agentPreferences.get(adapter.agentId);
    }
    this.recordAcpSession();
    this.emitPatch({
      configOptions: this.configOptions,
      configDefaults: this.configDefaults(),
      availableCommands: this.listCommands(),
    });
    this.turnActive = true;
    if (adapter.restore?.kind === "restored") {
      this.pushNotice("info", "Continued the agent's earlier conversation.");
    } else if (adapter.restore?.kind === "forked") {
      this.pushNotice("info", "The agent continues from a fork of the copied conversation.");
    } else if (adapter.restore?.kind === "failed") {
      this.pushNotice(
        "warning",
        `The agent could not reopen its earlier conversation (${adapter.restore.reason}). It starts without that context.`,
      );
    }
    await this.applySavedConfig(adapter);
    await this.handleTurnState("idle");
  }

  /**
   * Set the saved config values after the agent opens a session (the agent's remembered preferences
   * for a new one; the session's own on continue, `/clear`, and rewind), model first, where they
   * still exist. Ends `openingSession`.
   */
  private async applySavedConfig(adapter: AgentAdapter): Promise<void> {
    const saved = Object.entries(this.configValues);
    const isModel = (id: string) =>
      this.configOptions.find((o) => o.id === id)?.category === "model";
    saved.sort(([a], [b]) => Number(isModel(b)) - Number(isModel(a)));
    try {
      for (const [configId, value] of saved) {
        const option = this.configOptions.find((o) => o.id === configId);
        if (!option || option.currentValue === value) continue;
        if (!option.options.some((c) => c.value === value)) continue;
        await adapter.setConfigOption(configId, value);
      }
    } finally {
      this.openingSession = false;
    }
    this.recordConfigValues();
  }

  /** Persist the ACP session id when it changes. */
  private recordAcpSession(): void {
    const id = this.adapter?.acpSessionId;
    if (!id || id === this.acpSessionId) return;
    this.acpSessionId = id;
    this.forkSource = undefined;
    this.logRecord({ type: "acp_session", acpSessionId: id, ts: Date.now() });
  }

  /** Persist the current config option values when they change. */
  private recordConfigValues(): void {
    if (this.openingSession) return;
    const values = Object.fromEntries(this.configOptions.map((o) => [o.id, o.currentValue]));
    if (JSON.stringify(values) === JSON.stringify(this.configValues)) return;
    this.configValues = values;
    this.logRecord({ type: "config", values, ts: Date.now() });
  }

  private resolveAttachments(attachments?: PromptAttachment[]): {
    refs?: PromptAttachment[];
    resolved?: ResolvedAttachment[];
  } {
    if (!attachments?.length) return {};
    const accepted = new Set(this.adapter?.features.acceptedAttachmentTypes ?? []);
    const refs: PromptAttachment[] = [];
    const resolved: ResolvedAttachment[] = [];
    for (const att of attachments) {
      if (!accepted.has(att.mimeType)) continue;
      const data = readAttachment(this.id, att.id);
      if (!data) continue;
      refs.push(att);
      resolved.push({ id: att.id, mimeType: att.mimeType, name: att.name, data });
    }
    return refs.length > 0 ? { refs, resolved } : {};
  }

  async sendPrompt(
    text: string,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
  ): Promise<void> {
    const trimmed = text.trim();
    const { refs, resolved } = this.resolveAttachments(attachments);
    const promptRefs = references?.length ? references : undefined;
    if (!trimmed && !refs && !promptRefs) return;

    // Group-chat commands and leading `@<guest>` prompts run immediately without waiting on the host turn.
    if (this.guests) {
      if (!refs && isCommand(trimmed, "invite")) {
        this.handleInviteCommand(trimmed);
        return;
      }
      if (!refs && isCommand(trimmed, "part")) {
        this.handlePartCommand(trimmed);
        return;
      }
      const { names, rest } = parseLeadingMentions(trimmed, this.guests.linkedNames(this.id));
      if (names.length > 0) {
        if (!rest && !refs && !promptRefs) {
          this.pushNotice(
            "error",
            `Add a message or attach a quote after ${names.map((n) => `@${n}`).join(" ")}.`,
          );
          return;
        }
        const { dispatched } = this.guests.dispatchUserToGuest(
          this.id,
          names,
          rest,
          refs,
          promptRefs,
        );
        if (dispatched > 0) {
          this.recordUserMessage(trimmed, undefined, refs, promptRefs, undefined, names);
          const quotes = promptRefs?.length ?? 0;
          const body =
            quotes > 0
              ? `${rest}\n(with ${quotes} attached quote${quotes === 1 ? "" : "s"})`
              : rest;
          this.teamContext.add({
            from: "user",
            sessionId: this.id,
            to: names.map((n) => `@${n}`).join(" "),
            body: body.trim(),
          });
        }
        return;
      }
    }

    if (!this.adapter) {
      this.pushNotice("error", "Session is not connected to an active ACP agent.");
      return;
    }

    if (this.turnActive || this.hasPendingInteraction()) {
      this.queuedPrompts = [
        ...this.queuedPrompts,
        {
          id: randomUUID(),
          text: trimmed,
          ...(refs ? { attachments: refs } : {}),
          ...(promptRefs ? { references: promptRefs } : {}),
        },
      ];
      this.emitQueuedPrompts();
      return;
    }

    this.closeBackgroundTurn();
    if (!refs) {
      const builtin = this.builtinCommands().find((c) => isCommand(trimmed, c.name));
      if (builtin === CLEAR_COMMAND) {
        await this.clearConversation(this.adapter);
        return;
      }
      if (builtin === COMPACT_COMMAND) {
        await this.compactConversation(this.adapter);
        return;
      }
    }

    this.guests?.resetBudgets(this.id);
    this.turnActive = true;
    this.activeAssistantId = undefined;
    this.activeThoughtId = undefined;
    this.recordUserMessage(trimmed, undefined, refs, promptRefs);
    if (this.forkedAt) this.recordRewindPoint(this.forkedAt);
    this.forkedAt = undefined;
    this.setStatus("running");

    // Do not assume `await adapter.sendPrompt()` means turn completion (ACP v2 resolves on acceptance).
    // Turn completion and queue draining are driven solely by `handleTurnState("idle")`.
    const lookupForeign = this.guests
      ? (sid: string, diagramId: string) => this.guests?.getArtifact(sid, diagramId)
      : undefined;
    let promptText = formatPromptWithReferences(trimmed, promptRefs, this.artifacts, lookupForeign);
    const hasLinkedGuests = (this.guests?.linkedNames(this.id).length ?? 0) > 0;
    const hasForeignRef = promptRefs?.some(
      (ref) => Boolean(ref.fromSessionId) && ref.fromSessionId !== this.id,
    );
    // A slash command must stay first in the prompt for the agent to run it.
    if (!trimmed.startsWith("/")) {
      const prefixed = this.prefixTeamChat(promptText, Boolean(hasLinkedGuests || hasForeignRef));
      prefixed.commit();
      promptText = prefixed.text;
    }
    await this.adapter.sendPrompt(promptText, resolved);
  }

  /**
   * Show a message this session's agent sent to another session. It lands right away, inside the
   * agent's running turn, after the tool call that sent it.
   */
  recordSentMessage(item: Extract<TimelineItem, { kind: "agent_message" }>): void {
    this.appendGuestMessage(item);
  }

  /**
   * Receive a guest's note to the user: shown like `receiveGuestMessage`, and `post` waits for
   * this agent's next prompt so it knows what the guest told the user.
   */
  receiveGuestNote(item: Extract<TimelineItem, { kind: "agent_message" }>, post: TeamPost): void {
    this.teamContext.add(post);
    this.receiveGuestMessage(item);
  }

  /** Receive a guest `agent_message` for this host timeline; buffers until `idle` if a turn is active. */
  receiveGuestMessage(item: Extract<TimelineItem, { kind: "agent_message" }>): void {
    if (this.turnActive) {
      this.pendingGuestReplies.push(item);
      return;
    }
    this.appendGuestMessage(item);
  }

  /** Receive a direct cross-agent `send_message` wake; runs immediately if idle, else buffers until idle. */
  async receiveAgentPrompt(
    from: { name: string; sessionId: string; agentName?: string },
    message: string,
    recordInTimeline = false,
  ): Promise<void> {
    const run = async () => {
      if (!this.adapter || this.status === "ended" || this.status === "error") return;
      this.closeBackgroundTurn();
      if (recordInTimeline) {
        const now = Date.now();
        this.appendGuestMessage({
          kind: "agent_message",
          id: randomUUID(),
          text: message,
          timestamp: now,
          completedAt: now,
          from: {
            sessionId: from.sessionId,
            name: from.name,
            ...(from.agentName ? { agentName: from.agentName } : {}),
            to: `@${sessionName(this.title)}`,
          },
        });
      }
      this.turnActive = true;
      this.activeAssistantId = undefined;
      this.activeThoughtId = undefined;
      this.forkedAt = undefined;
      this.setStatus("running");
      const prefixed = this.prefixTeamChat(
        teamMessage(
          this.config.tools,
          formatPost({
            from: from.name,
            sessionId: from.sessionId,
            to: `@${sessionName(this.title)}`,
            body: message,
          }),
          from.name,
          from.sessionId,
        ),
        true,
      );
      prefixed.commit();
      await this.adapter.sendPrompt(prefixed.text);
    };
    if (this.turnActive || this.hasPendingInteraction()) {
      this.pendingIncomingPrompts.push(run);
      return;
    }
    await run();
  }

  /** Receive a user `@<guest>` prompt forwarded from a host session. */
  async receiveUserPromptFromSession(
    fromSession: PromptOrigin,
    displayText: string,
    promptText: string,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
  ): Promise<void> {
    const run = async () => {
      if (!this.adapter || this.status === "ended" || this.status === "error") return;
      const { refs, resolved } = this.resolveAttachments(attachments);
      const promptRefs = references?.length ? references : undefined;
      this.closeBackgroundTurn();
      this.turnActive = true;
      this.activeAssistantId = undefined;
      this.activeThoughtId = undefined;
      this.recordUserMessage(
        displayText,
        undefined,
        refs,
        promptRefs,
        undefined,
        undefined,
        fromSession,
      );
      if (this.forkedAt) this.recordRewindPoint(this.forkedAt);
      this.forkedAt = undefined;
      this.setStatus("running");
      const prefixed = this.prefixTeamChat(
        teamMessage(this.config.tools, promptText, "user", fromSession.sessionId),
        true,
      );
      prefixed.commit();
      await this.adapter.sendPrompt(prefixed.text, resolved);
    };
    if (this.turnActive || this.hasPendingInteraction()) {
      this.pendingIncomingPrompts.push(run);
      return;
    }
    await run();
  }

  private handleInviteCommand(trimmed: string): void {
    if (!this.guests) return;
    const arg = trimmed.slice("/invite".length).trim().split(/\s+/)[0] ?? "";
    if (!arg) {
      this.pushNotice("error", "Usage: /invite <@name>");
      return;
    }
    const res = this.guests.invite(this.id, arg);
    if (!res.ok) {
      this.pushNotice("error", res.error);
      return;
    }
    const guest = `@${sessionName(res.guest.title)}`;
    const agent = res.guest.agentName ? ` (${res.guest.agentName})` : "";
    this.pushNotice(
      "info",
      `Invited ${guest}${agent}. Plain messages go to this session's agent; start with ${guest} to ask the guest. Names stay fixed while in a team chat.`,
    );
  }

  private handlePartCommand(trimmed: string): void {
    if (!this.guests) return;
    const arg = trimmed.slice("/part".length).trim().split(/\s+/)[0] ?? "";
    if (!arg.replace(/^@/, "")) {
      this.pushNotice("error", "Usage: /part <@name>");
      return;
    }
    const res = this.guests.part(this.id, arg);
    if (!res.ok) {
      this.pushNotice("error", res.error);
      return;
    }
    const name = `@${this.guests.nameOf(res.sessionId)}`;
    this.pushNotice(
      "info",
      res.left ? `Left ${name}'s team chat.` : `Removed ${name} from this chat.`,
    );
  }

  private appendGuestMessage(item: Extract<TimelineItem, { kind: "agent_message" }>): void {
    this.pushItem(item);
    this.logRecord({
      type: "agent_message",
      id: item.id,
      text: item.text,
      ts: item.timestamp,
      ...(item.completedAt !== undefined ? { completedAt: item.completedAt } : {}),
      ...(item.from ? { from: item.from } : {}),
    });
    void this.scheduleMdxCompile(item.id, false);
  }

  /**
   * `promptText` after the one-time team chat intro (when `withIntro` or team context waits and it
   * was not sent yet) and the pending team context. Nothing changes until `commit()`, so a prompt
   * the agent does not take keeps both for the next one.
   */
  private prefixTeamChat(
    promptText: string,
    withIntro: boolean,
  ): { text: string; commit: () => void } {
    const context = this.teamContext.take();
    const members = this.guests?.memberNamesOf(this.id) ?? [];
    const intro =
      !this.groupChatIntroSent && members[0] && (withIntro || context)
        ? groupChatIntro(sessionName(this.title))
        : undefined;
    // The intro names the current members; before it, earlier joins and leaves mean nothing.
    const changes = intro
      ? members.flatMap((name) => this.memberJoinFrame(name) ?? [])
      : this.groupChatIntroSent
        ? this.memberChanges.slice()
        : [];
    const text = [intro, changes.join("\n\n"), context?.text, promptText]
      .filter(Boolean)
      .join("\n\n");
    return {
      text,
      commit: () => {
        if (intro) {
          this.groupChatIntroSent = true;
          this.memberChanges = [];
        } else {
          this.memberChanges.splice(0, changes.length);
        }
        context?.commit();
      },
    };
  }

  /** Tell the agent, with its next team chat prompt, that `@name` joined or left its chat. */
  noteMemberChange(name: string, change: "joined" | "left"): void {
    if (!this.groupChatIntroSent) return;
    const frame = change === "joined" ? this.memberJoinFrame(name) : formatMemberPart(name);
    if (frame) this.memberChanges.push(frame);
  }

  /**
   * The join frame for member `name` (without `@`), with the calls that post to it, or `undefined`
   * when it is no longer a member.
   */
  private memberJoinFrame(name: string): string | undefined {
    const host = (this.guests?.listHosts(this.id) ?? []).find((m) => m.name === name);
    const member = host ?? (this.guests?.listGuests(this.id) ?? []).find((m) => m.name === name);
    if (!member) return undefined;
    return memberJoin(this.config.tools, `@${name}`, member.sessionId, Boolean(host));
  }

  private hasPendingInteraction(): boolean {
    return this.permissionRequests.size > 0 || this.elicitationRequests.size > 0;
  }

  /**
   * True when a message can go into the running turn now. Not while a permission or input request
   * waits: agy refuses it then and Claude Code holds it back anyway.
   */
  private canSteerNow(): boolean {
    return Boolean(
      this.adapter?.features.canSteer && this.turnActive && !this.hasPendingInteraction(),
    );
  }

  /**
   * Send `text` into the running turn. When steering is not possible now, or `text` is a slash
   * command, it is sent or queued like any prompt; when steering fails, it is queued.
   */
  async steerPrompt(
    text: string,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
  ): Promise<void> {
    const trimmed = text.trim();
    const adapter = this.adapter;
    const { refs, resolved } = this.resolveAttachments(attachments);
    const promptRefs = references?.length ? references : undefined;
    if (!trimmed && !refs && !promptRefs) return;
    const hasLeadingGuest =
      this.guests !== undefined &&
      parseLeadingMentions(trimmed, this.guests.linkedNames(this.id)).names.length > 0;
    if (!adapter || !this.canSteerNow() || trimmed.startsWith("/") || hasLeadingGuest) {
      await this.sendPrompt(trimmed, refs, promptRefs);
      return;
    }
    this.guests?.resetBudgets(this.id);
    const itemId = randomUUID();
    let outcome: SteerOutcome;
    const lookupForeign = this.guests
      ? (sid: string, diagramId: string) => this.guests?.getArtifact(sid, diagramId)
      : undefined;
    const prefixed = this.prefixTeamChat(
      formatPromptWithReferences(trimmed, promptRefs, this.artifacts, lookupForeign),
      false,
    );
    this.inflightSteers.push(itemId);
    try {
      outcome = await adapter.steer(prefixed.text, resolved, itemId);
    } catch (err) {
      this.settleInflightSteer(itemId);
      this.pushNotice(
        "warning",
        `The agent did not accept the message mid-turn (${err instanceof Error ? err.message : String(err)}). It is queued instead.`,
      );
      this.queuedPrompts = [
        ...this.queuedPrompts,
        {
          id: randomUUID(),
          text: trimmed,
          ...(refs ? { attachments: refs } : {}),
          ...(promptRefs ? { references: promptRefs } : {}),
        },
      ];
      this.emitQueuedPrompts();
      return;
    }
    const early = this.settleInflightSteer(itemId);
    if (outcome === "not_running") {
      await this.sendPrompt(trimmed, refs, promptRefs);
      return;
    }
    prefixed.commit();
    let steered: SteerStatus = outcome;
    if (steered === "pending") {
      if (early) steered = early;
      else this.pendingSteers.push(itemId);
    }
    // For already-delivered steers, close the open assistant block so the reply starts below it;
    // pending steers flush when they are actually delivered.
    if (steered !== "pending") await this.flushActiveBlocks();
    this.recordUserMessage(trimmed, steered, refs, promptRefs, itemId);
  }

  /** Move a queued prompt into the running turn. Does nothing when steering is not possible now. */
  async steerQueuedPrompt(promptId: string): Promise<void> {
    const queued = this.queuedPrompts.find((p) => p.id === promptId);
    if (!queued || !this.canSteerNow()) return;
    this.queuedPrompts = this.queuedPrompts.filter((p) => p.id !== promptId);
    this.emitQueuedPrompts();
    await this.steerPrompt(queued.text, queued.attachments, queued.references);
  }

  /** Add a user message to the timeline and the session log. */
  private recordUserMessage(
    text: string,
    steered?: SteerStatus,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
    id = randomUUID(),
    toGuests?: string[],
    fromSession?: PromptOrigin,
  ): void {
    const command = !toGuests?.length && !fromSession && this.startsWithCommand(text);
    const flags = {
      ...(steered ? { steered } : {}),
      ...(attachments?.length ? { attachments } : {}),
      ...(references?.length ? { references } : {}),
      ...(toGuests?.length ? { toGuests } : {}),
      ...(command ? { command: true as const } : {}),
      ...(fromSession ? { fromSession } : {}),
    };
    const item: TimelineItem = {
      kind: "user_message",
      id,
      text,
      timestamp: Date.now(),
      ...flags,
    };
    this.pushItem(item);
    // Pending steers are logged once they settle (`delivered` or `dropped`), at their final order.
    if (steered !== "pending") {
      this.logRecord({ type: "user_message", id: item.id, text, ts: item.timestamp, ...flags });
    }
  }

  private setSteerStatus(itemId: string, status: "delivered" | "dropped"): void {
    const item = this.items.find((i) => i.id === itemId);
    if (item?.kind !== "user_message" || item.steered === status) return;
    // Flush any open pre-steer block so it is logged before the settled steer record.
    void this.flushActiveBlocks();
    const updated: TimelineItem = { ...item, steered: status };
    this.upsertItem(updated);
    this.logUserMessage(updated);
  }

  /** Attach the agent's note on how it handled the steered message `itemId`. */
  private setSteerNote(itemId: string, note: string): void {
    const item = this.items.find((i) => i.id === itemId);
    if (item?.kind !== "user_message" || !item.steered) return;
    const updated: TimelineItem = { ...item, steerNote: note };
    this.upsertItem(updated);
    // A pending steer is logged, note included, once it settles.
    if (updated.steered !== "pending") this.logUserMessage(updated);
  }

  private logUserMessage(item: Extract<TimelineItem, { kind: "user_message" }>): void {
    this.logRecord({
      type: "user_message",
      id: item.id,
      text: item.text,
      ...(item.attachments?.length ? { attachments: item.attachments } : {}),
      ...(item.references?.length ? { references: item.references } : {}),
      ts: item.timestamp,
      ...(item.steered ? { steered: item.steered } : {}),
      ...(item.steerNote ? { steerNote: item.steerNote } : {}),
      ...(item.toGuests?.length ? { toGuests: item.toGuests } : {}),
      ...(item.command ? { command: item.command } : {}),
      ...(item.fromSession ? { fromSession: item.fromSession } : {}),
    });
  }

  /** Whether `text` starts with one of the session's slash commands, so the timeline highlights it. */
  private startsWithCommand(text: string): boolean {
    return this.listCommands().some((c) => isCommand(text, c.name));
  }

  /** Stop tracking a steer whose `adapter.steer()` call has settled; returns its early status. */
  private settleInflightSteer(itemId: string): "delivered" | "dropped" | undefined {
    this.inflightSteers = this.inflightSteers.filter((id) => id !== itemId);
    const early = this.earlySteerStatus.get(itemId);
    this.earlySteerStatus.delete(itemId);
    return early;
  }

  private dropPendingSteers(): void {
    for (const id of this.pendingSteers.splice(0)) {
      this.setSteerStatus(id, "dropped");
    }
    this.earlySteerStatus.clear();
    this.lastSteerQueueLen = 0;
    this.cancelling = false;
  }

  /**
   * Run `/compact`: the agent summarizes its history; the timeline stays as it is. The agent reports
   * the compaction with a `compacted` event, which drops the rewind points.
   */
  private async compactConversation(adapter: AgentAdapter): Promise<void> {
    this.turnActive = true;
    this.setStatus("running");
    try {
      await adapter.compact();
      this.groupChatIntroSent = false;
      this.pushNotice("info", "Compacted the conversation. The agent now sees a summary of it.");
    } catch (err) {
      this.pushNotice(
        "error",
        `Failed to compact the conversation: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    await this.handleTurnState("idle");
  }

  /**
   * Run `/clear`: replace the ACP session with a new one, set the saved config values on it,
   * then drop the timeline, plans, and usage. The log keeps the earlier records behind a `clear` record that replay honors.
   */
  private async clearConversation(adapter: AgentAdapter): Promise<void> {
    this.turnActive = true;
    this.setStatus("running");
    this.openingSession = true;
    try {
      this.configOptions = await adapter.newSession();
      this.recordAcpSession();
    } catch (err) {
      this.openingSession = false;
      this.pushNotice(
        "error",
        `Failed to start a new conversation: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.handleTurnState("idle");
      return;
    }
    await this.applySavedConfig(adapter);
    await this.flushActiveBlocks();
    this.items = [];
    this.rewindPoints.clear();
    this.forkedAt = undefined;
    this.groupChatIntroSent = false;
    this.teamContext.clear();
    this.memberChanges = [];
    this.toolCalls.clear();
    this.plans.clear();
    this.usage = undefined;
    this.usageDirty = false;
    this.logRecord({ type: "clear", ts: Date.now() });
    this.emit({ type: "session.cleared", sessionId: this.id });
    this.emitPatch({ configOptions: this.configOptions });
    this.pushNotice(
      "info",
      "Started a new conversation. The agent no longer sees earlier messages.",
    );
    await this.handleTurnState("idle");
  }

  /**
   * Rewind to just before the prompt `itemId`, which the browser offers as rewinding to the reply
   * before it: the agent continues from a fork of its history at that prompt's cursor, and the
   * timeline drops the prompt and everything after it. Only while no turn runs. Resolves to
   * whether it rewound; a failure is shown as a notice.
   */
  async rewind(itemId: string): Promise<boolean> {
    const adapter = this.adapter;
    const point = this.rewindPoints.get(itemId);
    const index = this.items.findIndex((i) => i.id === itemId);
    if (
      !adapter ||
      !point ||
      index < 0 ||
      this.turnActive ||
      this.backgroundActive ||
      this.hasPendingInteraction()
    ) {
      return false;
    }
    this.turnActive = true;
    this.setStatus("running");
    this.openingSession = true;
    try {
      this.configOptions = await adapter.forkAt(point);
      this.recordAcpSession();
    } catch (err) {
      this.openingSession = false;
      this.pushNotice(
        "error",
        `Failed to rewind the conversation: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.handleTurnState("idle");
      return false;
    }
    await this.applySavedConfig(adapter);
    await this.flushActiveBlocks();
    for (const item of this.items.slice(index)) {
      this.rewindPoints.delete(item.id);
      if (item.kind === "tool_call") this.toolCalls.delete(item.toolCall.toolCallId);
    }
    this.items = this.items.slice(0, index);
    this.forkedAt = point;
    this.groupChatIntroSent = false;
    this.teamContext.clear();
    this.memberChanges = [];
    this.plans.clear();
    this.usage = undefined;
    this.usageDirty = false;
    this.logRecord({ type: "rewind", itemId, ts: Date.now() });
    this.emit({ type: "session.rewound", sessionId: this.id, itemId });
    this.emitPatch({ configOptions: this.configOptions });
    await this.handleTurnState("idle");
    return true;
  }

  /**
   * Replace the prompt `itemId`: rewind to just before it, then send the new prompt. Does nothing
   * when the prompt cannot be rewound.
   */
  async editPrompt(
    itemId: string,
    text: string,
    attachments?: PromptAttachment[],
    references?: PromptReference[],
  ): Promise<void> {
    const item = this.items.find((i) => i.id === itemId);
    if (item?.kind !== "user_message" || item.toGuests?.length || item.fromSession) return;
    if (await this.rewind(itemId)) await this.sendPrompt(text, attachments, references);
  }

  /**
   * Where a fork holds this session's history up to the item `afterItemId` (the whole history when
   * undefined): the rewind point of the next prompt, or the whole ACP session when no prompt
   * follows. Undefined when that is not known: no ACP session, a lost item, or a prompt without
   * a point.
   */
  forkPointAfter(afterItemId: string | undefined): ForkPoint | undefined {
    if (!this.acpSessionId) return undefined;
    const index = afterItemId ? this.items.findIndex((i) => i.id === afterItemId) : -1;
    if (afterItemId && index < 0) return undefined;
    const next = this.items.slice(index + 1).find((i) => i.kind === "user_message");
    return next ? this.rewindPoints.get(next.id) : { acpSessionId: this.acpSessionId };
  }

  /** Before a copy's first agent starts: fork at the source's state at copy time, if it is known. */
  refineForkSource(source: Session): void {
    if (!this.forkSource || source.id !== this.forkSource.sourceSessionId) return;
    const point = source.forkPointAfter(this.forkSource.afterItemId);
    if (point) this.forkSource = { ...this.forkSource, point };
  }

  /**
   * The log records and artifacts of a copy of this session as `copyId`, named `title`: the
   * timeline up to the newest finished reply.
   */
  copyLog(
    copyId: string,
    title: string,
  ): { records: SessionLogRecord[]; artifacts: ArtifactEntry[] } {
    const end = this.turnActive
      ? Math.max(
          0,
          this.items.findLastIndex((i) => i.kind === "user_message"),
        )
      : this.items.length;
    const kept = this.items.slice(0, end);
    const lastId = kept.at(-1)?.id;
    const point =
      this.forkPointAfter(lastId) ??
      (this.acpSessionId ? { acpSessionId: this.acpSessionId } : undefined);
    const ts = Date.now();
    const records: SessionLogRecord[] = [
      {
        type: "session",
        id: copyId,
        cwd: this.cwd,
        command: this.command,
        args: this.args,
        ...(this.hostId ? { hostId: this.hostId } : {}),
        ...(this.hostname ? { hostname: this.hostname } : {}),
        ...(this.os ? { os: this.os } : {}),
        ...(this.homeDir ? { homeDir: this.homeDir } : {}),
        ...(this.hostCommand ? { hostCommand: this.hostCommand } : {}),
        ...(this.hostArgs ? { hostArgs: this.hostArgs } : {}),
        copiedFrom: { sessionId: this.id, title: this.title },
        ts,
      },
      { type: "session_info", title, byUser: true, ts },
      ...(this.agentName
        ? [
            {
              type: "agent" as const,
              agentName: this.agentName,
              ...(this.features ? { features: this.features } : {}),
              ts,
            },
          ]
        : []),
    ];
    for (const item of kept) {
      switch (item.kind) {
        case "user_message": {
          records.push({
            type: "user_message",
            id: item.id,
            text: item.text,
            ...(item.attachments?.length ? { attachments: item.attachments } : {}),
            ...(item.references?.length ? { references: item.references } : {}),
            ts: item.timestamp,
            ...(item.steered ? { steered: item.steered } : {}),
            ...(item.steerNote ? { steerNote: item.steerNote } : {}),
            ...(item.toGuests?.length ? { toGuests: item.toGuests } : {}),
            ...(item.command ? { command: item.command } : {}),
            ...(item.fromSession ? { fromSession: item.fromSession } : {}),
          });
          const rewind = this.rewindPoints.get(item.id);
          if (rewind) records.push({ type: "rewind_point", itemId: item.id, point: rewind, ts });
          break;
        }
        case "agent_message": {
          const from =
            item.from && item.from.sessionId === this.id
              ? { ...item.from, sessionId: copyId }
              : item.from;
          records.push({
            type: "agent_message",
            id: item.id,
            text: item.text,
            ts: item.timestamp,
            ...(item.completedAt !== undefined ? { completedAt: item.completedAt } : {}),
            ...(from ? { from } : {}),
          });
          break;
        }
        case "agent_thought":
          records.push({ type: item.kind, id: item.id, text: item.text, ts: item.timestamp });
          break;
        case "tool_call":
          records.push({
            type: "tool_call",
            id: item.id,
            toolCall: item.toolCall,
            ts: item.timestamp,
          });
          break;
        case "notice":
          records.push({
            type: "notice",
            id: item.id,
            severity: item.severity,
            message: item.message,
            ...(item.details ? { details: item.details } : {}),
            ts: item.timestamp,
          });
          break;
        case "turn_end":
          records.push({
            type: "turn_end",
            id: item.id,
            ...(item.stopReason ? { stopReason: item.stopReason } : {}),
            ts: item.timestamp,
          });
          break;
      }
    }
    records.push({ type: "config", values: this.configValues, ts });
    if (point) {
      records.push({
        type: "fork_source",
        source: { sourceSessionId: this.id, ...(lastId ? { afterItemId: lastId } : {}), point },
        ts,
      });
    }
    return { records, artifacts: [...this.artifacts.values()] };
  }

  /**
   * Name the session; from then on the agent's titles no longer replace the name. Refused, with a
   * notice, while the session is in a team chat or when another session has the same name.
   */
  rename(title: string): void {
    const name = title.trim();
    if (!name || (name === this.title && this.titleByUser)) return;
    if (this.guests?.inTeam(this.id)) {
      this.pushNotice(
        "error",
        `This session is @${sessionName(this.title)} in a team chat, so its name stays fixed. Remove it from the team to rename it.`,
      );
      this.emitInfo();
      return;
    }
    const taken = this.guests?.nameTakenBy(this.id, name);
    if (taken) {
      this.pushNotice(
        "error",
        `Session "${taken.title}" already has the name @${sessionName(name)}. Pick another name.`,
      );
      this.emitInfo();
      return;
    }
    this.title = name;
    this.titleByUser = true;
    this.logRecord({ type: "session_info", title: name, byUser: true, ts: Date.now() });
    this.emitInfo();
  }

  dequeuePrompt(promptId?: string): void {
    if (this.queuedPrompts.length === 0) return;
    this.queuedPrompts = promptId ? this.queuedPrompts.filter((p) => p.id !== promptId) : [];
    this.emitQueuedPrompts();
  }

  async cancel(): Promise<void> {
    if (!this.adapter) return;
    // Only a running turn ends with `idle`, which clears the flag; otherwise it would leak into the next turn.
    if (this.turnActive) this.cancelling = true;
    const clearedPermissions = this.clearPermissionRequests();
    const clearedElicitations = this.clearElicitationRequests();
    if (
      (clearedPermissions || clearedElicitations) &&
      (this.status === "waiting_permission" || this.status === "waiting_input")
    ) {
      this.setStatus("running");
    }
    await this.adapter.cancel();
  }

  /** Set a config option the user picked for this session. */
  async setConfigOption(configId: string, value: string): Promise<void> {
    const adapter = this.adapter;
    if (!adapter) return;
    await adapter.setConfigOption(configId, value);
  }

  /** Pin (`value`) or clear (`null`) a default config value for this session's agent. */
  setConfigDefault(configId: string, value: string | null): string | undefined {
    const adapter = this.adapter;
    if (!adapter || !this.agentPreferences) return undefined;
    if (value !== null) {
      const option = this.configOptions.find((o) => o.id === configId);
      if (!option?.options.some((c) => c.value === value)) return undefined;
    }
    this.agentPreferences.setDefault(adapter.agentId, configId, value);
    this.syncConfigDefaults();
    return adapter.agentId;
  }

  /**
   * Answer a permission request with `optionId`, or cancel it with `null`. `scope` says where an
   * "always" answer is remembered; it is dropped unless the request offered it.
   */
  respondToPermission(requestId: string, optionId: string | null, scope?: PermissionScope): void {
    const pending = this.permissionRequests.get(requestId);
    if (!pending) return;
    this.permissionRequests.delete(requestId);

    if (optionId) {
      const offered = scope && pending.request.scopes?.includes(scope);
      pending.resolve({ outcome: "selected", optionId, ...(offered ? { scope } : {}) });
    } else {
      pending.resolve({ outcome: "cancelled" });
    }

    this.emitPermissionRequests();
    this.syncWaitingStatus();
  }

  /** Answer an elicitation request with accept/decline/cancel. */
  respondToElicitation(requestId: string, response: ElicitationResponse): void {
    const pending = this.elicitationRequests.get(requestId);
    if (!pending) return;
    this.elicitationRequests.delete(requestId);
    pending.resolve(response);
    this.emitElicitationRequests();
    this.syncWaitingStatus();
  }

  /**
   * Close a deleted session. It stops emitting and writing to disk first, so the agent's late
   * end-of-session updates neither bring it back into the browsers' lists nor recreate its files.
   */
  dispose(): void {
    this.disposed = true;
    this.emit = () => {};
    this.close();
  }

  /**
   * End the agent and keep the session: an attached agent's `botdepot attach` stops it and exits,
   * a launched one gets SIGTERM. The session ends like any other and can be continued.
   */
  terminate(): void {
    if (this.status === "ended" || this.status === "error") return;
    this.terminated = true;
    this.ensureSessionHeader();
    this.pushNotice("info", "The agent was terminated.");
    this.close();
    if (!this.adapter) return;
    this.onDisconnect();
  }

  close(): void {
    this.adapter?.close();
    this.transport?.close();
    this.hostClient?.close();
    this.hostClient = undefined;
  }

  /**
   * Follow the turn lifecycle. `end` is set when the agent's prompt settled, which records a
   * `turn_end`; the session's own holds (start, `/compact`, `/clear`, rewind) end without one.
   */
  private async handleTurnState(
    state: "running" | "idle",
    end?: { stopReason?: TurnStopReason },
  ): Promise<void> {
    if (state === "running") {
      this.turnActive = true;
      if (this.status === "idle") this.setStatus("running");
      return;
    }

    this.turnActive = false;
    this.dropPendingSteers();
    this.clearPermissionRequests();
    this.clearElicitationRequests();
    // Logs the open blocks before its first await, so they stay before the `turn_end`.
    const flushed = this.flushActiveBlocks();
    if (end) this.pushTurnEnd(end.stopReason);
    // A failed prompt ends without a stop reason.
    if (end?.stopReason && end.stopReason !== "cancelled") this.warnIfMcpUnreached();
    await flushed;
    for (const reply of this.pendingGuestReplies.splice(0)) {
      this.appendGuestMessage(reply);
    }
    this.runNextPrompt();
  }

  /** Records that the agent reached BotDepot's MCP server, so it has BotDepot's tools. */
  noteMcpContact(): void {
    this.mcpContacted = true;
  }

  /**
   * Once per session, warns when the agent was offered BotDepot's MCP server but finished a turn
   * without reaching it. Every probed agent reaches it during `session/new`.
   */
  private warnIfMcpUnreached(): void {
    const offered = this.config.tools === "mcp" && this.getMcpServers !== undefined;
    if (!offered || this.mcpContacted || this.mcpWarned) return;
    this.mcpWarned = true;
    this.pushNotice(
      "warning",
      "This agent did not load BotDepot's MCP tools, so it cannot show diagrams or submit files. Set Artifacts → Agents submit artifacts with to CLI in Settings and start a new session.",
    );
  }

  /** Mark the session running while the agent works on its own without a prompt. */
  private startBackgroundTurn(): void {
    if (this.status === "ended" || this.status === "error") return;
    this.backgroundActive = true;
    if (this.status === "idle") this.setStatus("running");
  }

  /**
   * Close work the agent did on its own with a `turn_end`, before a prompt takes it over. Does
   * nothing without such work. Resolves once the closed reply is compiled.
   */
  private closeBackgroundTurn(stopReason?: TurnStopReason): Promise<void> {
    if (!this.backgroundActive) return Promise.resolve();
    this.backgroundActive = false;
    const flushed = this.flushActiveBlocks();
    this.pushTurnEnd(stopReason);
    return flushed;
  }

  /** The agent finished, or Stop ended, work it did on its own: close it and run what waits. */
  private async endBackgroundTurn(stopReason: TurnStopReason | undefined): Promise<void> {
    if (!this.backgroundActive) return;
    this.clearPermissionRequests();
    this.clearElicitationRequests();
    await this.closeBackgroundTurn(stopReason);
    if (!this.turnActive && !this.backgroundActive) this.runNextPrompt();
  }

  private pushTurnEnd(stopReason: TurnStopReason | undefined): void {
    const item: TimelineItem = {
      kind: "turn_end",
      id: randomUUID(),
      ...(stopReason ? { stopReason } : {}),
      timestamp: Date.now(),
    };
    this.pushItem(item);
    this.logRecord({
      type: "turn_end",
      id: item.id,
      ...(stopReason ? { stopReason } : {}),
      ts: item.timestamp,
    });
  }

  /** Start the next waiting prompt, or settle the session as idle when none waits. */
  private runNextPrompt(): void {
    const nextIncoming = this.pendingIncomingPrompts.shift();
    if (nextIncoming && this.status !== "ended" && this.status !== "error" && this.adapter) {
      void nextIncoming();
      return;
    }

    const nextPrompt = this.queuedPrompts[0];
    if (nextPrompt && this.status !== "ended" && this.status !== "error" && this.adapter) {
      this.queuedPrompts = this.queuedPrompts.slice(1);
      this.emitQueuedPrompts();
      void this.sendPrompt(nextPrompt.text, nextPrompt.attachments, nextPrompt.references);
    } else if (this.status !== "ended" && this.status !== "error") {
      // Only a turn that ran counts as activity, not startup (`connecting`) or a resume.
      if (ACTIVE_TURN_STATUSES.has(this.status)) this.touch();
      this.setStatus("idle");
    } else {
      this.emitInfo();
    }
  }

  private handlePermissionRequest(req: AgentPermissionPrompt): Promise<PermissionDecision> {
    if (isAutoApprovedToolRequest(req)) {
      const allowOption =
        req.options.find((o) => o.kind === "allow_once") ??
        req.options.find((o) => o.kind === "allow_always") ??
        req.options.find((o) => !o.kind?.startsWith("reject"));
      if (allowOption) {
        return Promise.resolve({ outcome: "selected", optionId: allowOption.optionId });
      }
    }

    const allowed = this.permissionPolicies.some((policy) => policy(req) === "allow");
    const allowOnce = allowed && req.options.find((o) => o.kind === "allow_once");
    if (allowOnce) {
      return Promise.resolve({ outcome: "selected", optionId: allowOnce.optionId });
    }

    const requestId = randomUUID();
    const request: PermissionRequest = {
      requestId,
      title: req.title,
      kind: req.kind,
      rawInput: req.rawInput,
      ...(req.command ? { command: req.command } : {}),
      options: req.options,
      ...(req.scopes?.length ? { scopes: req.scopes } : {}),
    };

    return new Promise<PermissionDecision>((resolve) => {
      this.permissionRequests.set(requestId, {
        request,
        toolCallId: req.toolCallId,
        content: req.content,
        locations: req.locations,
        resolve,
      });
      this.emitPermissionRequests();
      this.syncWaitingStatus();
    });
  }

  private handleElicitationRequest(req: AgentElicitationPrompt): Promise<ElicitationResponse> {
    const requestId = randomUUID();
    const request: ElicitationRequest = { ...req, requestId };
    return new Promise<ElicitationResponse>((resolve) => {
      this.elicitationRequests.set(requestId, { request, resolve });
      this.emitElicitationRequests();
      this.syncWaitingStatus();
    });
  }

  private handleElicitationComplete(elicitationId: string): void {
    let changed = false;
    for (const [requestId, pending] of this.elicitationRequests.entries()) {
      if (pending.request.mode === "url" && pending.request.elicitationId === elicitationId) {
        this.elicitationRequests.delete(requestId);
        pending.resolve({ action: "accept" });
        changed = true;
      }
    }
    if (changed) {
      this.emitElicitationRequests();
      this.syncWaitingStatus();
    }
  }

  private syncWaitingStatus(): void {
    if (this.status === "ended" || this.status === "error" || this.status === "disconnected") {
      return;
    }
    if (this.permissionRequests.size > 0) {
      this.setStatus("waiting_permission");
    } else if (this.elicitationRequests.size > 0) {
      this.setStatus("waiting_input");
    } else if (this.status === "waiting_permission" || this.status === "waiting_input") {
      this.setStatus(this.turnActive || this.backgroundActive ? "running" : "idle");
    }
  }

  private handleAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case "agent_message_delta": {
        this.flushActiveThought();
        const itemId = this.appendStreamText("agent_message", event.text);
        void this.scheduleMdxCompile(itemId, true);
        return;
      }
      case "rewind_point": {
        this.recordRewindPoint(event.point);
        return;
      }
      case "compacted": {
        this.dropRewindPoints();
        return;
      }
      case "steer_status": {
        for (const id of event.ids) {
          const idx = this.pendingSteers.indexOf(id);
          if (idx !== -1) {
            this.pendingSteers.splice(idx, 1);
            this.setSteerStatus(id, event.status);
          } else if (this.turnActive) {
            this.earlySteerStatus.set(id, event.status);
          }
        }
        return;
      }
      case "steer_note": {
        this.setSteerNote(event.id, event.text);
        return;
      }
      case "notice": {
        // Close the open blocks first, so later deltas start new ones and the log keeps the order.
        this.finalizeActiveAssistant();
        this.flushActiveThought();
        this.pushNotice(event.severity, event.message, event.details);
        return;
      }
      case "steer_queue": {
        // The agent drains its queue in send order: settle the oldest pending steers first, then
        // steers whose `adapter.steer()` has not resolved yet. A count snapshot cannot tell a delivery
        // from the agent's own queue clearing (Pi `/queue clear`), so both count as delivered.
        const shrank = this.lastSteerQueueLen - event.remaining;
        this.lastSteerQueueLen = event.remaining;
        if (shrank <= 0) return;
        const status = this.cancelling ? "dropped" : "delivered";
        const settled = this.pendingSteers.splice(0, shrank);
        for (const id of settled) this.setSteerStatus(id, status);
        const early = this.inflightSteers
          .filter((id) => !this.earlySteerStatus.has(id))
          .slice(0, shrank - settled.length);
        for (const id of early) this.earlySteerStatus.set(id, status);
        return;
      }
      case "agent_thought_delta": {
        this.finalizeActiveAssistant();
        this.appendStreamText("agent_thought", event.text);
        return;
      }
      case "tool_call": {
        this.finalizeActiveAssistant();
        this.flushActiveThought();
        const now = Date.now();
        const tc = compactToolOutput({
          ...event.toolCall,
          startedAt: event.toolCall.startedAt ?? now,
          ...(isTerminalToolStatus(event.toolCall.status)
            ? { completedAt: event.toolCall.completedAt ?? now }
            : {}),
        });
        this.toolCalls.set(tc.toolCallId, tc);
        this.dirtyToolCalls.add(tc.toolCallId);
        this.pushItem({
          kind: "tool_call",
          id: `tool:${tc.toolCallId}`,
          toolCall: tc,
          timestamp: now,
        });
        if (isTerminalToolStatus(tc.status)) {
          this.flushToolCall(tc.toolCallId);
        }
        this.refreshPermissionFor(tc.toolCallId);
        return;
      }
      case "tool_call_update": {
        const u = event.update;
        const prev = this.toolCalls.get(u.toolCallId);
        const now = Date.now();
        const nextStatus = u.status ?? prev?.status ?? "in_progress";
        // A command follows the raw input it is read from; a search keeps its last value when an
        // update does not repeat it.
        const command = u.rawInput !== undefined ? u.command : prev?.command;
        const search = u.search ?? prev?.search;
        const merged = compactToolOutput({
          toolCallId: u.toolCallId,
          title: u.title ?? prev?.title ?? "Tool call",
          kind: u.kind ?? prev?.kind,
          status: nextStatus,
          rawInput: u.rawInput !== undefined ? u.rawInput : prev?.rawInput,
          rawOutput: u.rawOutput !== undefined ? u.rawOutput : prev?.rawOutput,
          ...(command ? { command } : {}),
          ...(search ? { search } : {}),
          content: u.content !== undefined ? u.content : prev?.content,
          locations: u.locations !== undefined ? u.locations : prev?.locations,
          ...((u.autoApproved ?? prev?.autoApproved) ? { autoApproved: true as const } : {}),
          startedAt: prev?.startedAt ?? now,
          completedAt: prev?.completedAt ?? (isTerminalToolStatus(nextStatus) ? now : undefined),
        });
        this.toolCalls.set(merged.toolCallId, merged);
        this.dirtyToolCalls.add(merged.toolCallId);
        const existing = this.items.find((i) => i.id === `tool:${merged.toolCallId}`);
        this.upsertItem({
          kind: "tool_call",
          id: `tool:${merged.toolCallId}`,
          toolCall: merged,
          timestamp: existing?.timestamp ?? now,
        });
        // A first update arrives as a new item, which `pushItem` already counted.
        if (existing) this.touch(now);
        if (isTerminalToolStatus(merged.status)) {
          this.flushToolCall(merged.toolCallId);
        }
        this.refreshPermissionFor(merged.toolCallId);
        return;
      }
      case "plan_update": {
        if (event.plan.entries.length === 0) {
          this.plans.delete(event.plan.id);
        } else {
          this.plans.set(event.plan.id, event.plan);
        }
        this.emitPatch({ plans: this.listPlans() });
        return;
      }
      case "plan_removed": {
        if (this.plans.delete(event.planId)) {
          this.emitPatch({ plans: this.listPlans() });
        }
        return;
      }
      case "config_options": {
        this.configOptions = event.configOptions;
        this.recordConfigValues();
        this.emitPatch({ configOptions: this.configOptions });
        return;
      }
      case "current_mode": {
        this.configOptions = this.configOptions.map((opt) =>
          opt.id === "mode" ? { ...opt, currentValue: event.modeId } : opt,
        );
        this.recordConfigValues();
        this.emitPatch({ configOptions: this.configOptions });
        return;
      }
      case "available_commands": {
        this.availableCommands = event.commands;
        this.emitPatch({ availableCommands: this.listCommands() });
        return;
      }
      case "session_info": {
        if (!this.titleByUser && !this.guests?.inTeam(this.id)) {
          this.title = this.guests?.uniqueTitle(this.id, event.title) ?? event.title;
          this.logRecord({ type: "session_info", title: this.title, ts: Date.now() });
          this.emitInfo();
        }
        return;
      }
      case "usage": {
        const prevCost = this.usage?.cost;
        const nextCost = event.usage.cost;
        const cost =
          event.addCost && nextCost && prevCost && prevCost.unit === nextCost.unit
            ? { amount: prevCost.amount + nextCost.amount, unit: nextCost.unit }
            : (nextCost ?? prevCost);
        this.usage = {
          ...this.usage,
          ...event.usage,
          ...(cost ? { cost } : {}),
        };
        this.usageDirty = true;
        this.emitPatch({ usage: this.usage });
        return;
      }
    }
  }

  private clearPermissionRequests(): boolean {
    if (this.permissionRequests.size === 0) return false;
    for (const pending of this.permissionRequests.values()) {
      pending.resolve({ outcome: "cancelled" });
    }
    this.permissionRequests.clear();
    this.emitPermissionRequests();
    return true;
  }

  private clearElicitationRequests(): boolean {
    if (this.elicitationRequests.size === 0) return false;
    for (const pending of this.elicitationRequests.values()) {
      pending.resolve({ action: "cancel" });
    }
    this.elicitationRequests.clear();
    this.emitElicitationRequests();
    return true;
  }

  private onDisconnect(): void {
    this.turnActive = false;
    this.backgroundActive = false;
    this.dropPendingSteers();
    this.dequeuePrompt();
    this.clearPermissionRequests();
    this.clearElicitationRequests();
    if (this.plans.size > 0) {
      this.plans.clear();
      this.emitPatch({ plans: [] });
    }
    void this.flushActiveBlocks();
    for (const reply of this.pendingGuestReplies.splice(0)) {
      this.appendGuestMessage(reply);
    }
    this.pendingIncomingPrompts.length = 0;
    if (this.status !== "ended") {
      this.setStatus("ended");
    } else {
      this.emitInfo();
    }
  }

  private finalizeActiveAssistant(): Promise<void> | undefined {
    if (!this.activeAssistantId) return undefined;
    const id = this.activeAssistantId;
    this.activeAssistantId = undefined;
    const item = this.items.find((i) => i.id === id);
    if (item && item.kind === "agent_message") {
      const completed = { ...item, completedAt: Date.now() };
      this.upsertItem(completed);
      this.touch(completed.completedAt);
      this.logRecord({
        type: "agent_message",
        id: completed.id,
        text: completed.text,
        ts: completed.timestamp,
        completedAt: completed.completedAt,
        ...(completed.from ? { from: completed.from } : {}),
      });
    }
    return this.scheduleMdxCompile(id, false);
  }

  private flushActiveThought(): void {
    if (!this.activeThoughtId) return;
    const id = this.activeThoughtId;
    this.activeThoughtId = undefined;
    const item = this.items.find((i) => i.id === id);
    if (item && item.kind === "agent_thought") {
      this.logRecord({ type: "agent_thought", id: item.id, text: item.text, ts: item.timestamp });
    }
  }

  private flushToolCall(toolCallId: string): void {
    if (!this.dirtyToolCalls.delete(toolCallId)) return;
    const toolCall = this.toolCalls.get(toolCallId);
    if (!toolCall) return;
    const item = this.items.find((i) => i.id === `tool:${toolCallId}`);
    this.logRecord({
      type: "tool_call",
      id: `tool:${toolCallId}`,
      toolCall,
      ts: item?.timestamp ?? Date.now(),
    });
  }

  private async flushActiveBlocks(): Promise<void> {
    this.flushActiveThought();
    for (const toolCallId of [...this.dirtyToolCalls]) {
      this.flushToolCall(toolCallId);
    }
    const compilePromise = this.finalizeActiveAssistant();
    if (compilePromise) await compilePromise;
    if (this.usageDirty && this.usage) {
      this.usageDirty = false;
      this.logRecord({ type: "usage", usage: this.usage, ts: Date.now() });
    }
  }

  private scheduleMdxCompile(itemId: string, settledOnly: boolean): Promise<void> {
    this.compileQueue = this.compileQueue
      .then(async () => {
        const item = this.items.find((i) => i.id === itemId);
        if (item?.kind !== "agent_message") return;
        const blocks = await compileMarkdownBlocks(item.text, this.blockCache, settledOnly);
        const prev = item.blocks ?? [];
        item.blocks = blocks;
        for (const block of blocks) {
          if (prev[block.index]?.key !== block.key) {
            this.emit({ type: "timeline.block", sessionId: this.id, itemId, block });
          }
        }
      })
      .catch(() => {
        // Non-fatal compile error; client still renders raw Markdown fallback.
      });
    return this.compileQueue;
  }

  private appendStreamText(kind: "agent_message" | "agent_thought", delta: string): string {
    const activeId = kind === "agent_message" ? this.activeAssistantId : this.activeThoughtId;
    if (activeId) {
      const existing = this.items.find((i) => i.id === activeId);
      if (existing && (existing.kind === "agent_message" || existing.kind === "agent_thought")) {
        existing.text += delta;
        this.touch();
        this.emit({ type: "timeline.delta", sessionId: this.id, itemId: activeId, delta });
        return activeId;
      }
    }

    const id = randomUUID();
    if (kind === "agent_message") {
      this.activeAssistantId = id;
      this.pushItem({
        kind: "agent_message",
        id,
        text: delta,
        timestamp: Date.now(),
        from: {
          sessionId: this.id,
          name: `@${sessionName(this.title)}`,
          ...(this.agentName ? { agentName: this.agentName } : {}),
        },
      });
    } else {
      this.activeThoughtId = id;
      this.pushItem({ kind: "agent_thought", id, text: delta, timestamp: Date.now() });
    }
    return id;
  }

  /**
   * The agent replaced its history with a summary (`/compact` or on its own), so the messages its
   * rewind points cut at are gone: make every prompt unrewindable, and log it for replay.
   */
  private dropRewindPoints(): void {
    this.logRecord({ type: "compact", ts: Date.now() });
    for (const id of this.rewindPoints.keys()) {
      const item = this.items.find((i) => i.id === id);
      if (item?.kind === "user_message") {
        const { rewindable: _, ...rest } = item;
        this.upsertItem(rest);
      }
    }
    this.rewindPoints.clear();
    this.forkedAt = undefined;
    this.groupChatIntroSent = false;
  }

  /** Attach a rewind point to the prompt just sent, unless the agent has answered it already. */
  private recordRewindPoint(point: RewindPoint): void {
    // A cursor is announced as its prompt is taken in, before the agent answers it.
    const prompt = this.items.at(-1);
    if (prompt?.kind !== "user_message" || this.rewindPoints.has(prompt.id)) return;
    this.rewindPoints.set(prompt.id, point);
    this.upsertItem({ ...prompt, rewindable: true });
    this.logRecord({ type: "rewind_point", itemId: prompt.id, point, ts: Date.now() });
  }

  private pushItem(item: TimelineItem): void {
    const beforeId =
      this.pendingSteers.length > 0 && item.kind !== "user_message" && item.kind !== "notice"
        ? this.pendingSteers[0]
        : undefined;
    const beforeIdx = beforeId ? this.items.findIndex((i) => i.id === beforeId) : -1;
    if (beforeIdx >= 0) {
      this.items.splice(beforeIdx, 0, item);
    } else {
      this.items.push(item);
    }
    this.touch();
    if (item.kind === "user_message" && !item.fromSession) {
      const history = withPrompt(this.promptHistory, item.text);
      if (history !== this.promptHistory) {
        this.promptHistory = history;
        this.emitPatch({ promptHistory: history });
      }
    }
    this.emit({
      type: "timeline.upsert",
      sessionId: this.id,
      item: this.uiItem(item),
      ...(beforeIdx >= 0 ? { beforeId } : {}),
    });
  }

  private upsertItem(item: TimelineItem): void {
    const idx = this.items.findIndex((i) => i.id === item.id);
    if (idx < 0) {
      this.pushItem(item);
      return;
    }
    this.items[idx] = item;
    this.emit({ type: "timeline.upsert", sessionId: this.id, item: this.uiItem(item) });
  }

  /** A timeline item as sent to the UI: tool calls gain their `target`, which is not logged. */
  private uiItem(item: TimelineItem): TimelineItem {
    if (item.kind !== "tool_call") return item;
    const target = toolCallTarget(item.toolCall, this.cwd, this.homeDir);
    return target ? { ...item, toolCall: { ...item.toolCall, target } } : item;
  }

  private pushNotice(severity: NoticeSeverity, message: string, details?: string): void {
    const item: TimelineItem = {
      kind: "notice",
      id: randomUUID(),
      severity,
      message,
      ...(details ? { details } : {}),
      timestamp: Date.now(),
    };
    this.pushItem(item);
    this.logRecord({
      type: "notice",
      id: item.id,
      severity: item.severity,
      message: item.message,
      ...(details ? { details } : {}),
      ts: item.timestamp,
    });
  }

  /**
   * Record visible activity: new or changed timeline content, an artifact, or a turn's end.
   * Broadcasts the new time at once when the session waits for the user, since no status change
   * will carry it.
   */
  private touch(now = Date.now()): void {
    this.updatedAt = now;
    if (!this.turnActive && (this.status === "idle" || this.status === "error")) this.emitInfo();
  }

  private emitInfo(): void {
    this.emit({ type: "session.info", session: this.info() });
  }

  private emitPatch(patch: Partial<SessionLiveState>): void {
    this.emit({ type: "session.patch", sessionId: this.id, patch });
  }

  private emitQueuedPrompts(): void {
    this.emitPatch({ queuedPrompts: this.queuedPrompts });
  }

  /** A tool call changed: resend the permission requests when one waits on it, so its card updates. */
  private refreshPermissionFor(toolCallId: string): void {
    for (const pending of this.permissionRequests.values()) {
      if (pending.toolCallId === toolCallId) {
        this.emitPermissionRequests();
        return;
      }
    }
  }

  private emitPermissionRequests(): void {
    this.emitPatch({ permissionRequests: this.listPermissionRequests() });
  }

  private emitElicitationRequests(): void {
    this.emitPatch({ elicitationRequests: this.listElicitationRequests() });
  }

  private setStatus(status: SessionStatus): void {
    this.status = status;
    this.emitInfo();
    if (!this.disposed) this.guests?.noteStatus(this.id, status);
  }

  private ensureSessionHeader(): void {
    if (this.sessionHeaderWritten || this.disposed) return;
    this.sessionHeaderWritten = true;
    try {
      appendSessionLog(this.id, {
        type: "session",
        id: this.id,
        cwd: this.cwd,
        command: this.command,
        args: this.args,
        ...(this.hostId ? { hostId: this.hostId } : {}),
        ...(this.hostname ? { hostname: this.hostname } : {}),
        ...(this.os ? { os: this.os } : {}),
        ...(this.homeDir ? { homeDir: this.homeDir } : {}),
        ...(this.hostCommand ? { hostCommand: this.hostCommand } : {}),
        ...(this.hostArgs ? { hostArgs: this.hostArgs } : {}),
        ts: this.createdAt,
      });
      appendSessionLog(this.id, {
        type: "session_info",
        title: this.title,
        ...(this.titleByUser ? { byUser: true } : {}),
        ts: this.createdAt,
      });
    } catch {
      // Non-fatal persistence error.
    }
  }

  private logRecord(record: SessionLogRecord): void {
    if (this.disposed) return;
    this.ensureSessionHeader();
    try {
      appendSessionLog(this.id, record);
    } catch {
      // Non-fatal persistence error.
    }
  }
}

const MAX_REDUNDANT_RAW_OUTPUT = 1024;

/** Drop large `rawOutput` when structured `content` already carries the tool's output. */
function compactToolOutput(tc: ToolCallState): ToolCallState {
  if (!tc.content?.length || tc.rawOutput === undefined) return tc;
  if (JSON.stringify(tc.rawOutput).length <= MAX_REDUNDANT_RAW_OUTPUT) return tc;
  const { rawOutput: _, ...rest } = tc;
  return rest;
}

function isTerminalToolStatus(status: string): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

/** Whether a prompt invokes the slash command `name`, with or without arguments. */
function isCommand(text: string, name: string): boolean {
  return text === `/${name}` || text.startsWith(`/${name} `) || text.startsWith(`/${name}\n`);
}
