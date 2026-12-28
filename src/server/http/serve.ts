/** Standalone production server (`botdepot serve`) on one listener, `127.0.0.1:5173` by default. */

import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { readOption } from "../../protocol/cli-option.ts";
import { type ListenAddress, parseListenAddress } from "./listen-address.ts";
import { createListenerServer, resolveListener } from "./listener.ts";
import { loadServerSettings, MountedBackend } from "./mounted-backend.ts";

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

/** The npm registry, which the About dialog's update check asks for the latest version. */
const NPM_REGISTRY = "https://registry.npmjs.org";

/**
 * The app page's Content-Security-Policy: scripts, media, frames, and requests only from
 * BotDepot itself (plus the npm registry), fonts from it or inlined, images from anywhere, and no
 * embedding in other sites.
 * `host` is the request's `Host`; its WebSocket origins are listed since older Safari does not count
 * them as `'self'`. Both schemes, since a proxy may end TLS before BotDepot. A host with unexpected
 * characters is left out, which only costs that Safari.
 */
export function appContentSecurityPolicy(host: string | undefined): string {
  const socket = host && /^[\w.:[\]-]+$/.test(host) ? ` ws://${host} wss://${host}` : "";
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src * data:",
    "font-src 'self' data:",
    "media-src 'self'",
    "frame-src 'self'",
    `connect-src 'self'${socket} ${NPM_REGISTRY}`,
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function resolveDistDir(): string {
  if (existsSync(path.join(import.meta.dirname, "index.html"))) {
    return import.meta.dirname;
  }
  return path.resolve(import.meta.dirname, "../../../dist");
}

interface ServeArgs {
  /** `--listen <host[:port]>`, over `BOTDEPOT_LISTEN` and `listen.address`. */
  listen?: ListenAddress;
  configDir?: string;
}

export function parseServeArgs(argv: string[]): ServeArgs {
  let listen: ListenAddress | undefined;
  let configDir: string | undefined;

  for (let i = 0; i < argv.length; ) {
    const listenOption = readOption(argv, i, "listen");
    const dirOption = readOption(argv, i, "config-dir");
    if (listenOption) listen = parseListenAddress(listenOption.value);
    else if (dirOption) configDir = dirOption.value;
    else throw new Error(`Unknown option: ${argv[i]}`);
    i = (listenOption ?? dirOption)?.next ?? i + 1;
  }

  return { listen, configDir };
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
  res.setHeader("x-content-type-options", "nosniff");
  if (ext === ".html") {
    res.setHeader("content-security-policy", appContentSecurityPolicy(req.headers.host));
  }
  if (target.startsWith(path.join(distDir, "assets") + path.sep)) {
    res.setHeader("cache-control", "private, max-age=31536000, immutable");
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

  const config = loadServerSettings();
  const setup = resolveListener(config, { override: parsedArgs.listen });
  const backend = new MountedBackend(setup, config);

  const httpServer = createListenerServer(setup, (req, res) =>
    backend.handle(req, res, () => serveStatic(distDir, req, res)),
  );

  httpServer.on("upgrade", (req, socket, head) => {
    if (!backend.server.handleUpgrade(req, socket, head)) {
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
  backend.announce(httpServer, (line) => console.error(line));

  const shutdown = () => {
    backend.close();
    httpServer.close(() => process.exit(0));
  };

  httpServer.once("close", () => backend.close());
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
