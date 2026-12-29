/**
 * Where the reader is in each session, kept in this tab across session switches and reloads:
 * the timeline's scroll position, the dock, the turn rail's Return target, and the open file with
 * its back and forward history.
 * A new tab or a restarted browser starts each session at its latest content.
 */
import { useSyncExternalStore } from "react";
import { type FileMark, type FileTarget, parseMarkKind } from "../../../shared/file-links.ts";
import type { ScrollAnchor } from "../../base/scroll-anchor.ts";
import type { FileHistory } from "../files/file-history.ts";
import { createStoredValue, isObject, parseRecord, tabViews } from "./stored-value.ts";

/** The spot the turn rail's Return button goes back to, with the prompt it names. */
export interface RailReturn extends ScrollAnchor {
  /** The reader was at the end of the timeline. */
  atEnd: boolean;
  time: string;
  label: string;
}

export interface SessionView {
  /** Where the timeline was; absent while it followed the latest content. */
  scroll?: ScrollAnchor;
  dockOpen?: boolean;
  railReturn?: RailReturn;
  openFile?: FileTarget;
  fileHistory?: FileHistory;
}

const EMPTY_VIEW: SessionView = {};

function parseAnchor(raw: unknown): ScrollAnchor | undefined {
  return isObject(raw) && typeof raw.turnId === "string" && typeof raw.offset === "number"
    ? { turnId: raw.turnId, offset: raw.offset }
    : undefined;
}

function parseRailReturn(raw: unknown): RailReturn | undefined {
  const anchor = parseAnchor(raw);
  if (!anchor || !isObject(raw) || typeof raw.atEnd !== "boolean") return undefined;
  const time = typeof raw.time === "string" ? raw.time : "";
  const label = typeof raw.label === "string" ? raw.label : "";
  return { ...anchor, atEnd: raw.atEnd, time, label };
}

/** Both columns when both are numbers, else none. */
function columns(raw: Record<string, unknown>): { startColumn?: number; endColumn?: number } {
  return typeof raw.startColumn === "number" && typeof raw.endColumn === "number"
    ? { startColumn: raw.startColumn, endColumn: raw.endColumn }
    : {};
}

function isFileMark(raw: unknown): raw is Omit<FileMark, "kind"> & { kind?: string } {
  return (
    isObject(raw) &&
    typeof raw.number === "number" &&
    typeof raw.startLine === "number" &&
    typeof raw.endLine === "number"
  );
}

function parseFileTarget(raw: unknown): FileTarget | undefined {
  if (!isObject(raw) || typeof raw.path !== "string") return undefined;
  const line = (v: unknown) => (typeof v === "number" ? v : undefined);
  const sessionId = typeof raw.sessionId === "string" ? raw.sessionId : undefined;
  const artifactId = typeof raw.artifactId === "string" ? raw.artifactId : undefined;
  const rev = typeof raw.rev === "string" ? raw.rev : undefined;
  const diff = typeof raw.diff === "string" ? raw.diff : undefined;
  const marks = Array.isArray(raw.marks)
    ? raw.marks.filter(isFileMark).map((m) => {
        const kind = parseMarkKind(m.kind);
        return {
          number: m.number,
          startLine: m.startLine,
          endLine: m.endLine,
          ...columns(m),
          ...(kind ? { kind } : {}),
        };
      })
    : [];
  return {
    path: raw.path,
    startLine: line(raw.startLine),
    endLine: line(raw.endLine),
    ...columns(raw),
    ...(typeof raw.anchor === "string" ? { anchor: raw.anchor } : {}),
    ...(marks.length > 0 ? { marks } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(artifactId ? { artifactId } : {}),
    ...(rev ? { rev } : {}),
    ...(diff ? { diff } : {}),
    ...(raw.folder === true ? { folder: true } : {}),
  };
}

function parseTargets(raw: unknown): FileTarget[] {
  return Array.isArray(raw)
    ? raw.map(parseFileTarget).filter((t): t is FileTarget => t !== undefined)
    : [];
}

function parseFileHistory(raw: unknown): FileHistory | undefined {
  if (!isObject(raw)) return undefined;
  const history = { back: parseTargets(raw.back), forward: parseTargets(raw.forward) };
  return history.back.length > 0 || history.forward.length > 0 ? history : undefined;
}

function parseView(raw: unknown): SessionView | undefined {
  if (!isObject(raw)) return undefined;
  const view: SessionView = {
    scroll: parseAnchor(raw.scroll),
    dockOpen: typeof raw.dockOpen === "boolean" ? raw.dockOpen : undefined,
    railReturn: parseRailReturn(raw.railReturn),
    openFile: parseFileTarget(raw.openFile),
    fileHistory: parseFileHistory(raw.fileHistory),
  };
  return Object.values(view).some((v) => v !== undefined) ? view : undefined;
}

const views = createStoredValue<Record<string, SessionView>>(
  tabViews,
  "botdepot:views",
  (raw) => parseRecord(raw, parseView),
  (map) => Object.keys(map).length === 0,
);

/** The session's view as last saved in this tab. */
export function sessionView(sessionId: string): SessionView {
  return views.get()[sessionId] ?? EMPTY_VIEW;
}

/** Subscribe a component to one field of the session's view, so other fields' saves do not render it. */
export function useSessionView<K extends keyof SessionView>(
  sessionId: string | undefined,
  key: K,
): SessionView[K] {
  return useSyncExternalStore(views.subscribe, () =>
    sessionId ? views.get()[sessionId]?.[key] : undefined,
  );
}

/** Change part of the session's view; `undefined` fields are removed. */
export function updateSessionView(sessionId: string, patch: Partial<SessionView>) {
  const map = views.get();
  const next = { ...map[sessionId], ...patch };
  for (const key of Object.keys(next) as (keyof SessionView)[]) {
    if (next[key] === undefined) delete next[key];
  }
  if (Object.keys(next).length > 0) views.set({ ...map, [sessionId]: next });
  else if (sessionId in map) {
    const { [sessionId]: _, ...rest } = map;
    views.set(rest);
  }
}

/** Drop the views of deleted sessions. */
export function forgetSessionViews(sessionIds: readonly string[]) {
  const map = views.get();
  if (!sessionIds.some((id) => id in map)) return;
  const next = { ...map };
  for (const id of sessionIds) delete next[id];
  views.set(next);
}
