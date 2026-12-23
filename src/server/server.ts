/** Multiplexed local server handling `/ws/agent`, `/ws/ui`, and `/api/*` (REST + MCP). */

import { randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { type WebSocket, WebSocketServer } from "ws";
import {
  ANIMATION_FRAME_URL,
  type DirListResponse,
  type SettingsResponse,
} from "../protocol/rest-api.ts";
import type {
  AttachedResponse,
  AttachRequest,
  ClientOs,
  ReadyNotification,
  ResumedResponse,
  ResumeRequest,
} from "../protocol/ws-agent.ts";
import type {
  ArtifactEntry,
  ArtifactFile,
  ArtifactKind,
  ConnectInfo,
  LaunchAgent,
  ServerToUiMessage,
  UiToServerMessage,
} from "../protocol/ws-ui.ts";
import { HostFsError, tildePath } from "../shared/host-fs.ts";
import { configDir, stateDir } from "../shared/paths.ts";
import { isStopped } from "../shared/session-status.ts";
import {
  type AgentCommand,
  builtinAgents,
  resolveAgentCommands,
  resolveLaunchEnv,
} from "./agent-commands.ts";
import { AgentPreferences } from "./agent-preferences.ts";
import { animationFramePage } from "./animation-frame.ts";
import { loadArchivedSessions } from "./archived-sessions.ts";
import { BrowserLogin } from "./browser-login.ts";
import { dataReader } from "./chart-data.ts";
import { type AppConfig, defaultConfig, loadConfig } from "./config.ts";
import { copyTitle } from "./copy-title.ts";
import {
  loadArtifactFileView,
  loadSessionFileView,
  loadSessionRawFile,
  type RawFilePayload,
} from "./files.ts";
import { sessionGuestCallbacks } from "./guest-callbacks.ts";
import { Guests } from "./guests.ts";
import type { ManualRuntimeContext } from "./guides.ts";
import { computeHighlightedDiff } from "./highlight.ts";
import { resolveHomePath } from "./home-path.ts";
import { HostRpcClient, type SessionFileProvider } from "./host-rpc.ts";
import { writeHostFiles } from "./host-write.ts";
import { isLoopbackHost, stripHostBrackets } from "./listen.ts";
import { loginUrls } from "./listener.ts";
import { handleMcpHttpRequest } from "./mcp.ts";
import { agentInstructions } from "./prompts.ts";
import { Session, type SessionInit } from "./session.ts";
import {
  exportDownload,
  exportSession,
  type SessionExport,
  type SessionExportSource,
} from "./session-export.ts";
import { newSessionId } from "./session-id.ts";
import { sessionName } from "./session-name.ts";
import { readSettings, writeSettings } from "./settings-file.ts";
import { SHIPPED_SKILLS } from "./skills.ts";
import {
  appendSessionLog,
  attachmentExtension,
  attachmentMimeType,
  copyAttachment,
  deleteSessionData,
  readArtifactData,
  readAttachment,
  replaySessionLog,
  sessionLogPath,
  writeArtifact,
  writeArtifactData,
  writeAttachment,
} from "./store.ts";
import {
  BOTDEPOT_MCP_SERVER,
  BOTDEPOT_TOOLS,
  describeTools,
  executeTool,
  type ToolContext,
  type ToolResult,
} from "./tools.ts";

/**
 * A session API route. Agents with the bearer token may call every route; browsers only when
 * `allowed` accepts the request.
 */
interface SessionApiRoute {
  method: "GET" | "POST";
  pattern: RegExp;
  allowed: (req: IncomingMessage, listenHost: string) => boolean;
  /** `params` are the pattern's groups, URI-decoded. */
  handle: (
    req: IncomingMessage,
    res: ServerResponse,
    params: string[],
    url: URL,
  ) => Promise<void> | void;
}

interface UiClientState {
  subscribedSessionId: string | null;
}

/** The server host's OS, as `botdepot attach` reports a client's. */
function serverOs(): ClientOs | undefined {
  if (process.platform === "darwin") return "macos";
  if (process.platform === "linux") return "linux";
  return undefined;
}

function resolveCliEntry(): string {
  const siblingCli = path.join(import.meta.dirname, "cli.js");
  if (existsSync(siblingCli)) return siblingCli;
  const projectRoot = path.resolve(import.meta.dirname, "../..");
  const builtCli = path.join(projectRoot, "dist", "cli.js");
  return existsSync(builtCli) ? builtCli : path.join(projectRoot, "src", "cli", "index.ts");
}

export class Server {
  private readonly token: string;
  private readonly login: BrowserLogin;
  private connectInfo?: ConnectInfo;
  /** The config the server started with; listener and auth changes apply only on restart. */
  private readonly startConfig: AppConfig;
  private config: AppConfig;
  private launchAgents: AgentCommand[];
  private baseUrl = "https://127.0.0.1:5173";
  private listenHost = "127.0.0.1";
  private readonly sessions = new Map<string, Session>();
  private readonly guests: Guests;
  private readonly agentPreferences = new AgentPreferences();
  private readonly uiClients = new Map<WebSocket, UiClientState>();
  private readonly agentWss = new WebSocketServer({ noServer: true });
  private readonly hostWss = new WebSocketServer({ noServer: true });
  private readonly uiWss = new WebSocketServer({ noServer: true });

  constructor(token: string, config: AppConfig = defaultConfig) {
    this.token = token;
    this.login = new BrowserLogin(token);
    this.login.setListener(this.baseUrl, [this.baseUrl]);
    this.startConfig = config;
    this.config = config;
    this.launchAgents = resolveAgentCommands(config.agents);
    this.guests = new Guests(
      sessionGuestCallbacks(this.sessions, (sessionId, artifact) =>
        this.broadcast({ type: "artifact.upsert", sessionId, artifact }),
      ),
      { limits: () => this.config.teamChat.limits },
    );

    // Load oldest first so the original session keeps its name if two logs collide on disk.
    const archived = loadArchivedSessions().sort((a, b) => a.data.createdAt - b.data.createdAt);
    for (const data of archived) {
      const unique = this.guests.uniqueTitle(data.data.id, data.data.title);
      if (unique !== data.data.title) {
        data.data.title = unique;
        data.data.name = sessionName(unique);
      }
      const session = Session.fromArchived(data, (msg) => this.broadcast(msg), this.guests);
      this.sessions.set(session.id, session);
    }
    this.guests.hydrate(archived.map((a) => ({ id: a.data.id, guests: a.guests })));

    this.agentWss.on("connection", (ws, req) => this.handleAgentConnection(ws, req));
    this.hostWss.on("connection", (ws, req) => this.handleHostConnection(ws, req));
  }

  /**
   * Sets the URL the server is reached at, whose port and scheme also name the login cookie, and
   * the attach info that browsers show. The login page shows the same login URLs as the startup log.
   */
  setListener(url: string, info: ConnectInfo): void {
    this.baseUrl = url.replace(/\/$/, "");
    this.connectInfo = info;
    this.login.setListener(this.baseUrl, loginUrls(this.baseUrl, info));
    for (const ws of this.uiClients.keys()) this.send(ws, this.serverInfo());
  }

  setListenHost(host: string): void {
    this.listenHost = stripHostBrackets(host).toLowerCase();
  }

  /** `launch` is sent only while `launch.enabled`, which applies to every browser alike. */
  private serverInfo(): ServerToUiMessage {
    const launchAgents: LaunchAgent[] = this.launchAgents.map((a) => ({
      id: a.id,
      name: a.name,
      command: a.command,
      args: a.args,
      attachEnv: this.config.agents[a.id]?.env ? {} : { ...builtinAgents[a.id]?.env },
    }));
    return {
      type: "server.info",
      connectInfo: this.connectInfo,
      ui: this.config.ui,
      userName: userName(),
      ...(this.config.launch.enabled
        ? { launch: { agents: launchAgents, hostname: os.hostname() } }
        : {}),
    };
  }

  /** Use a config saved from the settings page: the UI settings apply at once, agents, instructions, and tools to new sessions. */
  private applyConfig(config: AppConfig): void {
    this.launchAgents = resolveAgentCommands(config.agents);
    this.config = config;
    for (const ws of this.uiClients.keys()) this.send(ws, this.serverInfo());
  }

  private settingsResponse(file: string): SettingsResponse {
    const saved = loadConfig();
    return {
      settings: readSettings(file),
      builtinAgents: Object.entries(builtinAgents).map(([id, agent]) => ({ id, ...agent })),
      displayPath: tildePath(file, os.homedir()),
      builtinInstructions: { mcp: agentInstructions("mcp"), cli: agentInstructions("cli") },
      restartNeeded:
        JSON.stringify([saved.listen, saved.auth]) !==
        JSON.stringify([this.startConfig.listen, this.startConfig.auth]),
    };
  }

  /** Intercept `/api/*` HTTP requests; return false for everything else so Vite or static serves it. */
  async handleApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const listenHost = this.listenHost;
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    if (!url.pathname.startsWith("/api/")) return false;

    const method = (req.method ?? "GET").toUpperCase();

    if (await this.handleAgentApiRoutes(req, res, url, method)) {
      return true;
    }

    // A bearer client sends the token itself, so it skips the browser checks, which guard the
    // login cookie that a browser sends on its own.
    const authedAgent = this.hasValidBearer(req);
    if (!authedAgent && !isAllowedHostFor(req, listenHost)) {
      sendJson(res, 403, { error: "Forbidden host" });
      return true;
    }
    if (!authedAgent && !this.login.isLoggedIn(req)) {
      sendJson(res, 401, { error: "Not logged in" });
      return true;
    }

    for (const route of this.sessionApiRoutes) {
      const match = route.method === method ? route.pattern.exec(url.pathname) : null;
      if (!match) continue;
      if (!authedAgent && !route.allowed(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const params = decodeParams(res, match.slice(1));
      if (params) await route.handle(req, res, params, url);
      return true;
    }

    if (url.pathname === ANIMATION_FRAME_URL && method === "GET") {
      if (!authedAgent && !isAllowedRawBrowserRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const page = { mimeType: "text/html", inlineAllowed: true, fileName: "animation.html" };
      sendFile(res, rawFileHeaders(page), animationFramePage());
      return true;
    }

    if (url.pathname === "/api/dirs" && method === "GET") {
      if (
        !this.config.launch.enabled ||
        (!authedAgent && !isAllowedUiJsonRequest(req, listenHost))
      ) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const raw = url.searchParams.get("path") ?? "";
      const dir = resolveHomePath(raw);
      if (!dir) {
        sendJson(res, 400, { error: "Path must be absolute or start with ~/." });
        return true;
      }
      sendJson(res, 200, { path: raw, names: listSubdirectories(dir) } satisfies DirListResponse);
      return true;
    }

    if (url.pathname === "/api/settings" && (method === "GET" || method === "PUT")) {
      if (!authedAgent && !isAllowedUiJsonRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const file = path.join(configDir(), "config.yaml");
      try {
        if (method === "PUT") {
          writeSettings(file, await readJsonBody(req));
          this.applyConfig(loadConfig());
        }
        sendJson(res, 200, this.settingsResponse(file));
      } catch (err) {
        sendJson(res, method === "PUT" ? 400 : 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    sendJson(res, 404, { error: `Not found: ${method} ${url.pathname}` });
    return true;
  }

  /**
   * Gates a non-API request behind the browser login: answers a page load without the login
   * cookie with the login page, and the token link with the cookie and a redirect. Returns false
   * when the request should be served as usual. Call after `handleApi`.
   */
  handlePage(req: IncomingMessage, res: ServerResponse): boolean {
    if (!isAllowedHostFor(req, this.listenHost)) {
      res.statusCode = 403;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end("Forbidden host");
      return true;
    }
    return this.login.handlePage(req, res);
  }

  /** The `/api/sessions/:sessionId/...` routes; path parameters arrive URI-decoded. */
  private readonly sessionApiRoutes: readonly SessionApiRoute[] = [
    {
      method: "POST",
      pattern: /^\/api\/sessions\/([^/]+)\/attachments$/,
      allowed: isAllowedUiJsonRequest,
      handle: async (req, res, [sessionId]) => {
        const session = this.sessionOr404(res, sessionId);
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
      allowed: isAllowedRawBrowserRequest,
      handle: (_req, res, [sessionId, attachmentId]) => {
        const mimeType = attachmentMimeType(attachmentId);
        const data = mimeType ? readAttachment(sessionId, attachmentId) : null;
        if (!mimeType || !data) {
          sendJson(res, 404, { error: "Attachment not found" });
          return;
        }
        sendFile(res, fileHeaders({ contentType: mimeType, cache: IMMUTABLE_CACHE }), data);
      },
    },
    // GET /api/sessions/:sessionId/file/raw?path=...&rev=...
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/file\/raw$/,
      allowed: isAllowedRawBrowserRequest,
      handle: async (_req, res, [sessionId], url) => {
        const file = this.sessionFileOr4xx(res, sessionId, url);
        if (!file) return;
        try {
          const rev = url.searchParams.get("rev") || undefined;
          const raw = await loadSessionRawFile(file.provider, file.path, rev);
          sendFile(res, rawFileHeaders(raw), raw.data);
        } catch (err) {
          sendFsError(res, err);
        }
      },
    },
    // GET /api/sessions/:sessionId/file?path=...&start=...&end=...&rev=...&diff=...
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/file$/,
      allowed: isAllowedUiJsonRequest,
      handle: async (_req, res, [sessionId], url) => {
        const file = this.sessionFileOr4xx(res, sessionId, url);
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
      allowed: isAllowedUiJsonRequest,
      handle: async (req, res, [sessionId]) => {
        if (!this.sessionOr404(res, sessionId)) return;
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
      allowed: isAllowedRawBrowserRequest,
      handle: (_req, res, [sessionId, id]) => {
        const stored = this.storedArtifactOr404(res, sessionId, id);
        if (stored) sendFile(res, artifactDataHeaders(stored.entry.kind, stored.file), stored.data);
      },
    },
    // GET /api/sessions/:sessionId/artifacts/:id/view?start=...&end=...
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/artifacts\/([^/]+)\/view$/,
      allowed: isAllowedUiJsonRequest,
      handle: async (_req, res, [sessionId, id], url) => {
        const stored = this.storedArtifactOr404(res, sessionId, id);
        if (!stored) return;
        const rawUrl = `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(id)}/data?rev=${stored.entry.rev}`;
        const view = await loadArtifactFileView(
          stored.file.name,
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
      allowed: isAllowedUiJsonRequest,
      handle: (_req, res, [sessionId]) => {
        const session = this.sessionOr404(res, sessionId);
        if (session) sendJson(res, 200, session.listEarlierConversations());
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/conversations\/([^/]+)$/,
      allowed: isAllowedUiJsonRequest,
      handle: async (_req, res, [sessionId, conversationId]) => {
        const session = this.sessionOr404(res, sessionId);
        if (!session) return;
        const items = await session.readEarlierConversation(conversationId);
        if (items) sendJson(res, 200, { items });
        else sendJson(res, 404, { error: `Unknown conversation: ${conversationId}` });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/sessions\/([^/]+)\/export$/,
      allowed: isAllowedRawBrowserRequest,
      handle: async (_req, res, [sessionId], url) => {
        const session = this.sessionOr404(res, sessionId);
        if (!session) return;
        const themeParam = url.searchParams.get("theme") === "dark" ? "dark" : "light";
        const diagramFormat = url.searchParams.get("diagramFormat") === "png" ? "png" : "svg";
        const includeSteps = url.searchParams.get("steps") === "1";
        try {
          const exported = exportDownload(
            await exportSession(this.exportSource(session), {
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
          sendFile(res, headers, exported.data);
        } catch (err) {
          sendJson(res, 500, {
            error: err instanceof Error ? err.message : "Failed to export session",
          });
        }
      },
    },
  ];

  /** Session `sessionId`, or undefined after answering 404. */
  private sessionOr404(res: ServerResponse, sessionId: string): Session | undefined {
    const session = this.sessions.get(sessionId);
    if (!session) sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
    return session;
  }

  /**
   * The `path` query parameter and the session's file provider, or undefined after answering 404
   * (unknown session), 400 (no path), or 503 (host not connected).
   */
  private sessionFileOr4xx(
    res: ServerResponse,
    sessionId: string,
    url: URL,
  ): { path: string; provider: SessionFileProvider } | undefined {
    const session = this.sessionOr404(res, sessionId);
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
  }

  /** A file artifact with its stored bytes, or undefined after answering 404. */
  private storedArtifactOr404(
    res: ServerResponse,
    sessionId: string,
    id: string,
  ): { entry: ArtifactEntry; file: ArtifactFile; data: Buffer } | undefined {
    const entry = this.sessions.get(sessionId)?.artifacts.get(id);
    const data = entry?.file ? readArtifactData(sessionId, id) : null;
    if (!entry?.file || !data) {
      sendJson(res, 404, { error: "Artifact not found" });
      return undefined;
    }
    return { entry, file: entry.file, data };
  }

  private async handleAgentApiRoutes(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    method: string,
  ): Promise<boolean> {
    if (url.pathname === "/api/mcp" && method === "POST") {
      if (!this.hasValidBearer(req)) {
        sendJson(res, 401, { error: "Unauthorized" });
        return true;
      }
      const body = await readJsonBody(req);
      const session = this.toolCallSession(req);
      session?.noteMcpContact();
      await handleMcpHttpRequest(this.buildToolContext(session), req, res, body);
      return true;
    }

    if (url.pathname === "/api/tools" && method === "GET") {
      if (!this.hasValidBearer(req)) {
        sendJson(res, 401, { error: "Unauthorized" });
        return true;
      }
      sendJson(res, 200, { tools: describeTools() });
      return true;
    }

    const toolMatch = /^\/api\/tools\/([^/]+)$/.exec(url.pathname);
    if (toolMatch && method === "POST") {
      if (!this.hasValidBearer(req)) {
        sendJson(res, 401, { error: "Unauthorized" });
        return true;
      }
      const [name] = decodeParams(res, [toolMatch[1]]) ?? [];
      if (name === undefined) return true;
      const parsedBody = await readJsonObjectBody(req);
      if (!parsedBody.ok) {
        sendJson(res, 400, { error: "Request body must be a JSON object." });
        return true;
      }
      const result = await executeTool(
        name,
        this.buildToolContext(this.toolCallSession(req)),
        parsedBody.value,
      );
      if (!result) {
        sendJson(res, 404, {
          error: `Unknown tool: ${name}`,
          tools: BOTDEPOT_TOOLS.map((t) => t.name),
        });
        return true;
      }
      sendJson(res, 200, result);
      return true;
    }

    return false;
  }

  /** Intercept `/ws/agent`, `/ws/host`, and `/ws/ui`; leave Vite HMR upgrades untouched. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const pathname = new URL(req.url ?? "/", "https://127.0.0.1").pathname;
    if (pathname === "/ws/agent") {
      if (!this.hasValidBearer(req)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return true;
      }
      this.agentWss.handleUpgrade(req, socket, head, (ws) => {
        this.agentWss.emit("connection", ws, req);
      });
      return true;
    }
    if (pathname === "/ws/host") {
      return this.upgradeHostSocket(req, socket, head, this.hasValidBearer(req));
    }
    if (pathname === "/ws/ui") {
      // A bearer client sends the token itself; the browser checks guard the cookie, which a
      // browser sends on its own.
      if (!this.hasValidBearer(req)) {
        if (
          !isAllowedHostFor(req, this.listenHost) ||
          !isAllowedOriginFor(req) ||
          !isAllowedSecFetchSite(req, false)
        ) {
          socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
          socket.destroy();
          return true;
        }
        if (!this.login.isLoggedIn(req)) {
          socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
          socket.destroy();
          return true;
        }
      }
      this.uiWss.handleUpgrade(req, socket, head, (ws) => {
        this.handleUiConnection(ws);
      });
      return true;
    }
    return false;
  }

  private upgradeHostSocket(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    authorized: boolean,
  ): boolean {
    if (!authorized) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return true;
    }
    const rawSessionId = req.headers["x-botdepot-session"];
    const sessionId = Array.isArray(rawSessionId) ? rawSessionId[0] : rawSessionId;
    if (!sessionId) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return true;
    }
    if (!this.sessions.has(sessionId)) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return true;
    }
    this.hostWss.handleUpgrade(req, socket, head, (ws) => {
      this.hostWss.emit("connection", ws, req);
    });
    return true;
  }

  close(): void {
    for (const session of this.sessions.values()) {
      session.close();
    }
    this.agentWss.close();
    this.hostWss.close();
    this.uiWss.close();
  }

  private buildMcpServers(
    sessionId: string,
    hostCommand?: string,
    hostCliEntry?: string,
  ): acp.McpServer[] {
    // Always route MCP through the stdio `botdepot mcp` bridge so the agent's own HTTP client
    // never needs to trust self-signed or custom server certificates.
    const command = hostCommand || process.execPath;
    const cliEntry = hostCliEntry || resolveCliEntry();
    const env: acp.EnvVariable[] = [{ name: "BOTDEPOT_SESSION_ID", value: sessionId }];
    if (process.env.BOTDEPOT_CONFIG_DIR) {
      env.push({ name: "BOTDEPOT_CONFIG_DIR", value: process.env.BOTDEPOT_CONFIG_DIR });
    }
    return [
      {
        name: BOTDEPOT_MCP_SERVER,
        command,
        args: [cliEntry, "mcp"],
        env,
      },
    ];
  }

  /**
   * Start agent `agentId` on the server host in `cwd` as a new session, and tell the asking
   * browser its id. The agent runs with the server's environment plus its `env`.
   */
  private launchSession(
    ws: WebSocket,
    msg: Extract<UiToServerMessage, { type: "session.launch" }>,
  ): void {
    const fail = this.launchFailure(ws, msg.requestId);
    if (!fail) return;
    const agent = this.launchAgents.find((a) => a.id === msg.agentId);
    if (!agent) {
      fail(`Unknown agent: ${msg.agentId}`);
      return;
    }
    const cwd = resolveHomePath(msg.cwd);
    if (!cwd) {
      fail("Enter an absolute directory or one that starts with ~/.");
      return;
    }
    if (!isDirectory(cwd)) {
      fail(`Not a directory: ${msg.cwd}`);
      return;
    }
    const sessionId = this.startLaunched(agent, cwd, newSessionId(this.sessions));
    this.send(ws, { type: "session.launched", requestId: msg.requestId, sessionId });
  }

  /**
   * Continue an ended session, or start a copy's first agent, on the server host. Only a
   * configured agent with exactly the session's command and arguments runs, so a command an
   * attached session recorded never runs on the server by itself.
   */
  private continueLaunched(
    ws: WebSocket,
    msg: Extract<UiToServerMessage, { type: "session.continue" }>,
  ): void {
    const fail = this.launchFailure(ws, msg.requestId);
    if (!fail) return;
    const previous = this.sessions.get(msg.sessionId);
    if (!previous) {
      fail(`No session ${msg.sessionId}`);
      return;
    }
    const status = previous.info().status;
    if (!isStopped(status)) {
      fail("The session still has an agent.");
      return;
    }
    const agent = this.launchAgents.find(
      (a) =>
        a.command === previous.command &&
        a.args.length === previous.args.length &&
        a.args.every((arg, i) => arg === previous.args[i]),
    );
    if (!agent) {
      fail(`No configured agent runs ${[previous.command, ...previous.args].join(" ")}`);
      return;
    }
    if (!isDirectory(previous.cwd)) {
      fail(`Not a directory on this host: ${previous.cwd}`);
      return;
    }
    const sessionId = this.startLaunched(agent, previous.cwd, previous.id, previous);
    this.send(ws, { type: "session.launched", requestId: msg.requestId, sessionId });
  }

  /**
   * A function that reports a failed launch to the asking browser, or undefined after reporting
   * that launching is turned off.
   */
  private launchFailure(ws: WebSocket, requestId: string): ((error: string) => void) | undefined {
    const fail = (error: string) => this.send(ws, { type: "launch.failed", requestId, error });
    if (this.config.launch.enabled) return fail;
    fail("Launching agents from the web UI is turned off (launch.enabled in Settings).");
    return undefined;
  }

  /**
   * Create session `init.id` and list it. A copy's first agent forks from the source session's
   * rewind point for where the copy ends, when the source has one.
   */
  private addSession(
    init: Omit<SessionInit, "config" | "agentPreferences" | "emit" | "guests" | "skills">,
  ): Session {
    const session = new Session({
      ...init,
      config: this.config,
      agentPreferences: this.agentPreferences,
      emit: (msg) => this.broadcast(msg),
      guests: this.guests,
      skills: SHIPPED_SKILLS,
    });
    const source =
      init.continueFrom && this.sessions.get(init.continueFrom.info().copiedFrom?.sessionId ?? "");
    if (source) session.refineForkSource(source);
    this.sessions.set(init.id, session);
    this.broadcast({ type: "session.info", session: session.info() });
    return session;
  }

  /** The session an agent's tool call names in its `x-botdepot-session` header, if it exists. */
  private toolCallSession(req: IncomingMessage): Session | undefined {
    const rawSessionId = req.headers["x-botdepot-session"];
    const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim() : "";
    return sessionId ? this.sessions.get(sessionId) : undefined;
  }

  /** Create a session for `agent` in `cwd`, list it, and run the agent; returns its id. */
  private startLaunched(
    agent: AgentCommand,
    cwd: string,
    sessionId: string,
    continueFrom?: Session,
  ): string {
    const session = this.addSession({
      id: sessionId,
      cwd,
      command: agent.command,
      args: agent.args,
      hostname: os.hostname(),
      os: serverOs(),
      homeDir: os.homedir(),
      getMcpServers: (id) => this.buildMcpServers(id),
      continueFrom,
    });
    void session.launch({
      command: agent.command,
      args: agent.args,
      cwd,
      env: { ...resolveLaunchEnv(agent, cwd), BOTDEPOT_SESSION_ID: sessionId },
    });
    return sessionId;
  }

  /** Build the tool execution context shared by `/api/mcp` and `/api/tools/:name`. */
  private buildToolContext(session?: Session): ToolContext {
    return {
      session,
      manualContext: this.manualContext(session),
      ...(session
        ? {
            sendMessage: (input) => this.guests.sendAgentMessage(session.id, input),
            exportSession: (input) => this.exportSessionTo(session, input),
          }
        : {}),
    };
  }

  /** What an export of `session` reads; artifacts shown from team sessions resolve in their own session. */
  private exportSource(session: Session): SessionExportSource {
    const data = session.data();
    return {
      id: data.id,
      title: data.title,
      agentName: data.agentName,
      command: data.command,
      displayCwd: data.displayCwd,
      items: data.items,
      getArtifact: (id, ownerId) =>
        (ownerId ? this.sessions.get(ownerId)?.artifacts.get(id) : undefined) ??
        session.artifacts.get(id),
      fileProvider: session.getFileProvider(),
    };
  }

  /** Export `session` into `dir` on its host for the `export_session` tool, with each diagram as a light and a dark SVG. */
  private async exportSessionTo(session: Session, input: { dir: string }): Promise<ToolResult> {
    const dir = input.dir.trim() || ".";
    let exported: SessionExport;
    try {
      exported = await exportSession(this.exportSource(session), {
        theme: "auto",
        diagramFormat: "svg",
        includeSteps: false,
      });
    } catch (err) {
      return {
        isError: true,
        text: `Could not export the session: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const outcome = await writeHostFiles(
      session.getFileProvider(),
      exported.files.map((f) => ({ path: path.join(dir, f.name), data: f.data })),
    );
    if (!outcome.ok) return { isError: true, text: outcome.text };
    return {
      text: ["Exported the session:", ...outcome.written.map((w) => `- ${w.displayPath}`)].join(
        "\n",
      ),
    };
  }

  /** Build non-secret server and session facts appended to the `user-manual` guide. */
  private manualContext(session?: Session): ManualRuntimeContext {
    const info = session?.info();
    const features = info?.features;
    return {
      launchEnabled: this.config.launch.enabled,
      agents: this.launchAgents.map((a) => a.name),
      tls: this.connectInfo?.tls ?? false,
      loopbackOnly: this.connectInfo?.loopbackOnly ?? true,
      configDir: tildePath(configDir(), os.homedir()),
      stateDir: tildePath(stateDir(), os.homedir()),
      ...(info
        ? {
            session: {
              agentName: info.agentName ?? info.command,
              ...(features
                ? {
                    features: {
                      canSteer: features.canSteer,
                      canRestore: features.canRestore,
                      canFork: features.canFork,
                      acceptedAttachments: features.acceptedAttachmentTypes.length > 0,
                    },
                  }
                : {}),
            },
          }
        : {}),
    };
  }

  private hasValidBearer(req: IncomingMessage): boolean {
    const given = Buffer.from(req.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${this.token}`);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private handleAgentConnection(ws: WebSocket, _req: IncomingMessage): void {
    ws.once("message", (raw) => {
      const hello = parseJsonObject(raw.toString("utf8")) as
        | AttachRequest
        | ResumeRequest
        | undefined;
      if (!hello) {
        ws.close(1008, "Invalid attach JSON");
        return;
      }

      if (hello.type === "resume") {
        const session = this.sessions.get(hello.sessionId);
        if (!session?.canResume()) {
          ws.close(4404, "Session not resumable");
          return;
        }
        const lastReceivedSeq = session.resumeTransport(ws, hello.lastReceivedSeq ?? 0);
        const reply: ResumedResponse = {
          type: "resumed",
          sessionId: hello.sessionId,
          lastReceivedSeq,
        };
        ws.send(JSON.stringify(reply));
        return;
      }

      if (hello.type !== "attach") {
        ws.close(1008, "Expected attach or resume handshake");
        return;
      }

      let previous: Session | undefined;
      if (hello.continue) {
        const found = this.findSessionToContinue(hello);
        if ("error" in found) {
          ws.close(4409, found.error);
          return;
        }
        previous = found.session;
      }
      const sessionId = previous?.id ?? newSessionId(this.sessions);
      const session = this.addSession({
        id: sessionId,
        cwd: hello.cwd,
        title: hello.title,
        command: hello.agentCommand,
        args: hello.agentArgs ?? [],
        hostId: hello.hostId,
        hostname: hello.hostname,
        os: hello.os,
        homeDir: hello.homeDir,
        hostCommand: hello.hostCommand,
        hostCliEntry: hello.hostCliEntry,
        getMcpServers: (id) => this.buildMcpServers(id, hello.hostCommand, hello.hostCliEntry),
        continueFrom: previous,
      });

      const reply: AttachedResponse = {
        type: "attached",
        sessionId,
        url: `${this.baseUrl}/s/${sessionId}`,
      };
      ws.send(JSON.stringify(reply));

      // Wait for `{ type: "ready" }` so the CLI launcher has spawned the agent and wired pipes.
      ws.once("message", (readyRaw) => {
        const msg = parseJsonObject(readyRaw.toString("utf8")) as ReadyNotification | undefined;
        if (!msg) {
          ws.close(1008, "Invalid ready handshake");
          return;
        }
        if (msg.type !== "ready") {
          ws.close(1008, "Expected ready handshake");
          return;
        }
        void session.attachAndStart(ws, Boolean(hello.resumable));
      });
    });
  }

  /**
   * Write a copy of a session as a new ended session, load it, and list it. Its first agent attaches
   * with `botdepot attach --continue <id>` and forks the source's history.
   */
  private copySession(sourceId: string): void {
    const source = this.sessions.get(sourceId);
    const info = source?.info();
    if (!source || !info?.features?.canFork || info.awaitingAgent) return;
    const copyId = newSessionId(this.sessions);
    const titles = new Set([...this.sessions.values()].map((s) => s.info().title));
    const title = this.guests.uniqueTitle(copyId, copyTitle(source.info().title, titles));
    const copy = source.copyLog(copyId, title);
    for (const record of copy.records) {
      appendSessionLog(copyId, record);
      if (record.type === "user_message" && record.attachments) {
        for (const att of record.attachments) copyAttachment(sourceId, copyId, att.id);
      }
    }
    for (const artifact of copy.artifacts) {
      writeArtifact(copyId, artifact);
      const data = artifact.file ? readArtifactData(sourceId, artifact.id) : null;
      if (data) writeArtifactData(copyId, artifact.id, data);
    }
    const archived = replaySessionLog(readFileSync(sessionLogPath(copyId), "utf8"));
    if (!archived) return;
    const session = Session.fromArchived(archived, (msg) => this.broadcast(msg), this.guests);
    this.sessions.set(copyId, session);
    this.broadcast({ type: "session.info", session: session.info() });
  }

  /**
   * The ended session an attach asks to continue: by id, or the newest ended one on the same host
   * in the same cwd with the same agent command. Close reasons must stay under 123 bytes.
   */
  private findSessionToContinue(hello: AttachRequest): { session: Session } | { error: string } {
    const isEnded = (s: Session) => isStopped(s.info().status);
    const sameAgent = (s: Session) => s.cwd === hello.cwd && s.command === hello.agentCommand;
    const wanted = hello.continue?.sessionId;
    if (wanted) {
      const session = this.sessions.get(wanted);
      if (!session) return { error: `No session ${wanted}` };
      if (!isEnded(session)) return { error: `Session ${wanted} is still attached` };
      if (session.cwd !== hello.cwd) return { error: `Session ${wanted} ran in another directory` };
      if (session.command !== hello.agentCommand) {
        return { error: `Session ${wanted} ran another agent: ${session.command}`.slice(0, 120) };
      }
      return { session };
    }
    const newest = [...this.sessions.values()]
      .filter((s) => isEnded(s) && sameAgent(s) && (!s.hostId || s.hostId === hello.hostId))
      .sort((a, b) => b.info().updatedAt - a.info().updatedAt)[0];
    return newest ? { session: newest } : { error: "No ended session here to continue" };
  }

  private handleHostConnection(ws: WebSocket, req: IncomingMessage): void {
    const rawSessionId = req.headers["x-botdepot-session"];
    const sessionId = Array.isArray(rawSessionId) ? rawSessionId[0] : rawSessionId;
    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!session) {
      ws.close(1008, "Unknown session");
      return;
    }
    const client = new HostRpcClient(ws, () => session.detachHostClient(client));
    session.attachHostClient(client);
  }

  private handleUiConnection(ws: WebSocket): void {
    const state: UiClientState = { subscribedSessionId: null };
    this.uiClients.set(ws, state);

    this.send(ws, this.serverInfo());
    this.send(ws, { type: "session.list", sessions: this.listSessionInfos() });

    ws.on("message", (raw) => {
      const msg = parseJsonObject(raw.toString("utf8")) as UiToServerMessage | undefined;
      if (!msg) return;
      // Every message that names a session uses `sessionId`.
      const { sessionId } = msg as { sessionId?: string | null };
      const session = sessionId ? this.sessions.get(sessionId) : undefined;
      switch (msg.type) {
        case "session.subscribe": {
          state.subscribedSessionId = msg.sessionId;
          if (msg.sessionId) {
            if (!session) {
              this.send(ws, { type: "session.not_found", sessionId: msg.sessionId });
              return;
            }
            void session.ensureCompiledBlocks().then(() => {
              if (state.subscribedSessionId === session.id) {
                const data = session.data();
                const linkedArtifacts = this.collectLinkedArtifacts(session.id, data.items);
                this.send(ws, {
                  type: "session.data",
                  session: linkedArtifacts ? { ...data, linkedArtifacts } : data,
                });
              }
            });
          }
          return;
        }
        case "session.launch": {
          this.launchSession(ws, msg);
          return;
        }
        case "session.continue": {
          this.continueLaunched(ws, msg);
          return;
        }
        case "session.terminate": {
          session?.terminate();
          return;
        }
        case "sessions.delete": {
          this.deleteSessions(msg.sessionIds);
          return;
        }
        case "sessions.clear_ended": {
          this.clearEndedSessions();
          return;
        }
        case "prompt.send": {
          if (session)
            void (msg.steer
              ? session.steerPrompt(msg.text, msg.attachments, msg.references)
              : session.sendPrompt(msg.text, msg.attachments, msg.references));
          return;
        }
        case "prompt.steer": {
          void session?.steerQueuedPrompt(msg.promptId);
          return;
        }
        case "prompt.dequeue": {
          session?.dequeuePrompt(msg.promptId);
          return;
        }
        case "prompt.cancel": {
          void session?.cancel();
          return;
        }
        case "session.copy": {
          this.copySession(msg.sessionId);
          return;
        }
        case "session.rename": {
          session?.rename(msg.title);
          return;
        }
        case "prompt.rewind": {
          void session?.rewind(msg.itemId);
          return;
        }
        case "conversations.delete": {
          const ids = msg.conversationIds;
          session?.deleteEarlierConversations(
            Array.isArray(ids)
              ? ids.filter((id): id is string => typeof id === "string")
              : undefined,
          );
          return;
        }
        case "conversation.resume": {
          void session?.resumeConversation(msg.conversationId);
          return;
        }
        case "prompt.edit": {
          void session?.editPrompt(msg.itemId, msg.text, msg.attachments, msg.references);
          return;
        }
        case "quota.refresh": {
          void session?.refreshQuota();
          return;
        }
        case "config.set": {
          void session?.setConfigOption(msg.configId, msg.value);
          return;
        }
        case "config.default": {
          const agentId = session?.setConfigDefault(msg.configId, msg.value);
          if (agentId) {
            for (const other of this.sessions.values()) {
              if (other !== session && other.agentId() === agentId) {
                other.syncConfigDefaults();
              }
            }
          }
          return;
        }
        case "permission.respond": {
          session?.respondToPermission(msg.requestId, msg.optionId, msg.scope);
          return;
        }
        case "elicitation.respond": {
          session?.respondToElicitation(msg.requestId, msg.response);
          return;
        }
      }
    });

    ws.on("close", () => {
      this.uiClients.delete(ws);
    });
  }

  /** Close and delete the given sessions, live or ended, then send one updated list. */
  private deleteSessions(sessionIds: string[]): void {
    let changed = false;
    for (const sessionId of sessionIds) {
      const session = this.sessions.get(sessionId);
      if (!session) continue;
      changed = true;
      this.removeSession(sessionId, session);
    }
    if (!changed) return;
    this.broadcast({ type: "session.list", sessions: this.listSessionInfos() });
  }

  private clearEndedSessions(): void {
    let removed = false;
    for (const [id, session] of this.sessions) {
      const status = session.info().status;
      if (!isStopped(status)) continue;
      this.removeSession(id, session);
      removed = true;
    }
    if (removed) {
      this.broadcast({ type: "session.list", sessions: this.listSessionInfos() });
    }
  }

  /** Close session `id`, delete its data, and unsubscribe the browsers viewing it. */
  private removeSession(id: string, session: Session): void {
    this.guests.removeSession(id);
    this.sessions.delete(id);
    session.dispose();
    try {
      deleteSessionData(id);
    } catch {
      // Ignore already-deleted or unreadable session directory.
    }
    for (const uiState of this.uiClients.values()) {
      if (uiState.subscribedSessionId === id) {
        uiState.subscribedSessionId = null;
      }
    }
  }

  private listSessionInfos() {
    return [...this.sessions.values()]
      .map((s) => s.info())
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** The artifacts of the sessions linked to `sessionId` and of the sessions `items` quote. */
  private collectLinkedArtifacts(
    sessionId: string,
    items: ReturnType<Session["data"]>["items"],
  ): Record<string, ArtifactEntry[]> | undefined {
    const foreignIds = new Set<string>(this.guests.linkedIdsOf(sessionId));
    for (const item of items) {
      if (item.kind === "agent_message" && item.from && item.from.sessionId !== sessionId) {
        foreignIds.add(item.from.sessionId);
      }
    }
    const result: Record<string, ArtifactEntry[]> = {};
    let count = 0;
    for (const sid of foreignIds) {
      const s = this.sessions.get(sid);
      if (!s) continue;
      const list = s.artifacts.list();
      if (list.length > 0) {
        result[sid] = list;
        count++;
      }
    }
    return count > 0 ? result : undefined;
  }

  private broadcast(msg: ServerToUiMessage, skipGuestHostSync = false): void {
    const payload = JSON.stringify(msg);
    const targetSessionId = "sessionId" in msg ? msg.sessionId : null;
    // Linked sessions show each other's diagrams and files in team messages.
    const artifactViewers =
      msg.type === "artifact.upsert" ? new Set(this.guests.linkedIdsOf(msg.sessionId)) : null;

    for (const [ws, state] of this.uiClients) {
      if (ws.readyState !== ws.OPEN) continue;
      if (
        targetSessionId &&
        state.subscribedSessionId !== targetSessionId &&
        !(
          artifactViewers &&
          state.subscribedSessionId &&
          artifactViewers.has(state.subscribedSessionId)
        )
      ) {
        continue;
      }
      ws.send(payload);
    }

    // Linked sessions show each other's title and status, so refresh them along with this one.
    if (msg.type === "session.info" && !skipGuestHostSync) {
      const id = msg.session.id;
      for (const linkedId of this.guests.linkedIdsOf(id)) {
        const linked = this.sessions.get(linkedId);
        if (linked) this.broadcast({ type: "session.info", session: linked.info() }, true);
      }
    }
  }

  private send(ws: WebSocket, msg: ServerToUiMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(payload));
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

async function readBinaryBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer | "too_large"> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > maxBytes) return "too_large";
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

const MEDIA_ARTIFACT_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
/** The CDNs an HTML file in the file viewer, or an animation, may load scripts, styles, and fonts from. */
const HTML_FILE_CDNS = [
  "https://cdn.jsdelivr.net",
  "https://unpkg.com",
  "https://cdnjs.cloudflare.com",
];
const HTML_FILE_CDN_SOURCES = HTML_FILE_CDNS.join(" ");
/**
 * For a workspace HTML file in the file viewer: scripts run in an opaque origin, and only libraries
 * from `HTML_FILE_CDNS` load from the network. Fetches and remote images stay blocked, so a page a
 * prompt-injected agent wrote cannot easily send data out. `HTML_FILE_CONNECTIONS` closes what CSP
 * leaves open.
 */
const HTML_FILE_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  `script-src 'unsafe-inline' ${HTML_FILE_CDN_SOURCES}`,
  `style-src 'unsafe-inline' ${HTML_FILE_CDN_SOURCES}`,
  `font-src data: ${HTML_FILE_CDN_SOURCES}`,
  "img-src data: blob:",
  "media-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");
/**
 * The `Connection-Allowlist` of the same page. It also blocks WebRTC, and navigation to any other
 * host, which CSP does not. Chromium applies it from version 152; other browsers ignore it.
 * Redirects are allowed for CDN URLs such as `lucide@latest`; CSP still checks where they lead.
 */
const HTML_FILE_CONNECTIONS = `(${HTML_FILE_CDNS.map((cdn) => `"${cdn}"`).join(" ")});redirects=allow`;
const HTML_ARTIFACT_CSP =
  "sandbox allow-scripts allow-forms allow-modals allow-popups; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https:";
/** For URLs that name a revision, so their content never changes. */
const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";

/**
 * Headers for a file artifact's stored copy. Images, media, and PDFs display inline under a CSP
 * that runs nothing. An HTML page opens in its own tab with its scripts and CDN resources, but
 * sandboxed without `allow-same-origin`: its opaque origin sends `Origin: null`, which the UI
 * routes and `/ws/ui` refuse. Anything else downloads. The URL names the revision, so the copy is
 * cached as immutable.
 */
export function artifactDataHeaders(
  kind: ArtifactKind,
  file: ArtifactFile,
): Record<string, string> {
  return fileHeaders({
    contentType: file.mimeType,
    cache: IMMUTABLE_CACHE,
    csp: kind === "html" ? HTML_ARTIFACT_CSP : MEDIA_ARTIFACT_CSP,
    disposition: kind === "file" ? "attachment" : "inline",
    fileName: file.name,
  });
}

/**
 * Headers for a workspace file's bytes. HTML runs its scripts sandboxed, with libraries from a
 * few CDNs; other types run nothing, and those not `inlineAllowed` download.
 */
export function rawFileHeaders(
  raw: Pick<RawFilePayload, "mimeType" | "inlineAllowed" | "fileName">,
): Record<string, string> {
  const html = raw.mimeType === "text/html";
  return {
    ...fileHeaders({
      contentType: raw.mimeType,
      cache: "no-store",
      csp: html ? HTML_FILE_CSP : MEDIA_ARTIFACT_CSP,
      ...(raw.inlineAllowed ? {} : { disposition: "attachment", fileName: raw.fileName }),
    }),
    // CSP does not cover DNS prefetching, which could carry data in a host name.
    ...(html
      ? { "connection-allowlist": HTML_FILE_CONNECTIONS, "x-dns-prefetch-control": "off" }
      : {}),
  };
}

/**
 * Headers for a file response the browser must not sniff. With `disposition`, it names
 * `fileName` with quotes and line breaks replaced; `attachment` makes the browser save it.
 */
function fileHeaders(opts: {
  contentType: string;
  cache: string;
  csp?: string;
  disposition?: "attachment" | "inline";
  fileName?: string;
}): Record<string, string> {
  const safeName = (opts.fileName ?? "").replace(/["\\\r\n]/g, "_");
  return {
    "content-type": opts.contentType,
    "x-content-type-options": "nosniff",
    "cache-control": opts.cache,
    ...(opts.csp ? { "content-security-policy": opts.csp } : {}),
    ...(opts.disposition
      ? { "content-disposition": `${opts.disposition}; filename="${safeName}"` }
      : {}),
  };
}

function sendFile(res: ServerResponse, headers: Record<string, string>, data: Buffer): void {
  res.statusCode = 200;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(data);
}

/** Read a UTF-8 request body and trim surrounding whitespace. */
async function readBodyText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

/** Parse a JSON object request body (empty body becomes `{}`; invalid or non-object JSON fails). */
async function readJsonObjectBody(
  req: IncomingMessage,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> {
  const text = await readBodyText(req);
  if (!text) return { ok: true, value: {} };
  const value = parseJsonObject(text);
  return value ? { ok: true, value } : { ok: false };
}

/** URL path parameters decoded, or undefined after answering 400 for a malformed `%` escape. */
function decodeParams(res: ServerResponse, raw: string[]): string[] | undefined {
  try {
    return raw.map(decodeURIComponent);
  } catch {
    sendJson(res, 400, { error: "Malformed URL escape" });
    return undefined;
  }
}

/** `text` parsed as a JSON object, or undefined when it is not valid JSON or not an object. */
function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const text = await readBodyText(req);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Sorted subdirectory names of `dir`, following symlinks; empty when it cannot be read. */
function listSubdirectories(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() || (d.isSymbolicLink() && isDirectory(path.join(dir, d.name))))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

function parsePositiveInt(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function sendFsError(res: ServerResponse, err: unknown): void {
  if (err instanceof HostFsError) {
    const status =
      err.code === "ENOENT" ||
      err.code === "REV_NOT_FOUND" ||
      err.code === "NOT_IN_REPO" ||
      err.code === "MERGE_BASE_NOT_FOUND"
        ? 404
        : err.code === "BAD_REVISION"
          ? 400
          : err.code === "EACCES" || err.code === "EPERM"
            ? 403
            : err.code === "FILE_TOO_LARGE"
              ? 413
              : err.code === "HOST_DISCONNECTED" || err.code === "HOST_TIMEOUT"
                ? 503
                : 500;
    sendJson(res, status, {
      error: err.message,
      code: err.code,
      ...(err.size !== undefined ? { size: err.size } : {}),
    });
    return;
  }
  sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
}

/**
 * The host the request was sent to: `Host` over HTTP/1.1, or the `:authority` pseudo-header over
 * HTTP/2, which Vite's dev server speaks when it serves HTTPS.
 */
function requestHost(req: IncomingMessage): string | undefined {
  const host = req.headers.host ?? req.headers[":authority"];
  return typeof host === "string" ? host : undefined;
}

/**
 * A loopback listener answers only loopback names, which blocks DNS rebinding. A network listener
 * answers any name the host is reached by, through any interface.
 */
function isAllowedHostFor(req: IncomingMessage, listenHost: string): boolean {
  const host = requestHost(req);
  if (!host) return false;
  if (!isLoopbackHost(stripHostBrackets(listenHost))) return true;
  try {
    const url = new URL(`https://${host}`);
    return isLoopbackHost(stripHostBrackets(url.hostname));
  } catch {
    return false;
  }
}

/**
 * A sent `Origin` must be this server: the scheme's host and port the request is addressed to,
 * which `isAllowedHostFor` checks. So a page served on another port of the same machine is
 * refused too, also in browsers that send no `Sec-Fetch-Site` on WebSocket upgrades.
 */
function isAllowedOriginFor(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = requestHost(req);
  if (!host) return false;
  try {
    const url = new URL(origin);
    return url.host === new URL(`${url.protocol}//${host}`).host;
  } catch {
    return false;
  }
}

function isAllowedSecFetchSite(req: IncomingMessage, requireSameOrigin: boolean): boolean {
  const site = req.headers["sec-fetch-site"];
  if (!site) return !requireSameOrigin;
  if (site === "same-origin") return true;
  if (!requireSameOrigin && site === "none") return true;
  return false;
}

function isAllowedUiJsonRequest(req: IncomingMessage, listenHost: string): boolean {
  return (
    isAllowedHostFor(req, listenHost) &&
    isAllowedOriginFor(req) &&
    isAllowedSecFetchSite(req, false) &&
    req.headers["x-botdepot-ui"] === "1"
  );
}

function isAllowedRawBrowserRequest(req: IncomingMessage, listenHost: string): boolean {
  return (
    isAllowedHostFor(req, listenHost) && isAllowedOriginFor(req) && isAllowedSecFetchSite(req, true)
  );
}

/** The server process's login name as an `@name`-safe word, or `you` when it has none. */
function userName(): string {
  let name = "";
  try {
    name = os.userInfo().username;
  } catch {
    // `os.userInfo()` throws when the uid has no passwd entry, as in some containers.
  }
  name ||= process.env.USER || process.env.LOGNAME || "";
  return /[a-z0-9]/i.test(name) ? sessionName(name) : "you";
}
