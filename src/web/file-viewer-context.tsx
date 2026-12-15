/** Context and fetch helpers for opening host files, excerpts, and syntax-highlighted diffs. */
import { createContext, useContext } from "react";
import type { FileViewResponse, HighlightedDiffResponse } from "../protocol/rest-api.ts";
import type { FileTarget } from "./file-links.ts";

export { type FileTarget, parseFileLinkHref, parseLineRange } from "./file-links.ts";

/** `history: false` shows a place without adding a back or forward entry, as walkthrough steps do. */
export interface OpenFileOptions {
  history?: boolean;
}

export interface FileViewerContextValue {
  sessionId: string;
  openFile: (target: FileTarget, options?: OpenFileOptions) => void;
  fetchFile: (
    filePath: string,
    range?: { startLine?: number; endLine?: number },
    signal?: AbortSignal,
  ) => Promise<FileViewResponse>;
  fetchDiff: (
    req: { path: string; oldText?: string | null; newText: string },
    signal?: AbortSignal,
  ) => Promise<HighlightedDiffResponse>;
}

export const FileViewerContext = createContext<FileViewerContextValue | null>(null);

export function useFileViewer(): FileViewerContextValue | null {
  return useContext(FileViewerContext);
}

/** The URL serving a workspace file's bytes, as an image or media source. */
export function sessionFileUrl(sessionId: string, filePath: string): string {
  return `/api/sessions/${encodeURIComponent(sessionId)}/file/raw?path=${encodeURIComponent(filePath)}`;
}

const diffCache = new Map<string, HighlightedDiffResponse>();
const MAX_DIFF_CACHE = 80;

function diffCacheKey(
  sessionId: string,
  path: string,
  oldText: string | null | undefined,
  newText: string,
): string {
  return `${sessionId}\0${path}\0${oldText?.length ?? -1}:${oldText?.slice(0, 64) ?? ""}\0${newText.length}:${newText.slice(0, 64)}:${newText.slice(-64)}`;
}

export async function fetchSessionFile(
  sessionId: string,
  filePath: string,
  range?: { startLine?: number; endLine?: number },
  signal?: AbortSignal,
): Promise<FileViewResponse> {
  const params = new URLSearchParams({ path: filePath });
  if (range?.startLine !== undefined) params.set("start", String(range.startLine));
  if (range?.endLine !== undefined) params.set("end", String(range.endLine));
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/file?${params}`, {
    headers: { "X-Botdepot-UI": "1" },
    signal,
  });
  const data = (await res.json()) as FileViewResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Failed to load file (${res.status})`);
  }
  return data;
}

/** Fetch the view of a file artifact's stored copy; throws with the server's message on failure. */
export async function fetchArtifactView(
  sessionId: string,
  artifactId: string,
  signal?: AbortSignal,
): Promise<FileViewResponse> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/view`,
    { headers: { "X-Botdepot-UI": "1" }, signal },
  );
  const data = (await res.json()) as FileViewResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || `Failed to load artifact (${res.status})`);
  return data;
}

export async function fetchSessionDiff(
  sessionId: string,
  req: { path: string; oldText?: string | null; newText: string },
  signal?: AbortSignal,
): Promise<HighlightedDiffResponse> {
  const key = diffCacheKey(sessionId, req.path, req.oldText, req.newText);
  const cached = diffCache.get(key);
  if (cached) return cached;

  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/diff`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Botdepot-UI": "1",
    },
    body: JSON.stringify(req),
    signal,
  });
  const data = (await res.json()) as HighlightedDiffResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Failed to highlight diff (${res.status})`);
  }
  if (diffCache.size >= MAX_DIFF_CACHE) {
    const first = diffCache.keys().next().value;
    if (first !== undefined) diffCache.delete(first);
  }
  diffCache.set(key, data);
  return data;
}
