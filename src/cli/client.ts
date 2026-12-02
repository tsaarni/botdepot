/** Shared zero-dependency REST client for CLI subcommands and `botdepot mcp` (local HTTP or pinned HTTPS). */
import {
  type ConnectionTarget,
  connectionFromServerConfig,
  parseConnection,
} from "../protocol/connect.ts";
import { discoverServerConfig } from "../shared/paths.ts";
import { pinnedHttpsRequest } from "./tls-client.ts";

export interface ClientOptions {
  cwd?: string;
  configDir?: string;
  sessionId?: string;
  connect?: string;
  auth?: string;
}

export interface SubmitArtifactInput {
  source: string;
  caption?: string;
}

export class ServerClient {
  /** From `--connect` and `--auth`, or from the discovered `server.json`. */
  readonly target: ConnectionTarget;
  readonly sessionId?: string;

  constructor(opts: ClientOptions = {}) {
    const connectRaw = opts.connect ?? process.env.BOTDEPOT_CONNECT?.trim();
    const authRaw = opts.auth ?? process.env.BOTDEPOT_AUTH?.trim();
    if (connectRaw || authRaw) {
      if (!connectRaw) {
        throw new Error(
          "Missing --connect <https://...|http://...> (or BOTDEPOT_CONNECT) when using --auth.",
        );
      }
      if (!authRaw) {
        throw new Error("Missing --auth <token>[.<fp>] (or BOTDEPOT_AUTH) when using --connect.");
      }
      this.target = parseConnection(connectRaw, authRaw);
    } else {
      const discovered = discoverServerConfig(opts.cwd ?? process.cwd(), opts.configDir);
      this.target = connectionFromServerConfig(discovered.config);
    }
    this.sessionId = opts.sessionId ?? process.env.BOTDEPOT_SESSION_ID;
  }

  get baseUrl(): string {
    return this.target.url;
  }

  private get token(): string {
    return this.target.token;
  }

  private async sendHttp(
    method: string,
    pathname: string,
    headers: Record<string, string>,
    body?: string,
  ): Promise<{ ok: boolean; status: number; statusText: string; text: string }> {
    const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
    if (this.target.secure) {
      const res = await pinnedHttpsRequest(this.target, { method, pathname: path, headers, body });
      return { ok: res.status >= 200 && res.status < 300, ...res };
    }
    const res = await fetch(`${this.baseUrl}${path}`, { method, headers, body });
    const text = await res.text();
    return { ok: res.ok, status: res.status, statusText: res.statusText, text };
  }

  async request<T = unknown>(
    method: string,
    pathname: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const res = await this.sendHttp(
      method,
      pathname,
      {
        authorization: `Bearer ${this.token}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...extraHeaders,
      },
      body !== undefined ? JSON.stringify(body) : undefined,
    );

    let data: unknown;
    try {
      data = res.text ? JSON.parse(res.text) : undefined;
    } catch {
      data = res.text;
    }

    if (!res.ok) {
      const detail = typeof data === "string" ? data : JSON.stringify(data);
      throw new Error(`HTTP ${res.status} ${res.statusText} (${method} ${pathname}): ${detail}`);
    }
    return data as T;
  }

  async submitArtifact<T = unknown>(
    kind: string,
    id: string,
    input: SubmitArtifactInput,
  ): Promise<T> {
    if (!this.sessionId) {
      throw new Error("Missing session ID (pass --session <id> or set BOTDEPOT_SESSION_ID).");
    }
    const pathname = `/api/sessions/${encodeURIComponent(this.sessionId)}/artifacts/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
    return this.request<T>("PUT", pathname, input);
  }

  async getGuide<T = unknown>(topic?: string): Promise<T> {
    const pathname = topic ? `/api/guides/${encodeURIComponent(topic)}` : "/api/guides";
    const headers = this.sessionId ? { "x-botdepot-session": this.sessionId } : undefined;
    return this.request<T>("GET", pathname, undefined, headers);
  }

  /** Forward one JSON-RPC message to `POST /api/mcp`; returns raw response text (empty for 202 notifications). */
  async forwardMcp(rawJsonLine: string): Promise<string> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (this.sessionId) {
      headers["x-botdepot-session"] = this.sessionId;
    }
    const res = await this.sendHttp("POST", "/api/mcp", headers, rawJsonLine);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}: ${res.text}`);
    }
    return res.text.trim();
  }
}
