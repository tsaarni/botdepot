/** The session log (`session.jsonl`): its records, and replaying them into a session. `docs/timeline-jsonl.md` describes the format. */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { ClientOs } from "../../protocol/ws-agent.ts";
import type {
  AgentFeatures,
  SessionData,
  SessionInfo,
  TimelineItem,
  UsageInfo,
} from "../../protocol/ws-ui.ts";
import type { ForkPoint, RewindPoint } from "../agent/agent.ts";
import { loadSessionArtifacts, sessionDir, sessionLogPath } from "../base/session-files.ts";
import { PROMPT_HISTORY_LIMIT, recallsCommand, withPrompt } from "./prompt-history.ts";
import { sessionName } from "./session-name.ts";

/** Flat, ACP-aligned records appended to `sessions/<sessionId>/session.jsonl`. */
export type SessionLogRecord =
  | {
      type: "session";
      id: string;
      cwd: string;
      command: string;
      args: string[];
      hostId?: string;
      hostname?: string;
      os?: ClientOs;
      homeDir?: string;
      hostCommand?: string;
      hostCliEntry?: string;
      /** The session this one is a copy of, by id and its title then. */
      copiedFrom?: { sessionId: string; title: string };
      ts: number;
    }
  /** The agent's display name and capabilities, written each time an agent connects. */
  | { type: "agent"; agentName: string; features?: AgentFeatures; ts: number }
  /** A title from the agent, or with `byUser` one the user gave, which the agent's no longer replace. */
  | { type: "session_info"; title: string; byUser?: true; ts: number }
  | { type: "usage"; usage: UsageInfo; ts: number }
  | TimelineLogRecord
  /** The ↑ history a log archived by `/clear` held, written first in the new log. */
  | { type: "prompt_history"; prompts: string[]; ts: number }
  /**
   * The agent's title for the current conversation, kept for its summary when `/clear` archives
   * it. Logged even when the session's name stays, because the user or a team named it.
   */
  | { type: "conversation_title"; title: string; ts: number }
  /** The agent can fork just before the prompt `itemId`; `point` is the adapter's, opaque here. */
  | { type: "rewind_point"; itemId: string; point: RewindPoint; ts: number }
  /** `/compact`: the agent forgot its earlier messages, so replay drops every rewind point. */
  | { type: "compact"; ts: number }
  /** A rewind: replay drops the prompt `itemId`, every later item, and the usage. */
  | { type: "rewind"; itemId: string; ts: number }
  /** A copy's first agent forks this, unless an `acp_session` record follows. */
  | { type: "fork_source"; source: ForkSource; ts: number }
  /** The ACP session id, written when it starts and after `/clear`. */
  | { type: "acp_session"; acpSessionId: string; ts: number }
  /** Current config option values, written when they change, to restore them on continue. */
  | { type: "config"; values: Record<string, string>; ts: number }
  /** A guest session linked into this session. */
  | { type: "guest_invite"; guestSessionId: string; ts: number }
  /** A guest link removed from this session. */
  | { type: "guest_uninvite"; guestSessionId: string; ts: number };

/**
 * Where a copied session's first agent forks from: `point` as known at copy time, refined on attach
 * from the source session's rewind point for the first prompt after `afterItemId`, when it has one.
 */
export interface ForkSource {
  sourceSessionId: string;
  /** The last copied item; undefined when the copy holds no items. */
  afterItemId?: string;
  point: ForkPoint;
}

/** A replayed session log: the UI's view plus what continuing the session needs. */
export interface ArchivedSession {
  data: SessionData;
  /** The home directory the agent's host reported, kept for `SessionInfo.displayCwd`. */
  homeDir?: string;
  /** The ACP session id to reopen on continue. */
  acpSessionId?: string;
  configValues: Record<string, string>;
  /** The user named the session, so the agent's titles no longer replace the name. */
  titleByUser: boolean;
  /** The agent's title for the current conversation. */
  conversationTitle?: string;
  copiedFrom?: { sessionId: string; title: string };
  /** Set until the copy's first agent has started. */
  forkSource?: ForkSource;
  /** Where the agent can rewind to, by the id of the prompt it comes just before. */
  rewindPoints: Map<string, RewindPoint>;
  /** Ids of the guest sessions invited into this session. */
  guests: Set<string>;
}

type HostFields = Pick<SessionInfo, "hostId" | "hostname" | "os" | "hostCommand" | "hostCliEntry">;

/** The host fields of `s` that are set, for log headers and `SessionInfo`. */
export function hostFields(s: HostFields): HostFields {
  return {
    ...(s.hostId ? { hostId: s.hostId } : {}),
    ...(s.hostname ? { hostname: s.hostname } : {}),
    ...(s.os ? { os: s.os } : {}),
    ...(s.hostCommand ? { hostCommand: s.hostCommand } : {}),
    ...(s.hostCliEntry ? { hostCliEntry: s.hostCliEntry } : {}),
  };
}

/** Timeline item fields the server derives again, which the log leaves out. */
const DERIVED_ITEM_FIELDS = ["blocks", "rewindable"] as const;

type ItemRecord<K extends TimelineItem["kind"]> = Omit<
  Extract<TimelineItem, { kind: K }>,
  "kind" | "timestamp" | (typeof DERIVED_ITEM_FIELDS)[number]
> & { type: K; ts: number };

/** The log record of a timeline item: its fields under `type` and `ts`. */
type TimelineLogRecord = { [K in TimelineItem["kind"]]: ItemRecord<K> }[TimelineItem["kind"]];

/** The log record that persists a timeline item, without derived fields or empty values; `replaySessionLog` maps it back. */
export function timelineLogRecord(item: TimelineItem): SessionLogRecord {
  const { kind, timestamp, ...fields } = item;
  const record: Record<string, unknown> = { type: kind, ts: timestamp };
  for (const [key, value] of Object.entries(fields)) {
    if ((DERIVED_ITEM_FIELDS as readonly string[]).includes(key) || value === undefined) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    record[key] = value;
  }
  return record as SessionLogRecord;
}

export function appendSessionLog(sessionId: string, record: SessionLogRecord): void {
  const dir = sessionDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(sessionLogPath(sessionId), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

/** When a record last changed the visible timeline, or `undefined` for metadata records. */
function activityTime(rec: SessionLogRecord): number | undefined {
  switch (rec.type) {
    case "user_message":
    case "agent_thought":
    case "notice":
      return rec.ts;
    case "agent_message":
      return rec.completedAt ?? rec.ts;
    case "tool_call":
      return rec.toolCall.completedAt ?? rec.ts;
    default:
      return undefined;
  }
}

/** Whether a tool call with `status` has ended, so no update will follow. */
export function isTerminalToolStatus(status: string): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

/**
 * Rebuild a session from its log. `artifacts: false` skips reading the session's artifacts, for
 * callers that need only the timeline. `null` when the log has no `session` header.
 */
export function replaySessionLog(
  raw: string,
  opts: { artifacts?: boolean } = {},
): ArchivedSession | null {
  let agentName: string | undefined;
  let features: AgentFeatures | undefined;
  let acpSessionId: string | undefined;
  let configValues: Record<string, string> = {};
  const rewindPoints = new Map<string, RewindPoint>();
  const guests = new Set<string>();
  let header: Extract<SessionLogRecord, { type: "session" }> | null = null;
  let title: string | undefined;
  let titleByUser = false;
  let conversationTitle: string | undefined;
  let forkSource: ForkSource | undefined;
  let usage: UsageInfo | undefined;
  let updatedAt = 0;
  const itemsById = new Map<string, TimelineItem>();
  // A prompt stays in the history even when a `rewind` drops it from the timeline;
  // later records of the same prompt do not add it again.
  const promptIds = new Set<string>();
  let promptHistory: string[] = [];

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec: SessionLogRecord;
    try {
      rec = JSON.parse(trimmed) as SessionLogRecord;
    } catch {
      continue;
    }
    const ts = activityTime(rec);
    if (typeof ts === "number" && ts > updatedAt) updatedAt = ts;
    switch (rec.type) {
      case "session":
        header = rec;
        break;
      case "agent":
        agentName = rec.agentName;
        if (rec.features) features = rec.features;
        break;
      case "session_info":
        title = rec.title;
        titleByUser ||= Boolean(rec.byUser);
        break;
      case "usage":
        usage = rec.usage;
        break;
      case "user_message": {
        if (!promptIds.has(rec.id) && !rec.fromSession) {
          promptIds.add(rec.id);
          promptHistory = withPrompt(promptHistory, rec.text);
        }
        // A steer is logged again when it settles or gets a note; it keeps its first time.
        const prev = itemsById.get(rec.id);
        const { type: _, ts, ...fields } = rec;
        itemsById.set(rec.id, {
          kind: "user_message",
          ...fields,
          timestamp: prev?.timestamp ?? ts,
        });
        break;
      }
      case "agent_thought":
      case "agent_message":
      case "tool_call":
      case "notice":
      case "turn_end": {
        if (rec.type === "notice" && rec.command && recallsCommand(rec.command)) {
          promptHistory = withPrompt(promptHistory, rec.command);
        }
        const { type, ts, ...fields } = rec;
        itemsById.set(rec.id, { kind: type, ...fields, timestamp: ts } as TimelineItem);
        break;
      }
      case "prompt_history":
        promptHistory = rec.prompts;
        break;
      case "conversation_title":
        conversationTitle = rec.title;
        break;
      case "compact":
        for (const id of rewindPoints.keys()) {
          const item = itemsById.get(id);
          if (item?.kind === "user_message") {
            const { rewindable: _, ...rest } = item;
            itemsById.set(id, rest);
          }
        }
        rewindPoints.clear();
        break;
      case "rewind_point": {
        const item = itemsById.get(rec.itemId);
        if (item?.kind !== "user_message") break;
        itemsById.set(rec.itemId, { ...item, rewindable: true });
        rewindPoints.set(rec.itemId, rec.point);
        break;
      }
      case "rewind": {
        let dropping = false;
        for (const id of [...itemsById.keys()]) {
          dropping ||= id === rec.itemId;
          if (!dropping) continue;
          itemsById.delete(id);
          rewindPoints.delete(id);
        }
        usage = undefined;
        break;
      }
      case "acp_session":
        acpSessionId = rec.acpSessionId;
        forkSource = undefined;
        break;
      case "fork_source":
        forkSource = rec.source;
        break;
      case "config":
        configValues = rec.values;
        break;
      case "guest_invite":
        guests.add(rec.guestSessionId);
        break;
      case "guest_uninvite":
        guests.delete(rec.guestSessionId);
        break;
    }
  }

  if (!header) return null;

  // An ended or crashed session cannot keep a steered message pending or a tool call running.
  for (const [id, item] of itemsById) {
    if (item.kind === "user_message" && item.steered === "pending") {
      itemsById.set(id, { ...item, steered: "dropped" });
    } else if (item.kind === "tool_call" && !isTerminalToolStatus(item.toolCall.status)) {
      itemsById.set(id, { ...item, toolCall: { ...item.toolCall, status: "cancelled" } });
    }
  }

  const sessionTitle = title ?? (path.basename(header.cwd) || header.cwd);
  const data: SessionData = {
    id: header.id,
    title: sessionTitle,
    name: sessionName(sessionTitle),
    cwd: header.cwd,
    command: header.command,
    args: header.args,
    ...hostFields(header),
    displayCwd: header.cwd,
    agentName,
    ...(features ? { features } : {}),
    status: "ended",
    createdAt: header.ts,
    updatedAt: updatedAt || header.ts,
    items: [...itemsById.values()],
    artifacts: opts.artifacts === false ? [] : loadSessionArtifacts(header.id),
    configOptions: [],
    configDefaults: {},
    availableCommands: [],
    queuedPrompts: [],
    permissionRequests: [],
    elicitationRequests: [],
    plans: [],
    promptHistory: promptHistory.slice(-PROMPT_HISTORY_LIMIT),
    usage,
  };
  return {
    data,
    homeDir: header.homeDir,
    acpSessionId,
    configValues,
    titleByUser,
    ...(conversationTitle ? { conversationTitle } : {}),
    copiedFrom: header.copiedFrom,
    forkSource,
    rewindPoints,
    guests,
  };
}
