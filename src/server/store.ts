/** Discovery file (`server.json`) and per-session directory persistence (`sessions/<id>/session.jsonl`, `artifacts/`, `attachments/`); `conversation-archive.ts` handles `conversations/`. */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { ServerConfig } from "../protocol/server-config.ts";
import type { ClientOs } from "../protocol/ws-agent.ts";
import type {
  AgentFeatures,
  ArtifactEntry,
  SessionData,
  SessionInfo,
  SteerStatus,
  TimelineItem,
  UsageInfo,
} from "../protocol/ws-ui.ts";
import { configDir, serverConfigPath, sessionsDir } from "../shared/paths.ts";
import type { ForkPoint, RewindPoint } from "./agent-adapter.ts";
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
  /**
   * Legacy: logs written before `/clear` archived conversations hold this record where `/clear`
   * ran. It is no longer written. Replay drops the timeline items and usage before it. Remove it,
   * its replay case, and its docs when such logs are no longer supported.
   */
  | { type: "clear"; ts: number }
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

/**
 * The log record of a timeline item: its fields under `type` and `ts`. A `user_message` from an
 * older log may have `steered: true`, which means delivered.
 */
type TimelineLogRecord =
  | Exclude<
      { [K in TimelineItem["kind"]]: ItemRecord<K> }[TimelineItem["kind"]],
      { type: "user_message" }
    >
  | (Omit<ItemRecord<"user_message">, "steered"> & { steered?: SteerStatus | true });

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

export function writeServerConfig(config: ServerConfig): string {
  const dir = configDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = serverConfigPath();
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return file;
}

export function removeServerConfig(pid: number): void {
  const file = serverConfigPath();
  if (!existsSync(file)) return;
  try {
    const current = JSON.parse(readFileSync(file, "utf8")) as Partial<ServerConfig>;
    if (current.pid === pid) {
      rmSync(file, { force: true });
    }
  } catch {
    // Ignore corrupt or already-removed file on shutdown.
  }
}

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function sessionDir(sessionId: string): string {
  return path.join(sessionsDir(), safeSegment(sessionId));
}

export function sessionLogPath(sessionId: string): string {
  return path.join(sessionDir(sessionId), "session.jsonl");
}

export function artifactsDir(sessionId: string): string {
  return path.join(sessionDir(sessionId), "artifacts");
}

export function deleteSessionData(sessionId: string): void {
  rmSync(sessionDir(sessionId), { recursive: true, force: true });
}

export function appendSessionLog(sessionId: string, record: SessionLogRecord): void {
  const dir = sessionDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(sessionLogPath(sessionId), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}

/** Persist an artifact entry as `artifacts/<id>.json`. */
export function writeArtifact(sessionId: string, artifact: ArtifactEntry): void {
  const dir = artifactsDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, `${safeSegment(artifact.id)}.json`), JSON.stringify(artifact), {
    mode: 0o600,
  });
}

function artifactDataPath(sessionId: string, id: string): string {
  return path.join(artifactsDir(sessionId), `${safeSegment(id)}.data`);
}

/** Persist the stored copy of a file artifact as `artifacts/<id>.data`. */
export function writeArtifactData(sessionId: string, id: string, data: Uint8Array): void {
  mkdirSync(artifactsDir(sessionId), { recursive: true, mode: 0o700 });
  writeFileSync(artifactDataPath(sessionId, id), data, { mode: 0o600 });
}

/** The stored copy of a file artifact, or `null` when it has none. */
export function readArtifactData(sessionId: string, id: string): Buffer | null {
  const file = artifactDataPath(sessionId, id);
  return existsSync(file) ? readFileSync(file) : null;
}

/** Remove the artifact `id`: its entry and any stored copy. */
export function removeArtifact(sessionId: string, id: string): void {
  rmSync(path.join(artifactsDir(sessionId), `${safeSegment(id)}.json`), { force: true });
  removeArtifactData(sessionId, id);
}

/** Remove a stored copy, when an id that was a file becomes a source kind. */
export function removeArtifactData(sessionId: string, id: string): void {
  rmSync(artifactDataPath(sessionId, id), { force: true });
}

const ATTACHMENT_EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "text/plain": "txt",
  "text/markdown": "md",
  "application/pdf": "pdf",
};
const ATTACHMENT_MIME_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(ATTACHMENT_EXT_BY_MIME).map(([mime, ext]) => [ext, mime]),
);
const ATTACHMENT_ID_RE = /^[0-9a-f-]+\.(png|jpg|webp|gif|txt|md|pdf)$/;

/** File extension for an attachment MIME type, or `undefined` when unsupported. */
export function attachmentExtension(mimeType: string): string | undefined {
  return ATTACHMENT_EXT_BY_MIME[mimeType];
}

/** MIME type for a validated attachment filename (`<uuid>.<ext>`), or `undefined` if invalid. */
export function attachmentMimeType(id: string): string | undefined {
  const match = ATTACHMENT_ID_RE.exec(id);
  return match ? ATTACHMENT_MIME_BY_EXT[match[1]] : undefined;
}

function attachmentsDir(sessionId: string): string {
  return path.join(sessionDir(sessionId), "attachments");
}

/** Where the attachment `id` is stored; `id` must be a validated attachment filename. */
export function attachmentPath(sessionId: string, id: string): string {
  return path.join(attachmentsDir(sessionId), id);
}

/** Persist raw bytes for an attachment under `sessions/<sessionId>/attachments/<id>`. */
export function writeAttachment(sessionId: string, id: string, data: Uint8Array): void {
  if (!ATTACHMENT_ID_RE.test(id)) throw new Error(`Invalid attachment id: ${id}`);
  const dir = attachmentsDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, id), data, { mode: 0o600 });
}

/** Load raw bytes for an attachment, or `null` when invalid or missing. */
export function readAttachment(sessionId: string, id: string): Buffer | null {
  if (!ATTACHMENT_ID_RE.test(id)) return null;
  const file = path.join(attachmentsDir(sessionId), id);
  if (!existsSync(file)) return null;
  return readFileSync(file);
}

/** Copy one attachment file between session directories when copying a session. */
export function copyAttachment(sourceSessionId: string, targetSessionId: string, id: string): void {
  const data = readAttachment(sourceSessionId, id);
  if (data) writeAttachment(targetSessionId, id, data);
}

/** The session's artifacts; of entries saved under two file names for one id, the newest wins. */
export function loadSessionArtifacts(sessionId: string): ArtifactEntry[] {
  const dir = artifactsDir(sessionId);
  if (!existsSync(dir)) return [];
  const byId = new Map<string, ArtifactEntry>();
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      // Captions now live in the reply's reference; drop one saved by an older version.
      const { caption: _caption, ...entry } = JSON.parse(
        readFileSync(path.join(dir, name), "utf8"),
      ) as ArtifactEntry & { caption?: unknown };
      const known = byId.get(entry.id);
      if (!known || entry.updatedAt > known.updatedAt) byId.set(entry.id, entry);
    } catch {
      // Skip unreadable artifact files.
    }
  }
  return [...byId.values()];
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
  // A prompt stays in the history even when a `rewind` or legacy `clear` drops it from the
  // timeline; later records of the same prompt do not add it again.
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
        const { type: _, ts, steered, ...fields } = rec;
        itemsById.set(rec.id, {
          kind: "user_message",
          ...fields,
          timestamp: prev?.timestamp ?? ts,
          ...(steered ? { steered: steered === true ? "delivered" : steered } : {}),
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
      // Legacy: see the `clear` record type.
      case "clear":
        itemsById.clear();
        rewindPoints.clear();
        usage = undefined;
        conversationTitle = undefined;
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

  // An ended or crashed session cannot keep a steered message pending.
  for (const [id, item] of itemsById) {
    if (item.kind === "user_message" && item.steered === "pending") {
      itemsById.set(id, { ...item, steered: "dropped" });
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
