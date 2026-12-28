/** Fetches of a session's host files and file artifacts from the server. */
import type { FileViewResponse } from "../../../protocol/rest-api.ts";

/**
 * Fetch the view of a host file, or of its lines `startLine`-`endLine`, as it is on disk, at the
 * git revision `rev`, or as its changes for `diff`; throws with the server's message on failure.
 */
export async function fetchSessionFile(
  sessionId: string,
  filePath: string,
  query?: { startLine?: number; endLine?: number; rev?: string; diff?: string },
  signal?: AbortSignal,
): Promise<FileViewResponse> {
  const params = new URLSearchParams({ path: filePath });
  if (query?.startLine !== undefined) params.set("start", String(query.startLine));
  if (query?.endLine !== undefined) params.set("end", String(query.endLine));
  if (query?.rev) params.set("rev", query.rev);
  if (query?.diff) params.set("diff", query.diff);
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
