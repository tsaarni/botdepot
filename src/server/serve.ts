/** Standalone production server (`botdepot serve`): local HTTP on 127.0.0.1 + optional HTTPS via `--listen`. */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { formatAuth } from "../protocol/connect.ts";
import { loadConfig } from "./config.ts";
import {
  formatHostPort,
  formatListenUrl,
  formatUrlHost,
  type ListenAddress,
  parseListenAddress,
} from "./listen.ts";
import { type ListenerContext, Server } from "./server.ts";
import { removeServerConfig, writeServerConfig } from "./store.ts";
import { detectConnectHosts, loadOrCreateServerCredentials } from "./tls.ts";

const DEFAULT_LOCAL_PORT = 5173;
const DEFAULT_HTTPS_PORT = 5174;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

function resolveDistDir(): string {
  if (existsSync(path.join(import.meta.dirname, "index.html"))) {
    return import.meta.dirname;
  }
  return path.resolve(import.meta.dirname, "../../dist");
}

export interface ServeArgs {
  port: number;
  listen?: ListenAddress;
  configDir?: string;
  rotateCredentials: boolean;
}

export function parseServeArgs(argv: string[]): ServeArgs {
  let port = DEFAULT_LOCAL_PORT;
  let listen: ListenAddress | undefined;
  let configDir: string | undefined;
  let rotateCredentials = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for --port");
      port = Number(value);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid port: ${value}`);
      }
    } else if (arg.startsWith("--port=")) {
      port = Number(arg.slice("--port=".length));
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid port: ${arg}`);
      }
    } else if (arg === "--listen") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for --listen");
      listen = parseListenAddress(value);
    } else if (arg.startsWith("--listen=")) {
      listen = parseListenAddress(arg.slice("--listen=".length));
    } else if (arg === "--config-dir") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for --config-dir");
      configDir = value;
    } else if (arg.startsWith("--config-dir=")) {
      configDir = arg.slice("--config-dir=".length);
    } else if (arg === "--rotate-credentials") {
      rotateCredentials = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { port, listen, configDir, rotateCredentials };
}

function serveStatic(distDir: string, req: IncomingMessage, res: ServerResponse): void {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    res.statusCode = 405;
    res.end("Method Not Allowed");
    return;
  }

  const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  const relPath = pathname.replace(/^\/+/, "");
  const candidate = path.resolve(distDir, relPath || "index.html");

  let target = path.join(distDir, "index.html");
  if (
    relPath &&
    candidate.startsWith(`${distDir}${path.sep}`) &&
    existsSync(candidate) &&
    statSync(candidate).isFile()
  ) {
    target = candidate;
  }

  if (!existsSync(target)) {
    res.statusCode = 500;
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(`Built web assets not found in ${distDir}. Run \`pnpm build\` first.`);
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.statusCode = 200;
  res.setHeader("content-type", MIME_TYPES[ext] ?? "application/octet-stream");
  if (target.startsWith(path.join(distDir, "assets") + path.sep)) {
    res.setHeader("cache-control", "public, max-age=31536000, immutable");
  } else {
    res.setHeader("cache-control", "no-cache");
  }
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(readFileSync(target));
}

export async function runServe(argv: string[]): Promise<void> {
  const parsedArgs = parseServeArgs(argv);
  if (parsedArgs.configDir) {
    process.env.BOTDEPOT_CONFIG_DIR = path.resolve(parsedArgs.configDir);
  }

  const distDir = resolveDistDir();
  const indexHtml = path.join(distDir, "index.html");
  if (!existsSync(indexHtml)) {
    throw new Error(`Missing built SPA at ${indexHtml}. Run \`pnpm build\` first.`);
  }

  const config = loadConfig();

  // Resolve optional HTTPS network listener: CLI --listen > BOTDEPOT_LISTEN > config.listen.address
  const envListenRaw = process.env.BOTDEPOT_LISTEN?.trim();
  const httpsParsed =
    parsedArgs.listen ??
    (envListenRaw
      ? parseListenAddress(envListenRaw)
      : config.listen?.address
        ? parseListenAddress(config.listen.address)
        : undefined);

  const creds = httpsParsed
    ? loadOrCreateServerCredentials({
        tls: config.listen?.tls,
        token: config.auth?.token,
        rotate: parsedArgs.rotateCredentials,
      })
    : undefined;
  const token = creds?.token ?? config.auth?.token ?? randomBytes(32).toString("base64url");
  const backend = new Server(token, config);
  const pid = process.pid;

  // Local loopback HTTP listener (always active for warning-free local browser + local server.json).
  const localCtx: ListenerContext = {
    allowAgents: true,
    allowUi: true,
    allowLaunch: true,
    listenHost: "127.0.0.1",
  };
  const httpServer = createHttpServer((req, res) => {
    void backend
      .handleApi(req, res, localCtx)
      .then((handled) => {
        if (!handled) serveStatic(distDir, req, res);
      })
      .catch((err) => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      });
  });

  httpServer.on("upgrade", (req, socket, head) => {
    if (!backend.handleUpgrade(req, socket, head, localCtx)) {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(parsedArgs.port, "127.0.0.1", () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const localAddr = httpServer.address() as AddressInfo | null;
  const localPort = localAddr?.port ?? parsedArgs.port;
  const localUrl = formatListenUrl("127.0.0.1", localPort, "http");
  backend.setBaseUrl(localUrl);
  const file = writeServerConfig({ url: localUrl, token, pid });
  console.error(`botdepot listening at ${localUrl}`);
  console.error(`server.json -> ${file}`);

  // Optional HTTPS listener for home network / remote agents + HTTPS Web UI.
  let httpsServer: HttpsServer | undefined;
  if (httpsParsed && creds) {
    const httpsPort = httpsParsed.port ?? DEFAULT_HTTPS_PORT;
    const httpsCtx: ListenerContext = {
      allowAgents: true,
      allowUi: true,
      allowLaunch: config.listen?.launch ?? false,
      listenHost: httpsParsed.host,
    };
    httpsServer = createHttpsServer({ key: creds.keyPem, cert: creds.certPem }, (req, res) => {
      void backend
        .handleApi(req, res, httpsCtx)
        .then((handled) => {
          if (!handled) serveStatic(distDir, req, res);
        })
        .catch((err) => {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          }
        });
    });

    httpsServer.on("upgrade", (req, socket, head) => {
      if (!backend.handleUpgrade(req, socket, head, httpsCtx)) {
        socket.destroy();
      }
    });

    await new Promise<void>((resolve, reject) => {
      httpsServer?.once("error", reject);
      httpsServer?.listen(httpsPort, httpsParsed.host, () => {
        httpsServer?.off("error", reject);
        resolve();
      });
    });

    const httpsAddr = httpsServer.address() as AddressInfo | null;
    const boundHost = httpsAddr?.address ?? httpsParsed.host;
    const boundPort = httpsAddr?.port ?? httpsPort;
    httpsCtx.listenHost = boundHost;

    const auth = formatAuth(creds.token, creds.fingerprint);
    const connectUrls = detectConnectHosts(boundHost).map(
      (h) => `https://${formatUrlHost(h)}:${boundPort}`,
    );

    backend.setConnectInfo({
      listen: formatHostPort(boundHost, boundPort),
      urls: connectUrls,
      auth,
    });

    console.error(`botdepot HTTPS listening on https://${formatHostPort(boundHost, boundPort)}`);
    for (const connectUrl of connectUrls) {
      console.error(`attach -> botdepot attach --connect ${connectUrl} --auth ${auth} -- <agent>`);
    }
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    backend.close();
    removeServerConfig(pid);
  };

  const shutdown = () => {
    cleanup();
    httpsServer?.close();
    httpServer.close(() => process.exit(0));
  };

  httpServer.once("close", cleanup);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
