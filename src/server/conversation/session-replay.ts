/** Rebuilding a session from its log. */
import path from "node:path";
import type { AgentFeatures, SessionData } from "../../protocol/ws-ui.ts";
import { loadSessionArtifacts } from "../base/session-files.ts";
import { Conversation, isTerminalToolStatus } from "./conversation.ts";
import { PROMPT_HISTORY_LIMIT, withItem } from "./prompt-history.ts";
import { type ForkSource, hostFields, type SessionLogRecord } from "./session-log.ts";
import { sessionName } from "./session-name.ts";

/** A session's membership in a team: the sessions with the same `id` are teammates. */
export interface TeamMembership {
  id: string;
  /** When the session joined, in ms since the epoch; members are listed in this order. */
  joinedAt: number;
}

/** What a session keeps whichever conversation is current. */
export interface SessionFacts {
  title: string;
  /** The user named the session, so the agent's titles no longer replace the name. */
  titleByUser: boolean;
  /** Config option values as last logged, to restore them on continue. */
  configValues: Record<string, string>;
  /** The prompts ↑ recalls, oldest first. */
  promptHistory: string[];
  copiedFrom?: { sessionId: string; title: string };
  /** A copy's source to fork, until its first agent has started. */
  forkSource?: ForkSource;
  /** Unset without a team. */
  team?: TeamMembership;
}

/** A replayed session log: the UI's view plus what continuing the session needs. */
export interface ArchivedSession {
  data: Omit<SessionData, "unloadedTurns">;
  /** The home directory the agent's host reported, kept for `SessionInfo.displayCwd`. */
  homeDir?: string;
  facts: SessionFacts;
  /** The conversation the log holds; `data` shows its items and usage. */
  conversation: Conversation;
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

/** The records of a log, skipping lines that do not parse, such as one a crash cut short. */
function* parseLog(raw: string): Generator<SessionLogRecord> {
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      yield JSON.parse(line) as SessionLogRecord;
    } catch {}
  }
}

/** An ended or crashed session cannot keep a steered message pending or a tool call running. */
function settleOpenItems(conversation: Conversation): void {
  for (const item of [...conversation.items]) {
    if (item.kind === "user_message" && item.steered === "pending") {
      conversation.put({ ...item, steered: "dropped" });
    } else if (item.kind === "tool_call" && !isTerminalToolStatus(item.toolCall.status)) {
      conversation.put({ ...item, toolCall: { ...item.toolCall, status: "cancelled" } });
    }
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
  const conversation = new Conversation();
  const facts: SessionFacts = {
    title: "",
    titleByUser: false,
    configValues: {},
    promptHistory: [],
  };
  let header: Extract<SessionLogRecord, { type: "session" }> | undefined;
  let agentName: string | undefined;
  let features: AgentFeatures | undefined;
  let updatedAt = 0;

  for (const rec of parseLog(raw)) {
    updatedAt = Math.max(updatedAt, activityTime(rec) ?? 0);
    const before = conversation.items.length;
    conversation.apply(rec);
    if (conversation.items.length > before && "id" in rec) {
      const added = conversation.item(rec.id);
      if (added) facts.promptHistory = withItem(facts.promptHistory, added);
    }
    switch (rec.type) {
      case "session":
        header = rec;
        break;
      case "agent":
        agentName = rec.agentName;
        if (rec.features) features = rec.features;
        break;
      case "session_info":
        facts.title = rec.title;
        facts.titleByUser ||= Boolean(rec.byUser);
        break;
      case "prompt_history":
        facts.promptHistory = rec.prompts;
        break;
      case "acp_session":
        facts.forkSource = undefined;
        break;
      case "fork_source":
        facts.forkSource = rec.source;
        break;
      case "config":
        facts.configValues = rec.values;
        break;
      case "team":
        facts.team = rec.teamId ? { id: rec.teamId, joinedAt: rec.ts } : undefined;
        break;
    }
  }

  if (!header) return null;
  settleOpenItems(conversation);
  facts.title ||= path.basename(header.cwd) || header.cwd;
  facts.promptHistory = facts.promptHistory.slice(-PROMPT_HISTORY_LIMIT);
  facts.copiedFrom = header.copiedFrom;

  const data: ArchivedSession["data"] = {
    id: header.id,
    title: facts.title,
    name: sessionName(facts.title),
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
    items: conversation.items,
    artifacts: opts.artifacts === false ? [] : loadSessionArtifacts(header.id),
    configOptions: [],
    configDefaults: {},
    availableCommands: [],
    queuedPrompts: [],
    permissionRequests: [],
    elicitationRequests: [],
    plans: [],
    promptHistory: facts.promptHistory,
    usage: conversation.usage,
  };
  return { data, homeDir: header.homeDir, facts, conversation };
}
