/** Files the agent finished changing, counted per session, so an open file can reload after a change. */
import type { ToolCallState } from "../../../protocol/ws-ui.ts";

/** Stands for every file: a finished shell command may have changed any of them. */
export const ANY_FILE = "*";

const EDIT_KINDS = new Set(["edit", "delete", "move"]);

/**
 * The absolute paths a finished tool call changed: its diffs, and the file an edit, delete, or
 * move names. A finished shell command gives `ANY_FILE`; anything else, or an unfinished call,
 * gives nothing.
 */
export function changedPaths(call: ToolCallState): string[] {
  if (call.status !== "completed") return [];
  if (call.kind === "execute") return [ANY_FILE];
  const paths = new Set<string>();
  for (const item of call.content ?? []) if (item.type === "diff") paths.add(item.path);
  if (call.target && call.kind && EDIT_KINDS.has(call.kind)) paths.add(call.target.path);
  return [...paths];
}

const counts = new Map<string, number>();
const listeners = new Set<() => void>();
const key = (sessionId: string, path: string) => `${sessionId}\n${path}`;
const count = (sessionId: string, path: string) => counts.get(key(sessionId, path)) ?? 0;

export const fileChanges = {
  /** Record that the agent of `sessionId` changed `paths`. */
  add(sessionId: string, paths: readonly string[]): void {
    if (paths.length === 0) return;
    for (const path of paths) counts.set(key(sessionId, path), count(sessionId, path) + 1);
    for (const listener of listeners) listener();
  },
  /** A number that grows each time `path` (absolute) may have changed in the session. */
  version: (sessionId: string, path: string): number =>
    count(sessionId, path) + count(sessionId, ANY_FILE),
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
