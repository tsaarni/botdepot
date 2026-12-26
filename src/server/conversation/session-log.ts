/** The session log (`session.jsonl`): its records and how timeline items map to them. `docs/format-timeline.md` describes the format. */
import { appendFileSync, mkdirSync } from "node:fs";
import type { ClientOs } from "../../protocol/ws-agent.ts";
import type { AgentFeatures, SessionInfo, TimelineItem, UsageInfo } from "../../protocol/ws-ui.ts";
import type { ForkPoint, RewindPoint } from "../agent/agent.ts";
import { sessionDir, sessionLogPath } from "../base/session-files.ts";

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

/** The log record that persists a timeline item, without derived fields or empty values; `timelineItemOf` maps it back. */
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

/** The timeline item a log record holds, timed at the record's `ts`. */
export function timelineItemOf(record: TimelineLogRecord): TimelineItem {
  const { type, ts, ...fields } = record;
  return { kind: type, ...fields, timestamp: ts } as TimelineItem;
}

export function appendSessionLog(sessionId: string, record: SessionLogRecord): void {
  const dir = sessionDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(sessionLogPath(sessionId), `${JSON.stringify(record)}\n`, { mode: 0o600 });
}
