/** `/ws/ui` WebSocket messages and session payloads exchanged between the server and browser UI. */
import type { HighlightedDiff } from "./rest-api.ts";
import type { ClientOs } from "./ws-agent.ts";

export type SessionStatus =
  | "connecting"
  | "idle"
  | "running"
  | "waiting_permission"
  | "waiting_input"
  | "disconnected"
  | "ended"
  | "error";

/** How agents run by hand attach to this server. */
export interface ConnectInfo {
  /** `attach --connect` URLs for the listener, preferred first. */
  urls: string[];
  /** The `--auth` value: `<token>.<fingerprint>` over HTTPS, `<token>` over plain HTTP. */
  auth: string;
  /** The listener serves HTTPS/WSS. */
  tls: boolean;
  /** Plain HTTP on a network address (`listen.insecure`): the token travels unencrypted. */
  insecure: boolean;
  /** The listener is bound to a loopback address, so only this host can connect. */
  loopbackOnly: boolean;
  /** `server.json`, which `attach` without `--connect` reads, with the home directory as `~`. */
  discoveryFile: string;
}

/** An agent the server can launch: a built-in agent or a `config.yaml` `agents` entry. */
export interface LaunchAgent {
  /** The `agents.<id>` key. */
  id: string;
  name: string;
  command: string;
  args: string[];
  /** The built-in `env` the agent uses (none when its entry sets `env`), set by the start screen's `botdepot attach` command. */
  attachEnv: Record<string, string>;
}

/** What the launch form needs: the agents, and the host they run on. */
interface LaunchInfo {
  agents: LaunchAgent[];
  /** The server host's name, as sessions report it in `SessionInfo.hostname`. */
  hostname: string;
}

export interface ConfigOptionChoice {
  value: string;
  name: string;
  description?: string;
  /** The heading of the agent's group this choice is listed under, when it groups choices. */
  group?: string;
}

export interface ConfigOption {
  id: string;
  name: string;
  category?: string;
  currentValue: string;
  options: ConfigOptionChoice[];
}

/** A slash command the user can type at the start of a prompt. */
export interface AvailableCommand {
  name: string;
  description?: string;
  /** Hint for the text that follows the command, when it takes input. */
  inputHint?: string;
  /**
   * Who runs it: `agent` for the agent's own commands, `botdepot` for commands BotDepot runs
   * itself, `skill` for a skill BotDepot expands into a prompt for the agent.
   */
  kind: "agent" | "botdepot" | "skill";
}

/** What a session uses: its context window and, when the agent reports it, its cost so far. */
export interface UsageInfo {
  /** The context window in use: a share from 0 to 1, with token counts when the agent sends them. */
  context?: { share: number; used?: number; size?: number };
  /** The session's cost so far, in the agent's unit (`USD`, `credits`). */
  cost?: { amount: number; unit: string };
}

/** One limit of an account quota, such as a weekly window or a monthly credit allowance. */
export interface QuotaMeter {
  id: string;
  label: string;
  /** Share used, from 0 to 100. */
  usedPercent?: number;
  /** Amount used and the limit, in `unit`, when the agent counts them (Kiro credits). */
  used?: number;
  limit?: number;
  unit?: string;
  /** When the limit next resets: an RFC 3339 time, or a `YYYY-MM-DD` date. */
  resetsAt?: string;
  status?: "ok" | "warning" | "exceeded";
}

/** An allowance usage counts against, such as a plan or one model's weekly limit. */
export interface QuotaPool {
  id: string;
  label: string;
  /** Why the pool is unavailable, or another short note. */
  description?: string;
  /** A page where the user can see or manage the pool. */
  url?: string;
  state?: "available" | "exhausted" | "unavailable";
  meters: QuotaMeter[];
}

/**
 * The account's usage limits as the agent last reported them. Account-wide and time-sensitive, so
 * the server never saves it with the session.
 */
export interface QuotaInfo {
  /** Empty when the agent reported no limits. */
  pools: QuotaPool[];
  /** When the server got `pools`, in epoch ms; 0 before the first answer. */
  updatedAt: number;
  /** Why the last read failed; `pools` keeps the last good answer. */
  error?: string;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

/** Where the agent remembers an "always" answer: this session, this workspace, or every workspace. */
export type PermissionScope = "session" | "workspace" | "user";

export interface PermissionRequest {
  requestId: string;
  title: string;
  kind?: string;
  rawInput?: unknown;
  /** The shell command the request would run, read by the server from the agent's input. */
  command?: string;
  /** What BotDepot adds about its own tool, such as that it deletes files. */
  note?: string;
  options: PermissionOption[];
  /** Where an `allow_always` or `reject_always` answer can be remembered; the first is the default. */
  scopes?: PermissionScope[];
  /**
   * What the call would change: its timeline tool call overlaid with the request's own content and
   * locations, with the target added by the server. Never logged.
   */
  toolCall?: Pick<ToolCallState, "content" | "locations" | "target">;
}

export type ElicitationStringFormat = "email" | "uri" | "date" | "date-time";

export interface ElicitationEnumOption {
  const: string;
  title: string;
  description?: string;
}

export type ElicitationPropertySchema =
  | {
      type: "string";
      title?: string;
      description?: string;
      minLength?: number;
      maxLength?: number;
      pattern?: string;
      format?: ElicitationStringFormat;
      default?: string;
      enum?: string[];
      oneOf?: ElicitationEnumOption[];
    }
  | {
      type: "number" | "integer";
      title?: string;
      description?: string;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | {
      type: "boolean";
      title?: string;
      description?: string;
      default?: boolean;
    }
  | {
      type: "array";
      title?: string;
      description?: string;
      minItems?: number;
      maxItems?: number;
      default?: string[];
      items: { enum: string[] } | { anyOf: ElicitationEnumOption[] };
    };

export interface ElicitationSchema {
  title?: string;
  description?: string;
  properties: Record<string, ElicitationPropertySchema>;
  required?: string[];
}

export type ElicitationContentValue = string | number | boolean | string[];

export type ElicitationRequest =
  | {
      requestId: string;
      mode: "form";
      message: string;
      schema: ElicitationSchema;
      toolCallId?: string;
    }
  | {
      requestId: string;
      mode: "url";
      message: string;
      elicitationId: string;
      url: string;
      toolCallId?: string;
    };

export type ElicitationResponse =
  | { action: "accept"; content?: Record<string, ElicitationContentValue> }
  | { action: "decline" }
  | { action: "cancel" };

export interface ToolCallLocation {
  path: string;
  line?: number;
}

type ToolContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string; uri?: string | null }
  | { type: "audio"; data: string; mimeType: string }
  | {
      type: "resource_link";
      uri: string;
      name: string;
      title?: string | null;
      mimeType?: string | null;
    }
  | {
      type: "resource";
      resource: { uri: string; mimeType?: string | null; text?: string; blob?: string };
    };

/** A file change as the agent reports it, which the server keeps and logs but does not send to the UI. */
export interface ReportedDiff {
  type: "diff";
  path: string;
  /** Missing or `null` for a new file. */
  oldText?: string | null;
  newText: string;
}

/** A file change as the UI gets it; `diff` is missing until the server has highlighted it. */
export interface ShownDiff {
  type: "diff";
  path: string;
  diff?: HighlightedDiff;
}

export type ToolCallContentItem =
  | ReportedDiff
  | ShownDiff
  | { type: "terminal"; terminalId: string }
  | { type: "content"; content: ToolContentBlock }
  | { type: "session"; sessionId?: string };

export interface ToolCallState {
  toolCallId: string;
  title: string;
  kind?: string;
  status: string;
  rawInput?: unknown;
  rawOutput?: unknown;
  /** The shell command the call runs, read by the server from the agent's input. */
  command?: string;
  /** What a `search` call looks for, read by the agent's extension from its input. */
  search?: ToolCallSearch;
  content?: ToolCallContentItem[];
  locations?: ToolCallLocation[];
  /** The agent's own reviewer approved the call instead of asking the user. */
  autoApproved?: true;
  startedAt?: number;
  completedAt?: number;
  /** The file or directory the call touches, added by the server for the UI and never logged. */
  target?: ToolCallTarget;
}

/** The text or pattern a search looks for, and the files it looks in. */
interface ToolCallSearch {
  query: string;
  /** A glob or path the search is limited to, such as `**\/*.ts`. */
  scope?: string;
}

/** The first file a tool call names in its `locations` or diffs. */
export interface ToolCallTarget {
  /** Absolute path on the session's host. */
  path: string;
  /** Relative to the session's directory, or `~/…` under the host's home directory. */
  displayPath: string;
  /** 1-based line, given only when the call names a single location. */
  line?: number;
  /** How many other distinct files the call names. */
  more: number;
}

export interface PlanEntry {
  content: string;
  status: string;
  priority?: string;
}

export interface Plan {
  id: string;
  entries: PlanEntry[];
}

export interface ArtifactDiagnostic {
  severity: "error" | "warning";
  code: string;
  message: string;
}

/** Artifact kinds the server detects from a submitted file's content. */
export type FileArtifactKind = "image" | "video" | "audio" | "pdf" | "html" | "file";

/** `diagram` is a figure compiled from the code blocks an agent submits. */
export type ArtifactKind = "diagram" | FileArtifactKind;

/** A submitted file's stored copy; its bytes are served at `/api/sessions/<sessionId>/artifacts/<id>/data`. */
export interface ArtifactFile {
  /** File name of the submitted path, for downloads and file cards. */
  name: string;
  /** Absolute path it was submitted from, on the session's host; unset on files submitted before it was recorded. */
  path?: string;
  /** Detected from the content; served with this type. */
  mimeType: string;
  size: number;
}

/** One artifact of a session, keyed by `id`; its `kind` says what it is and how replies show it. */
export interface ArtifactEntry {
  kind: ArtifactKind;
  id: string;
  rev: number;
  /** JSON source of a diagram; unset for an animation that starts from an empty stage. */
  source?: string;
  /** The drawing compiled from `source`. */
  compiled?: unknown;
  /** Makes the diagram an animation. */
  animation?: FigureAnimation;
  /** Stored copy of a file kind. */
  file?: ArtifactFile;
  diagnostics: ArtifactDiagnostic[];
  error?: { rev: number; diagnostics: ArtifactDiagnostic[] };
  updatedAt: number;
}

/**
 * A node of a compiled Markdown block, as plain data in the shape of hast: the root, an element
 * (an HTML tag or a BotDepot component such as `Diagram`), text, or a comment.
 */
export interface MarkdownNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  value?: string;
  children?: MarkdownNode[];
}

/** What makes a figure an animation, besides the diagram it may start from. */
export interface FigureAnimation {
  /** The JavaScript of its `js` block, which no browser runs. */
  script: string;
  /**
   * What the server recorded of the script, for the browser to play: a `Playable` of
   * `src/figure/recording.ts`. Absent for an animation from before recordings, until it is made.
   */
  playable?: unknown;
}

/** A figure written in a document, as its `<Diagram>` tag gets it. */
export interface DrawnFigure {
  /** The drawing, or null when the figure failed or its script starts from an empty stage. */
  compiled: unknown;
  /** Makes the figure an animation. */
  animation?: FigureAnimation;
  diagnostics: ArtifactDiagnostic[];
}

export interface CompiledBlock {
  key: string;
  index: number;
  source: string;
  /** The block's tree, which the browser renders without running code. */
  tree: MarkdownNode;
}

export type NoticeSeverity = "info" | "warning" | "error";

/** A file attached to a user prompt; stored under `sessions/<sessionId>/attachments/<id>`. */
export interface PromptAttachment {
  /** Server-assigned filename (`<uuid>.<ext>`), also used in the attachment URL. */
  id: string;
  mimeType: string;
  name: string;
  size: number;
}

/**
 * Text quoted from the chat, lines quoted from a file, an element picked from a diagram, or the
 * context of a submitted HTML page, attached to a prompt.
 * A reference has no id: its content identifies it.
 */
export type PromptReference =
  | {
      kind: "page-context";
      /** The submitted page that gave the context. */
      artifactId: string;
      /** What the page said the user did in it, as shown below the page (capped); written by its script. */
      text: string;
      /**
       * What `text` holds instead of the page's present context: the errors the page reported, one
       * on each line, or the context of earlier visits, the newest last.
       */
      part?: "errors" | "earlier";
      /** Session id owning the page when it is a teammate's. */
      fromSessionId?: string;
    }
  | {
      kind: "quote";
      /** Selected text (trimmed, capped), or full reply text when `wholeReply` is set. */
      text: string;
      /** Timeline item the selection came from, for click-to-jump. */
      itemId?: string;
      /** Where the quote came from. */
      source: "reply" | "prompt" | "thought" | "tool";
      /** Sender label when quoting an agent reply for cross-agent sharing. */
      author?: string;
      /** Session id of the quoted message's sender. */
      fromSessionId?: string;
      /** True when the chip represents an entire agent reply. */
      wholeReply?: boolean;
    }
  | {
      kind: "diagram";
      /** Artifact id, e.g. "request-flow". */
      diagramId: string;
      /** Element id in the diagram, e.g. "auth-service"; absent when the whole diagram is referenced. */
      elementId?: string;
      /** Human label shown in the chip: the element's title, or the caption for a whole diagram. */
      label: string;
      /** Timeline item containing the diagram, for click-to-jump. */
      itemId?: string;
      /** Session id owning the diagram, or the file that holds it, when picked from a teammate's. */
      fromSessionId?: string;
      /** The document that holds the diagram's source, when it is no artifact; paths as in `lines`. */
      file?: {
        path: string;
        startLine: number;
        endLine: number;
        rev?: string;
        artifactId?: string;
      };
    }
  | {
      kind: "lines";
      /** Absolute path of the file on the session's host; the file name for a submitted file. */
      path: string;
      /** The submitted file the lines are from, whose stored copy was shown. */
      artifactId?: string;
      /** First and last quoted line, 1-based and inclusive. */
      startLine: number;
      endLine: number;
      /**
       * The first character on `startLine` and the last on `endLine`, 1-based and inclusive, when
       * part of a line is quoted; unset for whole lines.
       */
      startColumn?: number;
      endColumn?: number;
      /** The quoted text as the user saw it (capped); the heading for a section. */
      text: string;
      /** Set when `text` was selected in the rendered document; the lines are those of its blocks. */
      rendered?: true;
      /** The heading of the section the lines hold, when a whole section is quoted. */
      section?: string;
      /** The anchor of that heading in the file; unset when its text gives none. */
      anchor?: string;
      /** Session whose host owns the file when quoted from a teammate's file. */
      fromSessionId?: string;
      /** The git revision the file was shown at; unset for the file on disk. */
      rev?: string;
    };

/**
 * The host session a prompt was relayed from. `name` is its `@name` without the `@`, missing on
 * prompts logged before it was recorded.
 */
export interface PromptOrigin {
  sessionId: string;
  title: string;
  name?: string;
}

/** Delivery state of a message steered into a running turn. */
export type SteerStatus = "pending" | "delivered" | "dropped";

/** A member of a session's team, as the other members show it. */
export interface TeamMember {
  sessionId: string;
  /** The session's `@name` without the `@` (see `SessionInfo.name`). */
  name: string;
  title: string;
  agentName?: string;
  status: SessionStatus;
}

/** Sender metadata recorded on every new `agent_message` (this session's and teammates' alike). */
export interface AgentMessageFrom {
  sessionId: string;
  /** The sending session's `@name`, with the `@`. */
  name: string;
  agentName?: string;
  /**
   * Recipient on messages between sessions: `"you"` (the user), the receiving session's `@name`,
   * or `"you in @name"` for the user in another session's chat.
   */
  to?: string;
}

export type TimelineItem =
  | {
      kind: "user_message";
      id: string;
      text: string;
      attachments?: PromptAttachment[];
      references?: PromptReference[];
      timestamp: number;
      /** Sent into a running turn instead of starting a new one. */
      steered?: SteerStatus;
      /** The agent's note on how it handled this steered message. */
      steerNote?: string;
      /** The agent reported a fork point before this prompt (ACP `cursor_update` or extension), so the reply before it offers Rewind and the prompt offers Edit. */
      rewindable?: true;
      /** Names of the teammates addressed by leading `@name` mentions. */
      toGuests?: string[];
      /** The text starts with a `/name` the session offered as a slash command when it was sent. */
      command?: true;
      /** Set on prompts the user sent from a teammate's session. */
      fromSession?: PromptOrigin;
    }
  | { kind: "agent_thought"; id: string; text: string; timestamp: number }
  | {
      kind: "agent_message";
      id: string;
      text: string;
      blocks?: CompiledBlock[];
      timestamp: number;
      /** When the message stopped streaming: the next step began or the turn ended. */
      completedAt?: number;
      /** Sender metadata populated on every new `agent_message`; absent only in older logs. */
      from?: AgentMessageFrom;
    }
  | { kind: "tool_call"; id: string; toolCall: ToolCallState; timestamp: number }
  | {
      kind: "notice";
      id: string;
      severity: NoticeSeverity;
      message: string;
      /** Markdown the reader can open under the notice, such as a compaction's summary. */
      details?: string;
      /** `details` compiled on the server, like an agent message's `blocks`. */
      blocks?: CompiledBlock[];
      /** The slash command BotDepot ran itself that led to this notice, as the user typed it. */
      command?: string;
      timestamp: number;
    }
  /**
   * The agent's turn ended: its prompt settled, or work it did on its own without a prompt
   * stopped. Agent items after it and before the next prompt are such background work.
   */
  | { kind: "turn_end"; id: string; stopReason?: TurnStopReason; timestamp: number };

/** Why a turn ended (ACP `StopReason`); absent when the turn ended without one, as on an error. */
export type TurnStopReason =
  | "end_turn"
  | "max_tokens"
  | "max_turn_requests"
  | "refusal"
  | "cancelled";

/**
 * What the user can do with this agent; the UI shows or hides controls by these flags.
 * Derived by the ACP adapter from the agent's `initialize` capabilities and its extension.
 */
export interface AgentFeatures {
  /** The agent accepts a message into a running turn (ACP `_meta.steering` or agent extension). */
  canSteer: boolean;
  /** The agent can reopen an earlier session (ACP `sessionCapabilities.resume` or `loadSession`). */
  canRestore: boolean;
  /** The agent can fork a session (ACP `sessionCapabilities.fork`). */
  canFork: boolean;
  /** The agent reports the account's usage limits (ACP `quota/status` or agent extension). */
  canReadQuota: boolean;
  /** MIME types accepted as prompt attachments (ACP `promptCapabilities.image` / `audio`). */
  acceptedAttachmentTypes: string[];
}

/** Counts and recent context the sessions drawer shows in its hover card. */
export interface SessionSummary {
  prompts: number;
  toolCalls: number;
  /** The latest user prompt, cut to a few hundred characters. */
  lastPrompt?: string;
  /** The display name of the selected model, when the agent offers a model option. */
  model?: string;
  usage?: UsageInfo;
}

export interface SessionInfo {
  id: string;
  title: string;
  /** The absolute working directory on the agent's host; the UI shows it only as a `title`. */
  cwd: string;
  /**
   * `cwd` as the UI shows it: under the host's home directory it starts with `~`. Only the server
   * knows that home directory, so the browser never formats `cwd` itself.
   */
  displayCwd: string;
  command: string;
  args: string[];
  hostId?: string;
  hostname?: string;
  os?: ClientOs;
  hostCommand?: string;
  hostCliEntry?: string;
  agentName?: string;
  features?: AgentFeatures;
  /** The session this one is a copy of, by id and its title then. */
  copiedFrom?: { sessionId: string; title: string };
  /** A copy no agent has been attached to yet; its first agent forks the source's history. */
  awaitingAgent?: true;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  /** Sent by the server with each session update; absent on archived session data. */
  summary?: SessionSummary;
  /**
   * The session's name in team chats, `@` + this: its title in lowercase with other characters as
   * `-`. Unique across sessions; fixed while the session is in a team.
   */
  name: string;
  /** The other members of the session's team, all equal; absent without a team. */
  team?: TeamMember[];
}

export interface QueuedPrompt {
  id: string;
  text: string;
  attachments?: PromptAttachment[];
  references?: PromptReference[];
}

export interface SessionLiveState {
  configOptions: ConfigOption[];
  /** Explicit default values saved for this session's agent, by config option id. */
  configDefaults: Record<string, string>;
  availableCommands: AvailableCommand[];
  usage?: UsageInfo;
  /** Present once the agent pushed the account's limits or answered `quota.refresh`. */
  quota?: QuotaInfo;
  queuedPrompts: QueuedPrompt[];
  permissionRequests: PermissionRequest[];
  elicitationRequests: ElicitationRequest[];
  plans: Plan[];
  /** The prompts sent in this session, oldest first, kept across `/clear` and rewind for ↑ recall. */
  promptHistory: string[];
  /** Conversations `/clear` archived; missing or a count of 0 when there are none. */
  earlierConversations?: EarlierConversations;
}

/** One conversation `/clear` archived, as the list of earlier conversations shows it. */
export interface EarlierConversation {
  id: string;
  /** The title the agent gave it; missing when it gave none. */
  title?: string;
  /** Its first prompt that is not a slash command, cut to 200 characters. */
  firstPrompt?: string;
  startedAt: number;
  endedAt: number;
  prompts: number;
  cost?: UsageInfo["cost"];
  /** The agent could reopen it when it was archived; whether it still can shows on Resume. */
  resumable: boolean;
  /** Its log's size in bytes. */
  bytes: number;
}

/** How many conversations `/clear` archived in a session, and the disk space they take. */
export interface EarlierConversations {
  count: number;
  /** Their logs and the attachments their prompts hold, in bytes. */
  bytes: number;
}

/** What a turn's stop shows besides an ordinary turn, in order of priority. */
export type TurnMark = "running" | "error" | "edit";

/** A turn in short, for the turn rail. */
export interface TurnStop {
  turnId: string;
  /** The first line of its prompt, or a fallback for a turn without one. */
  label: string;
  timestamp?: number;
  mark?: TurnMark;
  /** The user's prompt opened it, and `label` is from that prompt. */
  isPrompt?: true;
  /** It shows a message between this session and another one. */
  isTeam?: true;
}

/** The whole turns of a timeline that a browser has loaded, and in short the ones before them. */
export interface TimelineWindow {
  items: TimelineItem[];
  /** The turns before `items`, oldest first; empty when `items` starts the timeline. */
  unloadedTurns: TurnStop[];
}

export interface SessionData extends SessionInfo, SessionLiveState, TimelineWindow {
  artifacts: ArtifactEntry[];
  /** Artifacts of teammates and of sessions its timeline quotes, keyed by session id. */
  linkedArtifacts?: Record<string, ArtifactEntry[]>;
}

/** Light or dark web UI (`config.yaml` `ui.colorScheme`); `system` follows the browser's preference. */
export type ColorScheme = "system" | "light" | "dark";

/**
 * Keys in the web UI's text fields (`config.yaml` `ui.lineEditing`): `readline` runs shell-style
 * Ctrl and Alt chords, `browser` leaves every key to the browser and the operating system.
 */
export type LineEditing = "readline" | "browser";

/**
 * Default work-trace detail (`config.yaml` `ui.workSteps`): `folded` hides the trace under one
 * line, `steps` shows thoughts and narration, `tools` also expands tool runs to show tool cards.
 */
export type WorkSteps = "folded" | "steps" | "tools";

/** How the web UI looks and behaves (`config.yaml` `ui`), the same for every browser. */
export interface UiSettings {
  colorScheme: ColorScheme;
  lineEditing: LineEditing;
  workSteps: WorkSteps;
}

export type ServerToUiMessage =
  /** `launch` is absent while launching from the web UI is turned off (`launch.enabled`). */
  | {
      type: "server.info";
      connectInfo?: ConnectInfo;
      launch?: LaunchInfo;
      ui: UiSettings;
      /** The user's name in team chats: the server process's login name, or `you`. */
      userName: string;
    }
  /** Sent only to the browser that asked for the launch. */
  | { type: "session.launched"; requestId: string; sessionId: string }
  | { type: "launch.failed"; requestId: string; error: string }
  /** `deleted` holds the ids of the sessions just deleted, by any browser. */
  | { type: "session.list"; sessions: SessionInfo[]; deleted?: string[] }
  | { type: "session.info"; session: SessionInfo }
  | { type: "session.data"; session: SessionData }
  | { type: "session.not_found"; sessionId: string }
  | { type: "session.patch"; sessionId: string; patch: Partial<SessionLiveState> }
  /**
   * `/clear` or Resume switched the agent to another conversation: the timeline is now `items`,
   * and the plans and usage are dropped (Resume sends the resumed usage in a patch).
   */
  | ({ type: "timeline.replaced"; sessionId: string } & TimelineWindow)
  /** The answer to `timeline.load`: the turns before the item `before`. */
  | ({ type: "timeline.earlier"; sessionId: string; before: string } & TimelineWindow)
  /** A rewind dropped the prompt `itemId` and everything after it, and the plans and usage. */
  | { type: "session.rewound"; sessionId: string; itemId: string }
  /** A new item, which shows before the item `beforeId`, else last. */
  | { type: "timeline.add"; sessionId: string; item: TimelineItem; beforeId?: string }
  /** An item changed. The browser may not have loaded it. */
  | { type: "timeline.update"; sessionId: string; item: TimelineItem }
  /** Text appended to a streaming reply or thought; `kind` is the item's, so the browser need not look it up. */
  | {
      type: "timeline.delta";
      sessionId: string;
      itemId: string;
      kind: "agent_message" | "agent_thought";
      delta: string;
    }
  /**
   * A reply now has `count` compiled blocks; `block` is new or changed, absent when only the
   * count dropped, as when a line joins a block to the text still streaming.
   */
  | {
      type: "timeline.block";
      sessionId: string;
      itemId: string;
      count: number;
      block?: CompiledBlock;
    }
  /** The diffs of a tool call are now highlighted. */
  | { type: "timeline.diffs"; sessionId: string; itemId: string; diffs: IndexedDiff[] }
  | { type: "artifact.upsert"; sessionId: string; artifact: ArtifactEntry };

/** The highlighted diff for the item at `index` of a tool call's `content`. */
export interface IndexedDiff {
  index: number;
  diff: HighlightedDiff;
}

export type UiToServerMessage =
  /**
   * Follow a session, or none. `session.data` holds its newest turns, and reaches back at least to
   * the oldest of the turns and items `until`.
   */
  | { type: "session.subscribe"; sessionId: string | null; until?: string[] }
  /** Ask for the turns before the item `before`, back at least to the turn or item `until`. */
  | { type: "timeline.load"; sessionId: string; before: string; until?: string }
  /**
   * Start agent `agentId` on the server host in `cwd` (absolute, or `~`-relative). With `teamWith`,
   * the new session joins the team of that session.
   */
  | { type: "session.launch"; requestId: string; agentId: string; cwd: string; teamWith?: string }
  /**
   * Continue an ended session, or start a copy's first agent, by launching the configured agent
   * with the session's command and arguments in its directory on the server host.
   */
  | { type: "session.continue"; requestId: string; sessionId: string }
  /** End the session's agent and keep the session, which can be continued later. */
  | { type: "session.terminate"; sessionId: string }
  | { type: "sessions.delete"; sessionIds: string[] }
  | { type: "sessions.clear_ended" }
  /** `steer` sends the message into the running turn when the agent can; otherwise it queues. */
  | {
      type: "prompt.send";
      sessionId: string;
      text: string;
      attachments?: PromptAttachment[];
      references?: PromptReference[];
      steer?: boolean;
    }
  /** Move a queued prompt into the running turn. */
  | { type: "prompt.steer"; sessionId: string; promptId: string }
  | { type: "prompt.dequeue"; sessionId: string; promptId?: string }
  | { type: "prompt.cancel"; sessionId: string }
  /**
   * Copy the session up to its newest finished reply into a new one named "*title* (copy)". The
   * copy's first agent forks the source's history.
   */
  | { type: "session.copy"; sessionId: string }
  /** Name the session; the agent's titles no longer replace a name the user gave. */
  | { type: "session.rename"; sessionId: string; title: string }
  /** Put `memberId` in one team with the session: in the session's team, else in that of `memberId`. */
  | { type: "team.add"; sessionId: string; memberId: string }
  /** Take `memberId` out of the session's team; the session itself leaves with its own id. */
  | { type: "team.remove"; sessionId: string; memberId: string }
  /**
   * Delete earlier conversations, all of them without `conversationIds`, with the attachments
   * and artifacts only they use.
   */
  | { type: "conversations.delete"; sessionId: string; conversationIds?: string[] }
  /** Switch the agent back to an earlier conversation, archiving the current one. */
  | { type: "conversation.resume"; sessionId: string; conversationId: string }
  /** Rewind to the reply before the prompt `itemId`: drop that prompt and everything after it. */
  | { type: "prompt.rewind"; sessionId: string; itemId: string }
  /** Replace the prompt `itemId`: rewind to just before it, then send this prompt in its place. */
  | {
      type: "prompt.edit";
      sessionId: string;
      itemId: string;
      text: string;
      attachments?: PromptAttachment[];
      references?: PromptReference[];
    }
  | { type: "config.set"; sessionId: string; configId: string; value: string }
  /** Ask the agent for the account's usage limits; answered with a `quota` patch. */
  | { type: "quota.refresh"; sessionId: string }
  /** Pin (`value`) or unpin (`null`) a default config value for this session's agent. */
  | { type: "config.default"; sessionId: string; configId: string; value: string | null }
  | {
      type: "permission.respond";
      sessionId: string;
      requestId: string;
      optionId: string | null;
      /** Where an "always" answer is remembered, one of the request's `scopes`. */
      scope?: PermissionScope;
    }
  | {
      type: "elicitation.respond";
      sessionId: string;
      requestId: string;
      response: ElicitationResponse;
    };
