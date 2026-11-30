/** Standalone production server (`botdepot serve`) on one listener, `127.0.0.1:5173` by default. */
import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { loadConfig } from "./config.ts";
import { type ListenAddress, parseListenAddress } from "./listen.ts";
import {
  createListenerServer,
  listenerConnectInfo,
  listenerLogLines,
  localUrl,
  resolveListener,
} from "./listener.ts";
import { Server } from "./server.ts";
import { removeServerConfig, writeServerConfig } from "./store.ts";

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
  /** `--listen <host[:port]>`, over `BOTDEPOT_LISTEN` and `listen.address`. */
  listen?: ListenAddress;
  configDir?: string;
  rotateCredentials: boolean;
}

export function parseServeArgs(argv: string[]): ServeArgs {
  let listen: ListenAddress | undefined;
  let configDir: string | undefined;
  let rotateCredentials = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--listen") {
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

  return { listen, configDir, rotateCredentials };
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
  const setup = resolveListener(config, {
    override: parsedArgs.listen,
    rotate: parsedArgs.rotateCredentials,
  });
  const backend = new Server(setup.token, config);
  const pid = process.pid;

  const httpServer = createListenerServer(setup, (req, res) => {
    void backend
      .handleApi(req, res)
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
    if (!backend.handleUpgrade(req, socket, head)) {
      socket.destroy();
    }
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(setup.port, setup.host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const addr = httpServer.address() as AddressInfo | null;
  const boundHost = addr?.address ?? setup.host;
  const boundPort = addr?.port ?? setup.port;
  const url = localUrl(setup, boundHost, boundPort);
  backend.setBaseUrl(url);
  backend.setListenHost(boundHost);
  const info = listenerConnectInfo(setup, boundHost, boundPort);
  backend.setConnectInfo(info);
  const file = writeServerConfig({
    url,
    token: setup.token,
    ...(setup.tls ? { fingerprint: setup.tls.fingerprint } : {}),
    pid,
  });
  for (const line of listenerLogLines(url, info)) console.error(line);
  console.error(`server.json -> ${file}`);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    backend.close();
    removeServerConfig(pid);
  };

  const shutdown = () => {
    cleanup();
    httpServer.close(() => process.exit(0));
  };

  httpServer.once("close", cleanup);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
