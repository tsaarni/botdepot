/** The `/api/sessions/:sessionId/...` routes: attachments, files, artifacts, earlier conversations, and export. */
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { ArtifactEntry, ArtifactFile } from "../../protocol/ws-ui.ts";
import type { SessionFileProvider } from "../base/host-rpc.ts";
import {
  attachmentExtension,
  attachmentMimeType,
  readArtifactData,
  readAttachment,
  writeAttachment,
} from "../base/session-files.ts";
import { dataReader } from "../documents/chart-data.ts";
import {
  loadArtifactFileView,
  loadSessionFileView,
  loadSessionRawFile,
} from "../documents/files.ts";
import { computeHighlightedDiff } from "../documents/highlight.ts";
import type { Session } from "../sessions/session.ts";
import { exportDownload, exportSession } from "../sessions/session-export.ts";
import type { SessionHub } from "../sessions/session-hub.ts";
import type { Route } from "./request-checks.ts";
import { parsePositiveInt, readBinaryBody, readJsonBody } from "./requests.ts";
import {
  artifactDataHeaders,
  fileHeaders,
  IMMUTABLE_CACHE,
  rawFileHeaders,
  sendFile,
  sendFsError,
  sendJson,
} from "./responses.ts";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export function sessionRoutes(hub: SessionHub): Route[] {
  /** Session `sessionId`, or undefined after answering 404. */
  const sessionOr404 = (res: ServerResponse, sessionId: string): Session | undefined => {
    const session = hub.get(sessionId);
    if (!session) sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
    return session;
  };

  /**
   * The `path` query parameter and the session's file provider, or undefined after answering 404
   * (unknown session), 400 (no path), or 503 (host not connected).
   */
  const sessionFileOr4xx = (
    res: ServerResponse,
    sessionId: string,
    url: URL,
  ): { path: string; provider: SessionFileProvider } | undefined => {
    const session = sessionOr404(res, sessionId);
    if (!session) return undefined;
    const filePath = url.searchParams.get("path");
    if (!filePath) {
      sendJson(res, 400, { error: 'Missing required "path" query parameter.' });
      return undefined;
    }
    const provider = session.getFileProvider();
    if (!provider) {
      sendJson(res, 503, { error: "Session host is not connected — file unavailable." });
      return undefined;
    }
    return { path: filePath, provider };
  };

  /** A file artifact with its stored bytes, or undefined after answering 404. */
  const storedArtifactOr404 = (
    res: ServerResponse,
    sessionId: string,
    id: string,
  ): { entry: ArtifactEntry; file: ArtifactFile; data: Buffer } | undefined => {
    const entry = hub.get(sessionId)?.artifacts.get(id);
    const data = entry?.file ? readArtifactData(sessionId, id) : null;
    if (!entry?.file || !data) {
      sendJson(res, 404, { error: "Artifact not found" });
      return undefined;
    }
    return { entry, file: entry.file, data };
  };

  return [
    {
      method: "POST",
      pattern: /^\/api\/sessions\/([^/]+)\/attachments$/,
      access: "ui",
      handle: async (req, res, [sessionId]) => {
        const session = sessionOr404(res, sessionId);
        if (!session) return;
        const mimeType =
          (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
        const accepted = session.info().features?.acceptedAttachmentTypes ?? [];
        const ext = attachmentExtension(mimeType);
        if (!ext || !accepted.includes(mimeType)) {
          sendJson(res, 415, { error: `Unsupported attachment type: ${mimeType || "unknown"}` });
          return;
        }
        const body = await readBinaryBody(req, MAX_ATTACHMENT_BYTES);
        if (body === "too_large") {
          sendJson(res, 413, { error: "Attachment exceeds 10 MB limit." });
          return;
        }
        if (body.length === 0) {
          sendJson(res, 400, { error: "Empty attachment." });
          return;
        }
        const id = `${randomUUID()}.${ext}`;
        const rawName = req.headers["x-filename"];
        let name = `attachment.${ext}`;
        if (typeof rawName === "string" && rawName.trim()) {
          try {
            name = path.basename(decodeURIComponent(rawName)).slice(0, 120) || name;
          } catch {
            name = path.basename(rawName).slice(0, 120) || name;
          }
        }
        writeAttachment(sessionId, id, body);
        sendJson(res, 201, { id, mimeType, name, size: body.length });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/attachments\/([^/]+)$/,
      access: "raw",
      handle: (req, res, [sessionId, attachmentId]) => {
        const mimeType = attachmentMimeType(attachmentId);
        const data = mimeType ? readAttachment(sessionId, attachmentId) : null;
        if (!mimeType || !data) {
          sendJson(res, 404, { error: "Attachment not found" });
          return;
        }
        sendFile(req, res, fileHeaders({ contentType: mimeType, cache: IMMUTABLE_CACHE }), data);
      },
    },
    // GET /api/sessions/:sessionId/file/raw?path=...&rev=...
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/file\/raw$/,
      access: "raw",
      handle: async (req, res, [sessionId], url) => {
        const file = sessionFileOr4xx(res, sessionId, url);
        if (!file) return;
        try {
          const rev = url.searchParams.get("rev") || undefined;
          const raw = await loadSessionRawFile(file.provider, file.path, rev);
          sendFile(req, res, rawFileHeaders(raw), raw.data);
        } catch (err) {
          sendFsError(res, err);
        }
      },
    },
    // GET /api/sessions/:sessionId/file?path=...&start=...&end=...&rev=...&diff=...
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/file$/,
      access: "ui",
      handle: async (_req, res, [sessionId], url) => {
        const file = sessionFileOr4xx(res, sessionId, url);
        if (!file) return;
        const startLine = parsePositiveInt(url.searchParams.get("start"));
        const endLine = parsePositiveInt(url.searchParams.get("end"));
        try {
          const rev = url.searchParams.get("rev") || undefined;
          const diff = url.searchParams.get("diff") || undefined;
          const view = await loadSessionFileView(sessionId, file.provider, {
            path: file.path,
            startLine,
            endLine,
            ...(rev ? { rev } : {}),
            ...(diff ? { diff } : {}),
          });
          sendJson(res, 200, view);
        } catch (err) {
          sendFsError(res, err);
        }
      },
    },
    {
      method: "POST",
      pattern: /^\/api\/sessions\/([^/]+)\/diff$/,
      access: "ui",
      handle: async (req, res, [sessionId]) => {
        if (!sessionOr404(res, sessionId)) return;
        const body = (await readJsonBody(req)) as {
          path?: unknown;
          oldText?: unknown;
          newText?: unknown;
        } | null;
        if (!body || typeof body.path !== "string" || typeof body.newText !== "string") {
          sendJson(res, 400, {
            error: 'Request body must be JSON with string fields "path" and "newText".',
          });
          return;
        }
        const oldText =
          typeof body.oldText === "string" || body.oldText === null ? body.oldText : undefined;
        const result = await computeHighlightedDiff(body.path, oldText, body.newText);
        sendJson(res, 200, result);
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/artifacts\/([^/]+)\/data$/,
      access: "raw",
      handle: (req, res, [sessionId, id]) => {
        const stored = storedArtifactOr404(res, sessionId, id);
        if (stored)
          sendFile(req, res, artifactDataHeaders(stored.entry.kind, stored.file), stored.data);
      },
    },
    // GET /api/sessions/:sessionId/artifacts/:id/view?start=...&end=...
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/artifacts\/([^/]+)\/view$/,
      access: "ui",
      handle: async (_req, res, [sessionId, id], url) => {
        const stored = storedArtifactOr404(res, sessionId, id);
        if (!stored) return;
        const rawUrl = `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(id)}/data?rev=${stored.entry.rev}`;
        const view = await loadArtifactFileView(
          stored.file,
          stored.data,
          rawUrl,
          {
            startLine: parsePositiveInt(url.searchParams.get("start")),
            endLine: parsePositiveInt(url.searchParams.get("end")),
          },
          dataReader({ sessionId }),
        );
        sendJson(res, 200, view);
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/conversations$/,
      access: "ui",
      handle: (_req, res, [sessionId]) => {
        const session = sessionOr404(res, sessionId);
        if (session) sendJson(res, 200, session.listEarlierConversations());
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/conversations\/([^/]+)$/,
      access: "ui",
      handle: async (_req, res, [sessionId, conversationId]) => {
        const session = sessionOr404(res, sessionId);
        if (!session) return;
        const items = await session.readEarlierConversation(conversationId);
        if (items) sendJson(res, 200, { items });
        else sendJson(res, 404, { error: `Unknown conversation: ${conversationId}` });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/export$/,
      access: "raw",
      handle: async (req, res, [sessionId], url) => {
        const session = sessionOr404(res, sessionId);
        if (!session) return;
        const themeParam = url.searchParams.get("theme") === "dark" ? "dark" : "light";
        const diagramFormat = url.searchParams.get("diagramFormat") === "png" ? "png" : "svg";
        const includeSteps = url.searchParams.get("steps") === "1";
        try {
          const exported = exportDownload(
            await exportSession(hub.exportSource(session), {
              theme: themeParam,
              diagramFormat,
              includeSteps,
            }),
          );
          const headers = fileHeaders({
            contentType: exported.contentType,
            cache: "no-store",
            disposition: "attachment",
            fileName: exported.filename,
          });
          sendFile(req, res, headers, exported.data);
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : "Failed to export session",
          });
        }
      },
    },
  ];
}
