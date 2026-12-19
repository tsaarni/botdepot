/**
 * Earlier conversations of a session: `/clear` moves the session log into
 * `conversations/<id>.jsonl` beside a `<id>.json` summary, and starts a new log that holds only
 * the session's own state.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type {
  AgentFeatures,
  ArtifactEntry,
  EarlierConversations,
  TimelineItem,
  UsageInfo,
} from "../protocol/ws-ui.ts";
import { attachmentPath, type SessionLogRecord, sessionDir, sessionLogPath } from "./store.ts";

/** What the list of earlier conversations shows of one, kept in `conversations/<id>.json`. */
export interface ConversationSummary {
  id: string;
  /** The title the agent last gave the conversation; missing when it gave none. */
  title?: string;
  /** The first prompt, cut to `FIRST_PROMPT_LIMIT` characters; missing when there was none. */
  firstPrompt?: string;
  startedAt: number;
  endedAt: number;
  prompts: number;
  cost?: UsageInfo["cost"];
  /** The ACP session the agent last held it in, for Resume. */
  acpSessionId?: string;
  /** The agent could reopen earlier ACP sessions when the conversation was archived. */
  canRestore: boolean;
  /** Attachments its prompts hold, so deleting it can remove the ones no other uses. */
  attachmentIds: string[];
  /** Artifacts its replies reference or that were submitted while it was current. */
  artifactIds: string[];
}

/** The session-level state a new log starts with, so replay needs nothing from earlier logs. */
export interface SessionState {
  header: Extract<SessionLogRecord, { type: "session" }>;
  agentName?: string;
  features?: AgentFeatures;
  title: string;
  titleByUser: boolean;
  configValues: Record<string, string>;
  guests: Iterable<string>;
  promptHistory: string[];
  acpSessionId?: string;
}

const FIRST_PROMPT_LIMIT = 200;
/** How a reply shows an artifact: an `artifact:<id>` link or image, or `<Diagram id="<id>">`. */
const ARTIFACT_REF =
  /artifact:([A-Za-z0-9._-]+)|<Diagram\b[^>]*?\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/g;

function conversationsDir(sessionId: string): string {
  return path.join(sessionDir(sessionId), "conversations");
}

function nextLogPath(sessionId: string): string {
  return `${sessionLogPath(sessionId)}.next`;
}

function itemEnd(item: TimelineItem): number {
  if (item.kind === "agent_message") return item.completedAt ?? item.timestamp;
  if (item.kind === "tool_call") return item.toolCall.completedAt ?? item.timestamp;
  return item.timestamp;
}

/** What `summarizeConversation` reads of the current conversation. */
export interface ConversationState {
  items: readonly TimelineItem[];
  usage?: UsageInfo;
  /** The agent's title for it, from its `session_info_update`s. */
  title?: string;
  acpSessionId?: string;
  canRestore: boolean;
  /** The session's artifacts, to find the ones submitted while it was current. */
  artifacts: readonly ArtifactEntry[];
}

/**
 * The summary of the conversation `state` describes, or `undefined` when it holds nothing but
 * notices, which is not worth keeping.
 */
export function summarizeConversation(state: ConversationState): ConversationSummary | undefined {
  const { items, usage, title, acpSessionId, canRestore, artifacts } = state;
  const content = items.filter((item) => item.kind !== "notice");
  if (content.length === 0) return undefined;
  // Notices left from the `/clear` that started it would date it too early.
  const startedAt = Math.min(...content.map((item) => item.timestamp));
  const endedAt = Math.max(...content.map(itemEnd));
  let prompts = 0;
  let firstPrompt: string | undefined;
  const attachmentIds = new Set<string>();
  const artifactIds = new Set<string>();
  for (const item of items) {
    if (item.kind === "user_message") {
      prompts += 1;
      firstPrompt ??= item.text.trim().slice(0, FIRST_PROMPT_LIMIT) || undefined;
      for (const attachment of item.attachments ?? []) attachmentIds.add(attachment.id);
      for (const ref of item.references ?? []) {
        if (ref.kind === "diagram" && !ref.fromSessionId) artifactIds.add(ref.diagramId);
      }
    } else if (item.kind === "agent_message") {
      for (const match of item.text.matchAll(ARTIFACT_REF))
        artifactIds.add(match[1] ?? match[2] ?? match[3]);
    }
  }
  for (const artifact of artifacts) {
    if (artifact.updatedAt >= startedAt && artifact.updatedAt <= endedAt) {
      artifactIds.add(artifact.id);
    }
  }
  return {
    id: randomUUID(),
    ...(title ? { title } : {}),
    ...(firstPrompt ? { firstPrompt } : {}),
    startedAt,
    endedAt,
    prompts,
    ...(usage?.cost ? { cost: usage.cost } : {}),
    ...(acpSessionId ? { acpSessionId } : {}),
    canRestore,
    attachmentIds: [...attachmentIds],
    artifactIds: [...artifactIds],
  };
}

/** The records a new log starts with: the header first, then the rest of `state`. */
export function sessionStateRecords(state: SessionState): SessionLogRecord[] {
  const ts = Date.now();
  const records: SessionLogRecord[] = [state.header];
  if (state.agentName) {
    records.push({
      type: "agent",
      agentName: state.agentName,
      ...(state.features ? { features: state.features } : {}),
      ts,
    });
  }
  records.push({
    type: "session_info",
    title: state.title,
    ...(state.titleByUser ? { byUser: true as const } : {}),
    ts,
  });
  if (Object.keys(state.configValues).length > 0) {
    records.push({ type: "config", values: state.configValues, ts });
  }
  for (const guestSessionId of state.guests) {
    records.push({ type: "guest_invite", guestSessionId, ts });
  }
  if (state.promptHistory.length > 0) {
    records.push({ type: "prompt_history", prompts: state.promptHistory, ts });
  }
  if (state.acpSessionId) {
    records.push({ type: "acp_session", acpSessionId: state.acpSessionId, ts });
  }
  return records;
}

function toJsonl(records: readonly SessionLogRecord[]): string {
  return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}

function writeSummary(sessionId: string, summary: ConversationSummary): void {
  const dir = conversationsDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, `${summary.id}.json`), JSON.stringify(summary), { mode: 0o600 });
}

/**
 * Start a new log for the session with `records`. The current log is archived as the
 * conversation `summary` describes, or deleted when `summary` is `undefined` (nothing worth
 * keeping). The order lets `recoverSessionLog` finish or undo it after a crash at any step.
 * Throws when a write fails.
 */
export function archiveConversation(
  sessionId: string,
  summary: ConversationSummary | undefined,
  records: readonly SessionLogRecord[],
): void {
  const log = sessionLogPath(sessionId);
  const hasLog = existsSync(log);
  if (summary && hasLog) writeSummary(sessionId, summary);
  const next = nextLogPath(sessionId);
  writeFileSync(next, toJsonl(records), { mode: 0o600 });
  if (summary && hasLog) {
    renameSync(log, path.join(conversationsDir(sessionId), `${summary.id}.jsonl`));
  }
  // Replaces a log with nothing worth keeping in one step.
  renameSync(next, log);
}

/**
 * Finish or undo an archive a crash interrupted: a new log replaces a missing one and is dropped
 * beside an existing one, and a summary without its log is dropped.
 */
export function recoverSessionLog(sessionId: string): void {
  const next = nextLogPath(sessionId);
  if (existsSync(next)) {
    if (existsSync(sessionLogPath(sessionId))) rmSync(next, { force: true });
    else renameSync(next, sessionLogPath(sessionId));
  }
  const dir = conversationsDir(sessionId);
  if (!existsSync(dir)) return;
  const names = new Set(readdirSync(dir));
  for (const name of names) {
    if (name.endsWith(".json") && !names.has(`${name}l`)) {
      rmSync(path.join(dir, name), { force: true });
    }
  }
}

function fileSize(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/** The session's earlier conversations, newest first. Unreadable summaries are skipped. */
export function listConversations(sessionId: string): ConversationSummary[] {
  const dir = conversationsDir(sessionId);
  if (!existsSync(dir)) return [];
  const summaries: ConversationSummary[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      summaries.push(JSON.parse(readFileSync(path.join(dir, name), "utf8")) as ConversationSummary);
    } catch {
      // Skip unreadable summaries.
    }
  }
  return summaries.sort((a, b) => b.endedAt - a.endedAt);
}

/** How many earlier conversations the session has and their size; `undefined` when none. */
export function earlierConversations(
  sessionId: string,
  summaries = listConversations(sessionId),
): EarlierConversations | undefined {
  if (summaries.length === 0) return undefined;
  const dir = conversationsDir(sessionId);
  let bytes = 0;
  const attachmentIds = new Set<string>();
  for (const summary of summaries) {
    bytes += fileSize(path.join(dir, `${summary.id}.jsonl`));
    for (const id of summary.attachmentIds) attachmentIds.add(id);
  }
  for (const id of attachmentIds) bytes += fileSize(attachmentPath(sessionId, id));
  return { count: summaries.length, bytes };
}
