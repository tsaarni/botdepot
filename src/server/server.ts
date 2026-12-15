/** Multiplexed local server handling `/ws/agent`, `/ws/ui`, and `/api/*` (REST + MCP). */

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import type * as acp from "@agentclientprotocol/sdk/unstable";
import { type WebSocket, WebSocketServer } from "ws";
import type { DirListResponse, SettingsResponse } from "../protocol/rest-api.ts";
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
import {
  type AgentCommand,
  builtinAgents,
  resolveAgentCommands,
  resolveLaunchEnv,
} from "./agent-commands.ts";
import { AgentPreferences } from "./agent-preferences.ts";
import { type AppConfig, defaultConfig, loadConfig } from "./config.ts";
import { copyTitle } from "./copy-title.ts";
import { loadArtifactFileView, loadSessionFileView, loadSessionRawFile } from "./files.ts";
import { sessionGuestCallbacks } from "./guest-callbacks.ts";
import { Guests } from "./guests.ts";
import type { ManualRuntimeContext } from "./guides.ts";
import { computeHighlightedDiff } from "./highlight.ts";
import { resolveHomePath } from "./home-path.ts";
import { HostRpcClient } from "./host-rpc.ts";
import { isLoopbackHost, stripHostBrackets } from "./listen.ts";
import { handleMcpHttpRequest } from "./mcp.ts";
import { agentInstructions } from "./prompts.ts";
import { Session } from "./session.ts";
import { exportSessionMarkdown } from "./session-export.ts";
import { newSessionId } from "./session-id.ts";
import { sessionName } from "./session-name.ts";
import { readSettings, writeSettings } from "./settings-file.ts";
import {
  appendSessionLog,
  attachmentExtension,
  attachmentMimeType,
  copyAttachment,
  deleteSessionData,
  loadArchivedSessions,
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
} from "./tools.ts";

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

  setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/$/, "");
  }

  setListenHost(host: string): void {
    this.listenHost = stripHostBrackets(host).toLowerCase();
  }

  setConnectInfo(info: ConnectInfo | undefined): void {
    this.connectInfo = info;
    for (const ws of this.uiClients.keys()) this.send(ws, this.serverInfo());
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

    // DNS-rebinding protection across unauthenticated API routes; Bearer-authenticated CLI/agent
    // calls are authorized by the shared secret token regardless of Host.
    const authedAgent = this.hasValidBearer(req);
    if (!authedAgent && !isAllowedHostFor(req, listenHost)) {
      sendJson(res, 403, { error: "Forbidden host" });
      return true;
    }

    const attachUploadMatch = /^\/api\/sessions\/([^/]+)\/attachments$/.exec(url.pathname);
    if (attachUploadMatch && method === "POST") {
      if (!authedAgent && !isAllowedUiJsonRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(attachUploadMatch[1]);
      const session = this.sessions.get(sessionId);
      if (!session) {
        sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
        return true;
      }
      const mimeType =
        (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      const accepted = session.info().features?.acceptedAttachmentTypes ?? [];
      const ext = attachmentExtension(mimeType);
      if (!ext || !accepted.includes(mimeType)) {
        sendJson(res, 415, { error: `Unsupported attachment type: ${mimeType || "unknown"}` });
        return true;
      }
      const body = await readBinaryBody(req, MAX_ATTACHMENT_BYTES);
      if (body === "too_large") {
        sendJson(res, 413, { error: "Attachment exceeds 10 MB limit." });
        return true;
      }
      if (body.length === 0) {
        sendJson(res, 400, { error: "Empty attachment." });
        return true;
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
      return true;
    }

    const attachGetMatch = /^\/api\/sessions\/([^/]+)\/attachments\/([^/]+)$/.exec(url.pathname);
    if (attachGetMatch && method === "GET") {
      if (!authedAgent && !isAllowedRawBrowserRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(attachGetMatch[1]);
      const attachmentId = decodeURIComponent(attachGetMatch[2]);
      const mimeType = attachmentMimeType(attachmentId);
      const data = mimeType ? readAttachment(sessionId, attachmentId) : null;
      if (!mimeType || !data) {
        sendJson(res, 404, { error: "Attachment not found" });
        return true;
      }
      res.statusCode = 200;
      res.setHeader("content-type", mimeType);
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader("cache-control", "private, max-age=31536000, immutable");
      res.end(data);
      return true;
    }

    // GET /api/sessions/:sessionId/file/raw?path=...
    const fileRawMatch = /^\/api\/sessions\/([^/]+)\/file\/raw$/.exec(url.pathname);
    if (fileRawMatch && method === "GET") {
      if (!authedAgent && !isAllowedRawBrowserRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(fileRawMatch[1]);
      const session = this.sessions.get(sessionId);
      if (!session) {
        sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
        return true;
      }
      const filePath = url.searchParams.get("path");
      if (!filePath) {
        sendJson(res, 400, { error: 'Missing required "path" query parameter.' });
        return true;
      }
      const provider = session.getFileProvider();
      if (!provider) {
        sendJson(res, 503, { error: "Session host is not connected — file unavailable." });
        return true;
      }
      try {
        const raw = await loadSessionRawFile(provider, filePath);
        res.statusCode = 200;
        res.setHeader("content-type", raw.mimeType);
        res.setHeader("x-content-type-options", "nosniff");
        res.setHeader("cache-control", "no-store");
        res.setHeader(
          "content-security-policy",
          "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        );
        const safeName = raw.fileName.replace(/["\\\r\n]/g, "_");
        if (!raw.inlineAllowed) {
          res.setHeader("content-disposition", `attachment; filename="${safeName}"`);
        }
        res.end(raw.data);
      } catch (err) {
        sendFsError(res, err);
      }
      return true;
    }

    // GET /api/sessions/:sessionId/file?path=...&start=...&end=...
    const fileMatch = /^\/api\/sessions\/([^/]+)\/file$/.exec(url.pathname);
    if (fileMatch && method === "GET") {
      if (!authedAgent && !isAllowedUiJsonRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(fileMatch[1]);
      const session = this.sessions.get(sessionId);
      if (!session) {
        sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
        return true;
      }
      const filePath = url.searchParams.get("path");
      if (!filePath) {
        sendJson(res, 400, { error: 'Missing required "path" query parameter.' });
        return true;
      }
      const provider = session.getFileProvider();
      if (!provider) {
        sendJson(res, 503, { error: "Session host is not connected — file unavailable." });
        return true;
      }
      const startLine = parsePositiveInt(url.searchParams.get("start"));
      const endLine = parsePositiveInt(url.searchParams.get("end"));
      try {
        const view = await loadSessionFileView(sessionId, provider, {
          path: filePath,
          startLine,
          endLine,
        });
        sendJson(res, 200, view);
      } catch (err) {
        sendFsError(res, err);
      }
      return true;
    }

    const diffMatch = /^\/api\/sessions\/([^/]+)\/diff$/.exec(url.pathname);
    if (diffMatch && method === "POST") {
      if (!authedAgent && !isAllowedUiJsonRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(diffMatch[1]);
      if (!this.sessions.has(sessionId)) {
        sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
        return true;
      }
      const body = (await readJsonBody(req)) as {
        path?: unknown;
        oldText?: unknown;
        newText?: unknown;
      } | null;
      if (!body || typeof body.path !== "string" || typeof body.newText !== "string") {
        sendJson(res, 400, {
          error: 'Request body must be JSON with string fields "path" and "newText".',
        });
        return true;
      }
      const oldText =
        typeof body.oldText === "string" || body.oldText === null ? body.oldText : undefined;
      const result = await computeHighlightedDiff(body.path, oldText, body.newText);
      sendJson(res, 200, result);
      return true;
    }

    const artifactList = /^\/api\/sessions\/([^/]+)\/artifacts$/.exec(url.pathname);
    if (artifactList && method === "GET") {
      if (!authedAgent && !isAllowedOriginFor(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(artifactList[1]);
      const session = this.sessions.get(sessionId);
      if (!session) {
        sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
        return true;
      }
      sendJson(res, 200, { artifacts: session.listArtifacts() });
      return true;
    }

    const artifactData = /^\/api\/sessions\/([^/]+)\/artifacts\/([^/]+)\/data$/.exec(url.pathname);
    if (artifactData && method === "GET") {
      if (!authedAgent && !isAllowedRawBrowserRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(artifactData[1]);
      const id = decodeURIComponent(artifactData[2]);
      const entry = this.sessions.get(sessionId)?.getArtifact(id);
      const data = entry?.file ? readArtifactData(sessionId, id) : null;
      if (!entry?.file || !data) {
        sendJson(res, 404, { error: "Artifact not found" });
        return true;
      }
      res.statusCode = 200;
      for (const [name, value] of Object.entries(artifactDataHeaders(entry.kind, entry.file))) {
        res.setHeader(name, value);
      }
      res.end(data);
      return true;
    }

    // GET /api/sessions/:sessionId/artifacts/:id/view?start=...&end=...
    const artifactView = /^\/api\/sessions\/([^/]+)\/artifacts\/([^/]+)\/view$/.exec(url.pathname);
    if (artifactView && method === "GET") {
      if (!authedAgent && !isAllowedUiJsonRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(artifactView[1]);
      const id = decodeURIComponent(artifactView[2]);
      const entry = this.sessions.get(sessionId)?.getArtifact(id);
      const data = entry?.file ? readArtifactData(sessionId, id) : null;
      if (!entry?.file || !data) {
        sendJson(res, 404, { error: "Artifact not found" });
        return true;
      }
      const rawUrl = `/api/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(id)}/data?rev=${entry.rev}`;
      const view = await loadArtifactFileView(entry.file.name, data, rawUrl, {
        startLine: parsePositiveInt(url.searchParams.get("start")),
        endLine: parsePositiveInt(url.searchParams.get("end")),
      });
      sendJson(res, 200, view);
      return true;
    }

    const exportMatch = /^\/api\/sessions\/([^/]+)\/export$/.exec(url.pathname);
    if (exportMatch && method === "GET") {
      if (!authedAgent && !isAllowedRawBrowserRequest(req, listenHost)) {
        sendJson(res, 403, { error: "Forbidden" });
        return true;
      }
      const sessionId = decodeURIComponent(exportMatch[1]);
      const session = this.sessions.get(sessionId);
      if (!session) {
        sendJson(res, 404, { error: `Unknown session: ${sessionId}` });
        return true;
      }
      const themeParam = url.searchParams.get("theme") === "dark" ? "dark" : "light";
      const diagramFormat = url.searchParams.get("diagramFormat") === "png" ? "png" : "svg";
      const includeSteps = url.searchParams.get("steps") === "1";
      const data = session.data();
      try {
        const exported = await exportSessionMarkdown(
          {
            id: data.id,
            title: data.title,
            agentName: data.agentName,
            command: data.command,
            displayCwd: data.displayCwd,
            items: data.items,
            getArtifact: (id, ownerId) =>
              (ownerId ? this.sessions.get(ownerId)?.getArtifact(id) : undefined) ??
              session.getArtifact(id),
            fileProvider: session.getFileProvider(),
          },
          { theme: themeParam, diagramFormat, includeSteps },
        );
        const safeName = exported.filename.replace(/["\\\r\n]/g, "_");
        res.statusCode = 200;
        res.setHeader("content-type", exported.contentType);
        res.setHeader("x-content-type-options", "nosniff");
        res.setHeader("cache-control", "no-store");
        res.setHeader("content-disposition", `attachment; filename="${safeName}"`);
        res.end(exported.data);
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : "Failed to export session",
        });
      }
      return true;
    }

    if (url.pathname === "/api/dirs" && method === "GET") {
      if (!this.config.launch.enabled || !isAllowedUiJsonRequest(req, listenHost)) {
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
      if (!isAllowedUiJsonRequest(req, listenHost)) {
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
      const rawSessionId = req.headers["x-botdepot-session"];
      const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim() : "";
      const session = sessionId ? this.sessions.get(sessionId) : undefined;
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
      const name = decodeURIComponent(toolMatch[1]);
      const parsedBody = await readJsonObjectBody(req);
      if (!parsedBody.ok) {
        sendJson(res, 400, { error: "Request body must be a JSON object." });
        return true;
      }
      const rawSessionId = req.headers["x-botdepot-session"];
      const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim() : "";
      const session = sessionId ? this.sessions.get(sessionId) : undefined;
      const result = await executeTool(name, this.buildToolContext(session), parsedBody.value);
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
      if (
        !isAllowedHostFor(req, this.listenHost) ||
        !isAllowedOriginFor(req, this.listenHost) ||
        !isAllowedSecFetchSite(req, false)
      ) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return true;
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
    hostArgs?: string[],
  ): acp.McpServer[] {
    // Always route MCP through the stdio `botdepot mcp` bridge so the agent's own HTTP client
    // never needs to trust self-signed or custom server certificates.
    const command = hostCommand || process.execPath;
    const cliEntry = hostArgs?.[0] || resolveCliEntry();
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
    const fail = (error: string) =>
      this.send(ws, { type: "launch.failed", requestId: msg.requestId, error });
    if (!this.config.launch.enabled) {
      fail("Launching agents from the web UI is turned off (launch.enabled in Settings).");
      return;
    }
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
    const fail = (error: string) =>
      this.send(ws, { type: "launch.failed", requestId: msg.requestId, error });
    if (!this.config.launch.enabled) {
      fail("Launching agents from the web UI is turned off (launch.enabled in Settings).");
      return;
    }
    const previous = this.sessions.get(msg.sessionId);
    if (!previous) {
      fail(`No session ${msg.sessionId}`);
      return;
    }
    const status = previous.info().status;
    if (status !== "ended" && status !== "error") {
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

  /** Create a session for `agent` in `cwd`, list it, and run the agent; returns its id. */
  private startLaunched(
    agent: AgentCommand,
    cwd: string,
    sessionId: string,
    continueFrom?: Session,
  ): string {
    const session = new Session({
      id: sessionId,
      cwd,
      command: agent.command,
      args: agent.args,
      hostname: os.hostname(),
      os: serverOs(),
      homeDir: os.homedir(),
      config: this.config,
      agentPreferences: this.agentPreferences,
      emit: (m) => this.broadcast(m),
      getMcpServers: (id) => this.buildMcpServers(id),
      guests: this.guests,
      continueFrom,
    });
    const source =
      continueFrom && this.sessions.get(continueFrom.info().copiedFrom?.sessionId ?? "");
    if (source) session.refineForkSource(source);
    this.sessions.set(sessionId, session);
    this.broadcast({ type: "session.info", session: session.info() });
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
          }
        : {}),
    };
  }

  /** Build non-secret server and session facts appended to the `manual` guide. */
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
                      canCompact: features.canCompact,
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
    return req.headers.authorization === `Bearer ${this.token}`;
  }

  private handleAgentConnection(ws: WebSocket, _req: IncomingMessage): void {
    ws.once("message", (raw) => {
      let hello: AttachRequest | ResumeRequest;
      try {
        hello = JSON.parse(raw.toString("utf8")) as AttachRequest | ResumeRequest;
      } catch {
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
      const session = new Session({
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
        hostArgs: hello.hostArgs,
        config: this.config,
        agentPreferences: this.agentPreferences,
        emit: (msg) => this.broadcast(msg),
        getMcpServers: (id) => this.buildMcpServers(id, hello.hostCommand, hello.hostArgs),
        guests: this.guests,
        continueFrom: previous,
      });
      const source = previous && this.sessions.get(previous.info().copiedFrom?.sessionId ?? "");
      if (source) session.refineForkSource(source);
      this.sessions.set(sessionId, session);
      this.broadcast({ type: "session.info", session: session.info() });

      const reply: AttachedResponse = {
        type: "attached",
        sessionId,
        url: `${this.baseUrl}/s/${sessionId}`,
      };
      ws.send(JSON.stringify(reply));

      // Wait for `{ type: "ready" }` so the CLI launcher has spawned the agent and wired pipes.
      ws.once("message", (readyRaw) => {
        try {
          const msg = JSON.parse(readyRaw.toString("utf8")) as ReadyNotification;
          if (msg.type !== "ready") {
            ws.close(1008, "Expected ready handshake");
            return;
          }
        } catch {
          ws.close(1008, "Invalid ready handshake");
          return;
        }
        void session.attachAndStart(ws, Boolean(hello.resumable));
      });
    });
  }

  /**
   * The ended session an attach asks to continue: by id, or the newest ended one on the same host
   * in the same cwd with the same agent command. Close reasons must stay under 123 bytes.
   */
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

  private findSessionToContinue(hello: AttachRequest): { session: Session } | { error: string } {
    const isEnded = (s: Session) => s.info().status === "ended" || s.info().status === "error";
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
      let msg: UiToServerMessage;
      try {
        msg = JSON.parse(raw.toString("utf8")) as UiToServerMessage;
      } catch {
        return;
      }
      switch (msg.type) {
        case "session.subscribe": {
          state.subscribedSessionId = msg.sessionId;
          if (msg.sessionId) {
            const session = this.sessions.get(msg.sessionId);
            if (!session) {
              this.send(ws, { type: "session.not_found", sessionId: msg.sessionId });
              return;
            }
            void session.ensureCompiledBlocks().then(() => {
              if (state.subscribedSessionId === session.id) {
                const data = session.data();
                const guestArtifacts = this.collectGuestArtifacts(session.id, data.items);
                this.send(ws, {
                  type: "session.data",
                  session: guestArtifacts ? { ...data, guestArtifacts } : data,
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
          this.sessions.get(msg.sessionId)?.terminate();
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
          const session = this.sessions.get(msg.sessionId);
          if (session)
            void (msg.steer
              ? session.steerPrompt(msg.text, msg.attachments, msg.references)
              : session.sendPrompt(msg.text, msg.attachments, msg.references));
          return;
        }
        case "prompt.steer": {
          const session = this.sessions.get(msg.sessionId);
          if (session) void session.steerQueuedPrompt(msg.promptId);
          return;
        }
        case "prompt.dequeue": {
          const session = this.sessions.get(msg.sessionId);
          if (session) session.dequeuePrompt(msg.promptId);
          return;
        }
        case "prompt.cancel": {
          const session = this.sessions.get(msg.sessionId);
          if (session) void session.cancel();
          return;
        }
        case "session.copy": {
          this.copySession(msg.sessionId);
          return;
        }
        case "session.rename": {
          this.sessions.get(msg.sessionId)?.rename(msg.title);
          return;
        }
        case "prompt.rewind": {
          const session = this.sessions.get(msg.sessionId);
          if (session) void session.rewind(msg.itemId);
          return;
        }
        case "prompt.edit": {
          const session = this.sessions.get(msg.sessionId);
          if (session)
            void session.editPrompt(msg.itemId, msg.text, msg.attachments, msg.references);
          return;
        }
        case "config.set": {
          const session = this.sessions.get(msg.sessionId);
          if (session) void session.setConfigOption(msg.configId, msg.value);
          return;
        }
        case "config.default": {
          const session = this.sessions.get(msg.sessionId);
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
          const session = this.sessions.get(msg.sessionId);
          if (session) session.respondToPermission(msg.requestId, msg.optionId, msg.scope);
          return;
        }
        case "elicitation.respond": {
          const session = this.sessions.get(msg.sessionId);
          if (session) session.respondToElicitation(msg.requestId, msg.response);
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
      this.guests.removeSession(sessionId);
      this.sessions.delete(sessionId);
      session.dispose();
      try {
        deleteSessionData(sessionId);
      } catch {
        // Ignore already-deleted or unreadable session directory.
      }
      for (const uiState of this.uiClients.values()) {
        if (uiState.subscribedSessionId === sessionId) {
          uiState.subscribedSessionId = null;
        }
      }
    }
    if (!changed) return;
    this.broadcast({ type: "session.list", sessions: this.listSessionInfos() });
  }

  private clearEndedSessions(): void {
    let removed = false;
    for (const [id, session] of this.sessions) {
      const status = session.info().status;
      if (status !== "ended" && status !== "error") continue;
      this.guests.removeSession(id);
      this.sessions.delete(id);
      session.dispose();
      try {
        deleteSessionData(id);
      } catch {
        // Ignore already-deleted directory.
      }
      for (const uiState of this.uiClients.values()) {
        if (uiState.subscribedSessionId === id) {
          uiState.subscribedSessionId = null;
        }
      }
      removed = true;
    }
    if (removed) {
      this.broadcast({ type: "session.list", sessions: this.listSessionInfos() });
    }
  }

  private listSessionInfos() {
    return [...this.sessions.values()]
      .map((s) => s.info())
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private collectGuestArtifacts(
    hostSessionId: string,
    items: ReturnType<Session["data"]>["items"],
  ): Record<string, ArtifactEntry[]> | undefined {
    const foreignIds = new Set<string>(this.guests.guestIdsOf(hostSessionId));
    for (const item of items) {
      if (item.kind === "agent_message" && item.from && item.from.sessionId !== hostSessionId) {
        foreignIds.add(item.from.sessionId);
      }
    }
    const result: Record<string, ArtifactEntry[]> = {};
    let count = 0;
    for (const sid of foreignIds) {
      const s = this.sessions.get(sid);
      if (!s) continue;
      const list = s.listArtifacts();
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
    const artifactHosts =
      msg.type === "artifact.upsert" ? new Set(this.guests.hostsOf(msg.sessionId)) : null;

    for (const [ws, state] of this.uiClients) {
      if (ws.readyState !== ws.OPEN) continue;
      if (
        targetSessionId &&
        state.subscribedSessionId !== targetSessionId &&
        !(
          artifactHosts &&
          state.subscribedSessionId &&
          artifactHosts.has(state.subscribedSessionId)
        )
      ) {
        continue;
      }
      ws.send(payload);
    }

    // Linked sessions show each other's title and status, so refresh them along with this one.
    if (msg.type === "session.info" && !skipGuestHostSync) {
      const id = msg.session.id;
      for (const linkedId of new Set([...this.guests.hostsOf(id), ...this.guests.guestIdsOf(id)])) {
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

/**
 * Headers for a file artifact's stored copy. Images, media, and PDFs display inline under a CSP
 * that runs nothing. An HTML page opens in its own tab with its scripts and CDN resources, but
 * sandboxed without `allow-same-origin`: its opaque origin sends `Origin: null`, which the UI
 * routes and `/ws/ui` refuse. Anything else downloads. The URL names the revision, so the copy is
 * cached as immutable.
 */
const MEDIA_ARTIFACT_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
const HTML_ARTIFACT_CSP =
  "sandbox allow-scripts allow-forms allow-modals allow-popups; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https:";

export function artifactDataHeaders(
  kind: ArtifactKind,
  file: ArtifactFile,
): Record<string, string> {
  const safeName = file.name.replace(/["\\\r\n]/g, "_");
  return {
    "content-type": file.mimeType,
    "x-content-type-options": "nosniff",
    "content-security-policy": kind === "html" ? HTML_ARTIFACT_CSP : MEDIA_ARTIFACT_CSP,
    "cache-control": "private, max-age=31536000, immutable",
    "content-disposition": `${kind === "file" ? "attachment" : "inline"}; filename="${safeName}"`,
  };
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
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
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
      err.code === "ENOENT"
        ? 404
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
 * A loopback listener answers only loopback names, which blocks DNS rebinding. A network listener
 * answers any name the host is reached by, through any interface.
 */
/**
 * The host the request was sent to: `Host` over HTTP/1.1, or the `:authority` pseudo-header over
 * HTTP/2, which Vite's dev server speaks when it serves HTTPS.
 */
function requestHost(req: IncomingMessage): string | undefined {
  const host = req.headers.host ?? req.headers[":authority"];
  return typeof host === "string" ? host : undefined;
}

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

function isAllowedOriginFor(req: IncomingMessage, listenHost: string): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const cleanListen = stripHostBrackets(listenHost).toLowerCase();
  try {
    const url = new URL(origin);
    const originHostname = stripHostBrackets(url.hostname).toLowerCase();
    if (isLoopbackHost(originHostname)) return true;
    if (isLoopbackHost(cleanListen)) return false;
    const host = requestHost(req)?.trim().toLowerCase();
    return Boolean(host) && url.host.toLowerCase() === host;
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
    isAllowedOriginFor(req, listenHost) &&
    isAllowedSecFetchSite(req, false) &&
    req.headers["x-botdepot-ui"] === "1"
  );
}

function isAllowedRawBrowserRequest(req: IncomingMessage, listenHost: string): boolean {
  return (
    isAllowedHostFor(req, listenHost) &&
    isAllowedOriginFor(req, listenHost) &&
    isAllowedSecFetchSite(req, true)
  );
}

/**
 * Throws when two saved sessions share a name. BotDepot never creates such sessions, so their data
 * is invalid; the message says which session directory to delete.
 */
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
