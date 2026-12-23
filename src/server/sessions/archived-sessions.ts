/** Loading the saved sessions at server start, after finishing an interrupted `/clear` archive. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { sessionsDir } from "../../shared/paths.ts";
import {
  earlierConversations,
  listConversations,
  recoverSessionLog,
} from "../conversation/conversation-archive.ts";
import { type ArchivedSession, replaySessionLog } from "../conversation/session-replay.ts";

/**
 * Replay the saved sessions, newest `limit` first. Each session's log is first recovered from an
 * interrupted archive. Unreadable logs are skipped.
 */
export function loadArchivedSessions(limit = 50): ArchivedSession[] {
  const root = sessionsDir();
  if (!existsSync(root)) return [];
  const sessions: ArchivedSession[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const archived = loadArchivedSession(
        entry.name,
        path.join(root, entry.name, "session.jsonl"),
      );
      if (archived) sessions.push(archived);
    } catch {
      // Skip unreadable session logs.
    }
  }
  sessions.sort((a, b) => b.data.updatedAt - a.data.updatedAt);
  return sessions.slice(0, limit);
}

function loadArchivedSession(dirName: string, file: string): ArchivedSession | null {
  recoverSessionLog(dirName);
  if (!existsSync(file)) return null;
  const archived = replaySessionLog(readFileSync(file, "utf8"));
  if (!archived) return null;
  const summaries = listConversations(dirName);
  const earlier = earlierConversations(dirName, summaries);
  if (earlier) {
    archived.data.earlierConversations = earlier;
    // A session cleared last thing has no activity of its own yet; its archive has.
    archived.data.updatedAt = Math.max(archived.data.updatedAt, summaries[0].endedAt);
  }
  return archived;
}
