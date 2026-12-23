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
import { dataRefs } from "../../diagram-next/data.ts";
import type {
  AgentFeatures,
  ArtifactEntry,
  EarlierConversation,
  EarlierConversations,
  TimelineItem,
  UsageInfo,
} from "../../protocol/ws-ui.ts";
import {
  attachmentMimeType,
  attachmentPath,
  removeArtifact,
  sessionDir,
  sessionLogPath,
} from "../base/session-files.ts";
import {
  type ArchivedSession,
  replaySessionLog,
  type SessionLogRecord,
  timelineLogRecord,
} from "./session-log.ts";

/** What the list of earlier conversations shows of one, kept in `conversations/<id>.json`. */
export interface ConversationSummary {
  id: string;
  /** The title the agent last gave the conversation; missing when it gave none. */
  title?: string;
  /**
   * The first prompt that is not a slash command (else the first), cut to `FIRST_PROMPT_LIMIT`
   * characters; missing when there was none.
   */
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
  /**
   * The records of the conversation the log starts with, for Resume. They follow the header, so
   * the session's own records after them win: their prompts are already in `promptHistory`.
   */
  conversation?: readonly SessionLogRecord[];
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
  sessionId: string;
  items: readonly TimelineItem[];
  usage?: UsageInfo;
  /** The agent's title for it, from its `session_info_update`s. */
  title?: string;
  acpSessionId?: string;
  canRestore: boolean;
  /** The session's artifacts, to find the ones submitted while it was current. */
  artifacts: readonly ArtifactEntry[];
}

/** The session files a conversation uses, by attachment and artifact id. */
export interface UsedFiles {
  attachmentIds: string[];
  artifactIds: string[];
}

/**
 * The attachments the prompts in `items` hold, and the artifacts of session `sessionId` they
 * reference or that were submitted or updated from `from` to `to` (epoch ms). Messages from other
 * sessions name their own artifacts, so they are skipped.
 */
export function usedFiles(
  sessionId: string,
  items: readonly TimelineItem[],
  artifacts: readonly ArtifactEntry[],
  from: number,
  to: number,
): UsedFiles {
  const attachmentIds = new Set<string>();
  const artifactIds = new Set<string>();
  for (const item of items) {
    if (item.kind === "user_message") {
      for (const attachment of item.attachments ?? []) attachmentIds.add(attachment.id);
      for (const ref of item.references ?? []) {
        if (ref.kind === "diagram" && !ref.fromSessionId && !ref.file)
          artifactIds.add(ref.diagramId);
      }
    } else if (
      item.kind === "agent_message" &&
      (!item.from?.sessionId || item.from.sessionId === sessionId)
    ) {
      for (const match of item.text.matchAll(ARTIFACT_REF)) {
        artifactIds.add(match[1] ?? match[2] ?? match[3]);
      }
    }
  }
  for (const artifact of artifacts) {
    if (artifact.updatedAt >= from && artifact.updatedAt <= to) artifactIds.add(artifact.id);
  }
  // A chart's data artifacts, which only its source names.
  for (const artifact of artifacts) {
    if (!artifactIds.has(artifact.id) || !artifact.source) continue;
    for (const ref of dataRefs(artifact.source)) {
      const id = /^artifact:(.+)$/.exec(ref)?.[1];
      if (id) artifactIds.add(id);
    }
  }
  return { attachmentIds: [...attachmentIds], artifactIds: [...artifactIds] };
}

/** The first prompt that is not a slash command, else the first prompt; cut for a label. */
function firstPromptOf(items: readonly TimelineItem[]): string | undefined {
  const prompts = items.flatMap((item) =>
    item.kind === "user_message" && item.text.trim() ? [item.text.trim()] : [],
  );
  const first = prompts.find((text) => !text.startsWith("/")) ?? prompts[0];
  return first?.slice(0, FIRST_PROMPT_LIMIT);
}

/**
 * The summary of the conversation `state` describes, or `undefined` when it holds nothing but
 * notices, which is not worth keeping.
 */
export function summarizeConversation(state: ConversationState): ConversationSummary | undefined {
  const { sessionId, items, usage, title, acpSessionId, canRestore, artifacts } = state;
  const content = items.filter((item) => item.kind !== "notice");
  if (content.length === 0) return undefined;
  // Notices left from the `/clear` that started it would date it too early.
  const startedAt = Math.min(...content.map((item) => item.timestamp));
  const endedAt = Math.max(...content.map(itemEnd));
  const prompts = items.filter((item) => item.kind === "user_message").length;
  const firstPrompt = firstPromptOf(items);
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
    ...usedFiles(sessionId, items, artifacts, startedAt, endedAt),
  };
}

/** The records a new log starts with: the header, the conversation, then the rest of `state`. */
export function sessionStateRecords(state: SessionState): SessionLogRecord[] {
  const ts = Date.now();
  const records: SessionLogRecord[] = [state.header, ...(state.conversation ?? [])];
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

/**
 * The records that bring back the replayed conversation `resumed` after `sessionStateRecords`:
 * its items, rewind points, usage, and `title`. Records it held for the session are left out,
 * as are items a rewind dropped.
 */
export function conversationRecords(resumed: ArchivedSession, title?: string): SessionLogRecord[] {
  const ts = Date.now();
  const records = resumed.data.items.map(timelineLogRecord);
  // A rewind point follows its item, which replay needs to find it.
  for (const [itemId, point] of resumed.rewindPoints) {
    records.push({ type: "rewind_point", itemId, point, ts });
  }
  if (resumed.data.usage) records.push({ type: "usage", usage: resumed.data.usage, ts });
  if (title) records.push({ type: "conversation_title", title, ts });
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

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether `id` has the shape of a conversation id, so it is safe in a file name. */
export function isConversationId(id: string): boolean {
  return CONVERSATION_ID.test(id);
}

function conversationLogPath(sessionId: string, id: string): string {
  return path.join(conversationsDir(sessionId), `${id}.jsonl`);
}

/** The list entries for the session's earlier conversations, newest first. */
export function earlierConversationList(sessionId: string): EarlierConversation[] {
  return listConversations(sessionId).map((summary) => ({
    id: summary.id,
    ...(summary.title ? { title: summary.title } : {}),
    ...(summary.firstPrompt ? { firstPrompt: summary.firstPrompt } : {}),
    startedAt: summary.startedAt,
    endedAt: summary.endedAt,
    prompts: summary.prompts,
    ...(summary.cost ? { cost: summary.cost } : {}),
    resumable: Boolean(summary.canRestore && summary.acpSessionId),
    bytes: fileSize(conversationLogPath(sessionId, summary.id)),
  }));
}

/** The summary of the earlier conversation `id`, or `undefined` when there is none. */
export function conversationSummary(
  sessionId: string,
  id: string,
): ConversationSummary | undefined {
  if (!isConversationId(id)) return undefined;
  return listConversations(sessionId).find((summary) => summary.id === id);
}

/**
 * Replay the earlier conversation `id`, without loading artifacts; `undefined` when there is no
 * such conversation or its log cannot be read.
 */
export function replayConversation(sessionId: string, id: string): ArchivedSession | undefined {
  if (!isConversationId(id)) return undefined;
  try {
    return (
      replaySessionLog(readFileSync(conversationLogPath(sessionId, id), "utf8"), {
        artifacts: false,
      }) ?? undefined
    );
  } catch {
    return undefined;
  }
}

/** Remove the files of the earlier conversation `id`, log last, so a crash leaves no orphan. */
function removeConversationFiles(sessionId: string, id: string): void {
  const dir = conversationsDir(sessionId);
  rmSync(path.join(dir, `${id}.json`), { force: true });
  rmSync(path.join(dir, `${id}.jsonl`), { force: true });
}

/** Drop the earlier conversation `id` after Resume made it current again; its files stay in use. */
export function forgetConversation(sessionId: string, id: string): void {
  if (isConversationId(id)) removeConversationFiles(sessionId, id);
}

/**
 * Delete the earlier conversations `ids`, or all of them when `ids` is omitted, with the
 * attachments and artifacts they use that neither `current` nor a remaining earlier conversation
 * uses. Unknown ids are skipped. Returns the ids of the artifacts deleted. Throws when a file
 * cannot be removed.
 */
export function deleteConversations(
  sessionId: string,
  ids: readonly string[] | undefined,
  current: UsedFiles,
): string[] {
  const all = listConversations(sessionId);
  const doomed = new Set(ids ?? all.map((summary) => summary.id));
  const deleting = all.filter((summary) => doomed.has(summary.id));
  if (deleting.length === 0) return [];
  const keptAttachments = new Set(current.attachmentIds);
  const keptArtifacts = new Set(current.artifactIds);
  for (const summary of all) {
    if (doomed.has(summary.id)) continue;
    for (const id of summary.attachmentIds) keptAttachments.add(id);
    for (const id of summary.artifactIds) keptArtifacts.add(id);
  }
  const removedArtifacts = new Set<string>();
  for (const summary of deleting) {
    removeConversationFiles(sessionId, summary.id);
    for (const id of summary.attachmentIds) {
      if (!keptAttachments.has(id) && attachmentMimeType(id)) {
        rmSync(attachmentPath(sessionId, id), { force: true });
      }
    }
    for (const id of summary.artifactIds) {
      if (keptArtifacts.has(id) || removedArtifacts.has(id)) continue;
      removeArtifact(sessionId, id);
      removedArtifacts.add(id);
    }
  }
  return [...removedArtifacts];
}
