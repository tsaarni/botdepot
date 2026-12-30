/** `Server`, BotDepot's HTTP and WebSocket front: it checks each request and passes it to its route or socket. */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import type { ConnectInfo } from "../../protocol/ws-ui.ts";
import { type AppConfig, defaultConfig } from "../base/config.ts";
import { HostRpcClient } from "../base/host-rpc.ts";
import { SessionHub } from "../sessions/session-hub.ts";
import { serveAgentSocket } from "./agent-socket.ts";
import { appRoutes } from "./app-routes.ts";
import { loginUrls } from "./listener.ts";
import { RequestChecks, type Route } from "./request-checks.ts";
import { decodeParams, sessionIdHeader } from "./requests.ts";
import { sendJson } from "./responses.ts";
import { searchRoutes } from "./search-routes.ts";
import { sessionRoutes } from "./session-routes.ts";
import { toolRoutes } from "./tool-routes.ts";
import { UiClients } from "./ui-clients.ts";

export class Server {
  private readonly checks: RequestChecks;
  private readonly hub: SessionHub;
  private readonly ui: UiClients;
  private readonly routes: readonly Route[];
  private readonly sockets = new WebSocketServer({ noServer: true });
  private baseUrl = "https://127.0.0.1:5173";
  private connectInfo?: ConnectInfo;

  constructor(token: string, config: AppConfig = defaultConfig) {
    this.checks = new RequestChecks(token);
    this.checks.login.setListener(this.baseUrl, [this.baseUrl]);
    this.hub = new SessionHub(config, (msg) => this.ui.broadcast(msg));
    this.ui = new UiClients(this.hub, () => this.connectInfo);
    this.routes = [
      ...toolRoutes(this.hub, () => this.connectInfo),
      ...sessionRoutes(this.hub),
      ...searchRoutes(this.hub),
      ...appRoutes({
        startConfig: config,
        config: () => this.hub.config,
        applyConfig: (saved) => {
          this.hub.applyConfig(saved);
          this.ui.sendServerInfo();
        },
      }),
    ];
  }

  /**
   * Sets the URL the server is reached at, whose port and scheme also name the login cookie, and
   * the attach info that browsers show. The login page shows the same login URLs as the startup log.
   */
  setListener(url: string, info: ConnectInfo): void {
    this.baseUrl = url.replace(/\/$/, "");
    this.connectInfo = info;
    this.checks.login.setListener(this.baseUrl, loginUrls(this.baseUrl, info));
    this.ui.sendServerInfo();
  }

  setListenHost(host: string): void {
    this.checks.setListenHost(host);
  }

  /** Intercept `/api/*` HTTP requests; return false for everything else so Vite or static serves it. */
  async handleApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    if (!url.pathname.startsWith("/api/")) return false;
    const method = (req.method ?? "GET").toUpperCase();
    const route = this.routes.find((r) => r.method === method && r.pattern.test(url.pathname));

    const refusal = this.checks.refusal(req, route?.access);
    if (refusal) {
      sendJson(res, refusal.status, { error: refusal.error });
    } else if (!route) {
      sendJson(res, 404, { error: `Not found: ${method} ${url.pathname}` });
    } else {
      const params = decodeParams(res, route.pattern.exec(url.pathname)?.slice(1) ?? []);
      if (params) await route.handle(req, res, params, url);
    }
    return true;
  }

  /**
   * Gates every non-API request, assets included, behind the login cookie or the bearer token:
   * answers one without them with `401` and the login page, and the token link with the cookie and
   * a redirect. Returns false when the request should be served as usual. Call after `handleApi`.
   */
  handlePage(req: IncomingMessage, res: ServerResponse): boolean {
    if (!this.checks.allowsHost(req)) {
      res.statusCode = 403;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end("Forbidden host");
      return true;
    }
    if (this.checks.hasBearer(req)) return false;
    return this.checks.login.handlePage(req, res);
  }

  /** Intercept `/ws/agent`, `/ws/host`, and `/ws/ui`; leave Vite HMR upgrades untouched. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
      socket.destroy();
      return true;
    };
    const accept = (serve: (ws: WebSocket) => void) => {
      this.sockets.handleUpgrade(req, socket, head, serve);
      return true;
    };
    switch (new URL(req.url ?? "/", "https://127.0.0.1").pathname) {
      case "/ws/agent": {
        if (!this.checks.hasBearer(req)) return refuse("401 Unauthorized");
        return accept((ws) => serveAgentSocket(ws, this.hub, this.baseUrl));
      }
      case "/ws/host": {
        if (!this.checks.hasBearer(req)) return refuse("401 Unauthorized");
        const sessionId = sessionIdHeader(req);
        if (!sessionId) return refuse("400 Bad Request");
        const session = this.hub.get(sessionId);
        if (!session) return refuse("404 Not Found");
        return accept((ws) => {
          const client = new HostRpcClient(ws, () => session.detachHostClient(client));
          session.attachHostClient(client);
        });
      }
      case "/ws/ui": {
        const refusal = this.checks.socketRefusal(req);
        if (refusal) return refuse(`${refusal.status} ${refusal.error}`);
        return accept((ws) => this.ui.connect(ws));
      }
      default:
        return false;
    }
  }

  close(): void {
    this.hub.close();
    this.sockets.close();
  }
}
