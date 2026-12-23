/** Where a session's files are stored, and its artifacts and attachments as files; `session-log.ts` writes its log. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ArtifactEntry } from "../../protocol/ws-ui.ts";
import { sessionsDir } from "../../shared/paths.ts";

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function sessionDir(sessionId: string): string {
  return path.join(sessionsDir(), safeSegment(sessionId));
}

export function sessionLogPath(sessionId: string): string {
  return path.join(sessionDir(sessionId), "session.jsonl");
}

export function artifactsDir(sessionId: string): string {
  return path.join(sessionDir(sessionId), "artifacts");
}

export function deleteSessionData(sessionId: string): void {
  rmSync(sessionDir(sessionId), { recursive: true, force: true });
}

/** Persist an artifact entry as `artifacts/<id>.json`. */
export function writeArtifact(sessionId: string, artifact: ArtifactEntry): void {
  const dir = artifactsDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, `${safeSegment(artifact.id)}.json`), JSON.stringify(artifact), {
    mode: 0o600,
  });
}

function artifactDataPath(sessionId: string, id: string): string {
  return path.join(artifactsDir(sessionId), `${safeSegment(id)}.data`);
}

/** Persist the stored copy of a file artifact as `artifacts/<id>.data`. */
export function writeArtifactData(sessionId: string, id: string, data: Uint8Array): void {
  mkdirSync(artifactsDir(sessionId), { recursive: true, mode: 0o700 });
  writeFileSync(artifactDataPath(sessionId, id), data, { mode: 0o600 });
}

/** The stored copy of a file artifact, or `null` when it has none. */
export function readArtifactData(sessionId: string, id: string): Buffer | null {
  const file = artifactDataPath(sessionId, id);
  return existsSync(file) ? readFileSync(file) : null;
}

/** Remove the artifact `id`: its entry and any stored copy. */
export function removeArtifact(sessionId: string, id: string): void {
  rmSync(path.join(artifactsDir(sessionId), `${safeSegment(id)}.json`), { force: true });
  removeArtifactData(sessionId, id);
}

/** Remove a stored copy. */
function removeArtifactData(sessionId: string, id: string): void {
  rmSync(artifactDataPath(sessionId, id), { force: true });
}

/** The session's artifacts, without unreadable ones. */
export function loadSessionArtifacts(sessionId: string): ArtifactEntry[] {
  const dir = artifactsDir(sessionId);
  if (!existsSync(dir)) return [];
  const artifacts: ArtifactEntry[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      artifacts.push(JSON.parse(readFileSync(path.join(dir, name), "utf8")) as ArtifactEntry);
    } catch {
      // Skip unreadable artifact files.
    }
  }
  return artifacts;
}

const ATTACHMENT_EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "text/plain": "txt",
  "text/markdown": "md",
  "application/pdf": "pdf",
};
const ATTACHMENT_MIME_BY_EXT: Record<string, string> = Object.fromEntries(
  Object.entries(ATTACHMENT_EXT_BY_MIME).map(([mime, ext]) => [ext, mime]),
);
const ATTACHMENT_ID_RE = /^[0-9a-f-]+\.(png|jpg|webp|gif|txt|md|pdf)$/;

/** File extension for an attachment MIME type, or `undefined` when unsupported. */
export function attachmentExtension(mimeType: string): string | undefined {
  return ATTACHMENT_EXT_BY_MIME[mimeType];
}

/** MIME type for a validated attachment filename (`<uuid>.<ext>`), or `undefined` if invalid. */
export function attachmentMimeType(id: string): string | undefined {
  const match = ATTACHMENT_ID_RE.exec(id);
  return match ? ATTACHMENT_MIME_BY_EXT[match[1]] : undefined;
}

function attachmentsDir(sessionId: string): string {
  return path.join(sessionDir(sessionId), "attachments");
}

/** Where the attachment `id` is stored; `id` must be a validated attachment filename. */
export function attachmentPath(sessionId: string, id: string): string {
  return path.join(attachmentsDir(sessionId), id);
}

/** Persist raw bytes for an attachment under `sessions/<sessionId>/attachments/<id>`. */
export function writeAttachment(sessionId: string, id: string, data: Uint8Array): void {
  if (!ATTACHMENT_ID_RE.test(id)) throw new Error(`Invalid attachment id: ${id}`);
  const dir = attachmentsDir(sessionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, id), data, { mode: 0o600 });
}

/** Load raw bytes for an attachment, or `null` when invalid or missing. */
export function readAttachment(sessionId: string, id: string): Buffer | null {
  if (!ATTACHMENT_ID_RE.test(id)) return null;
  const file = path.join(attachmentsDir(sessionId), id);
  if (!existsSync(file)) return null;
  return readFileSync(file);
}

/** Copy one attachment file between session directories when copying a session. */
export function copyAttachment(sourceSessionId: string, targetSessionId: string, id: string): void {
  const data = readAttachment(sourceSessionId, id);
  if (data) writeAttachment(targetSessionId, id, data);
}
