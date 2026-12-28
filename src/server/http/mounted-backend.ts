/** `MountedBackend`, the BotDepot `Server` on an HTTP listener, shared by `botdepot serve` and the Vite plugin. */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo, Server as NetServer } from "node:net";
import path from "node:path";
import { configDir } from "../../shared/paths.ts";
import { type AppConfig, loadConfig } from "../base/config.ts";
import { type ListenerSetup, listenerConnectInfo, listenerLogLines, localUrl } from "./listener.ts";
import { Server } from "./server.ts";
import { removeServerConfig, writeServerConfig } from "./server-config.ts";
import { ensureAuthToken } from "./settings-file.ts";

/** The settings, after creating the auth token on first start. */
export function loadServerSettings(): AppConfig {
  ensureAuthToken(path.join(configDir(), "config.yaml"));
  return loadConfig();
}

export class MountedBackend {
  readonly server: Server;
  private readonly setup: ListenerSetup;
  private closed = false;

  constructor(setup: ListenerSetup, config: AppConfig) {
    this.setup = setup;
    this.server = new Server(setup.token, config);
  }

  /**
   * Answers an API request or any request that is not logged in, or passes the request to `next`;
   * a failing API call answers 500.
   */
  handle(req: IncomingMessage, res: ServerResponse, next: () => void): void {
    void this.server
      .handleApi(req, res)
      .then((handled) => {
        if (!handled && !this.server.handlePage(req, res)) next();
      })
      // Also catches a throw from `next`: with a two-argument `then` it would be an unhandled
      // rejection, which stops the server.
      .catch((err) => {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      });
  }

  /**
   * Once `httpServer` listens: tells the backend its URL and address, writes `server.json` for the
   * CLI, and logs the addresses with `log`.
   */
  announce(httpServer: Pick<NetServer, "address">, log: (line: string) => void): void {
    const { setup } = this;
    const addr = httpServer.address() as AddressInfo | null;
    const boundHost = addr?.address ?? setup.host;
    const boundPort = addr?.port ?? setup.port;
    const url = localUrl(setup, boundHost, boundPort);
    const info = listenerConnectInfo(setup, boundHost, boundPort);
    this.server.setListener(url, info);
    this.server.setListenHost(boundHost);
    writeServerConfig({
      url,
      token: setup.token,
      ...(setup.tls ? { fingerprint: setup.tls.fingerprint } : {}),
      pid: process.pid,
    });
    for (const line of listenerLogLines(url, info, setup.token)) log(line);
  }

  /** Closes the backend and removes `server.json`; later calls do nothing. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.server.close();
    removeServerConfig(process.pid);
  }
}
