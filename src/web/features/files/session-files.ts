/** `sessionFiles`: the files that a conversation names, for the quick-open list. */
import type {
  ArtifactEntry,
  MarkdownNode,
  SessionData,
  TimelineItem,
} from "../../../protocol/ws-ui.ts";
import {
  type FileTarget,
  fileKey,
  parseFileLinkHref,
  parseLineRange,
} from "../../../shared/file-links.ts";
import { ANY_FILE, changedPaths } from "../../data/files/file-changes.ts";
import { parseArtifactHref } from "../../views/markdown/artifact-links.ts";

/** The directory of a session, in full and as the UI shows it (`~/work`). */
export type SessionDir = Pick<SessionData, "cwd" | "displayCwd">;

/** The path relative to the session's directory, however a link, a tool, or a folder names it. */
export function inWorkspace(path: string, { cwd, displayCwd }: SessionDir): string {
  const plain = path.replace(/^file:\/\/[^/]*/i, "").replace(/(.)\/$/, "$1");
  for (const root of [cwd, displayCwd]) {
    if (plain === root) return "";
    if (plain.startsWith(`${root}/`)) return plain.slice(root.length + 1);
  }
  return plain === "." ? "" : plain.replace(/^(?:\.\/)+/, "");
}

/**
 * The same text for every way to name one file, so that it is listed once. A teammate's paths
 * start from its own directory, so they stay as written.
 */
export function fileId(target: FileTarget, dir: SessionDir): string {
  const path = target.sessionId || target.artifactId ? target.path : inWorkspace(target.path, dir);
  return `${target.sessionId ?? ""}\0${fileKey({ ...target, path })}`;
}

export interface SessionFile {
  id: string;
  /** Opens the file, without lines. */
  target: FileTarget;
  /** The agent wrote it with a tool that reports its changes. */
  written: boolean;
  /** The `@name` of the teammate whose file it is. */
  owner?: string;
  /** Where the replies point in it, without repeats, the latest last. */
  places: FileTarget[];
  /** The latest timeline item that names it. */
  itemId: string;
}

/**
 * The files that the agent wrote, and those that replies link to, show an excerpt of, or show as a
 * submitted file, the latest first. `findArtifact` returns an artifact when the viewer can show it.
 */
export function sessionFiles(
  session: Pick<SessionData, "id" | "items"> & SessionDir,
  findArtifact: (sessionId: string, id: string) => ArtifactEntry | undefined,
): SessionFile[] {
  const files = new Map<string, SessionFile>();

  const add = (place: FileTarget, itemId: string, owner?: string): SessionFile => {
    const { path, sessionId, artifactId, rev, diff, startLine } = place;
    const id = fileId(place, session);
    const file: SessionFile = files.get(id) ?? {
      id,
      target: { path, sessionId, artifactId, rev, diff },
      written: false,
      owner,
      places: [],
      itemId,
    };
    file.itemId = itemId;
    if (startLine !== undefined)
      file.places = [...file.places.filter((p) => rangeOf(p) !== rangeOf(place)), place];
    // Again at the end, since the map keeps the order of first insertion.
    files.delete(id);
    files.set(id, file);
    return file;
  };

  for (const item of session.items) {
    if (item.kind === "tool_call") {
      // The path of a deleted or moved file opens nothing.
      if (item.toolCall.kind === "delete" || item.toolCall.kind === "move") continue;
      for (const path of changedPaths(item.toolCall))
        if (path !== ANY_FILE) add({ path }, item.id).written = true;
    } else if (item.kind === "agent_message") {
      const { from } = item;
      const teammate = from && from.sessionId !== session.id ? from : undefined;
      const visit = (node: MarkdownNode) => {
        const target = targetOf(node, (id) => findArtifact(teammate?.sessionId ?? session.id, id));
        // A path with a slash at the end is a folder.
        if (target && !target.path.endsWith("/"))
          add(
            teammate ? { ...target, sessionId: teammate.sessionId } : target,
            item.id,
            teammate?.name,
          );
        node.children?.forEach(visit);
      };
      for (const block of item.blocks ?? []) visit(block.tree);
    }
  }
  return [...files.values()].reverse();
}

/** The file that a link, an excerpt, or a submitted file of a reply opens. */
function targetOf(
  { tagName, properties = {} }: MarkdownNode,
  findArtifact: (id: string) => ArtifactEntry | undefined,
): FileTarget | null {
  const text = (name: string) => {
    const value = properties[name];
    return typeof value === "string" ? value.trim() || undefined : undefined;
  };
  if (tagName === "Excerpt") {
    const path = text("path");
    if (!path) return null;
    const diff = text("diff");
    const rev = diff ? undefined : text("rev");
    return { path, ...parseLineRange(text("highlight") ?? text("lines")), rev, diff };
  }
  if (tagName !== "a" && tagName !== "img") return null;
  const href = text(tagName === "a" ? "href" : "src");
  const artifactId = parseArtifactHref(href);
  if (artifactId) {
    const name = findArtifact(artifactId)?.file?.name;
    return name ? { path: name, artifactId } : null;
  }
  return tagName === "a" ? parseFileLinkHref(href) : null;
}

/**
 * The ids of the items to go to for `itemId`, the best first, all of its turn: a folded step does
 * not show, and tool calls in a row show under the id of the first.
 */
export function itemsToShow(items: readonly TimelineItem[], itemId: string): string[] {
  const at = items.findIndex((item) => item.id === itemId);
  if (at < 0) return [];
  const start = items.slice(0, at + 1).findLastIndex((item) => item.kind === "user_message");
  const next = items.findIndex((item, i) => i > at && item.kind === "user_message");
  const before = items.slice(Math.max(start, 0), at).reverse();
  const other = before.findIndex((item) => item.kind !== "tool_call");
  const run = items[at].kind !== "tool_call" ? 0 : other < 0 ? before.length : other;
  const after = items.slice(at + 1, next < 0 ? undefined : next);
  return [items[at], ...before.slice(0, run), ...after, ...before.slice(run)].map(({ id }) => id);
}

/** The lines of a place as text; undefined without lines. */
export function rangeOf({ startLine, endLine }: FileTarget): string | undefined {
  if (startLine === undefined) return undefined;
  return endLine === undefined || endLine === startLine
    ? `L${startLine}`
    : `L${startLine}–${endLine}`;
}
