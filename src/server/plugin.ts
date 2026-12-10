/**
 * Vite plugin mounting BotDepot on Vite's own server, which it sets up as the one listener
 * (`listen.address` or `BOTDEPOT_LISTEN`, `127.0.0.1:5173` by default).
 */
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Plugin } from "vite";
import { configDir } from "../shared/paths.ts";
import { type AppConfig, loadConfig } from "./config.ts";
import { isLoopbackHost } from "./listen.ts";
import {
  type ListenerSetup,
  listenerConnectInfo,
  listenerLogLines,
  localUrl,
  resolveListener,
} from "./listener.ts";
import { Server } from "./server.ts";
import { ensureAuthToken } from "./settings-file.ts";
import { removeServerConfig, writeServerConfig } from "./store.ts";

export function botdepotPlugin(): Plugin {
  let config: AppConfig;
  let setup: ListenerSetup;
  return {
    name: "botdepot:server",
    config(userConfig) {
      ensureAuthToken(path.join(configDir(), "config.yaml"));
      config = loadConfig();
      setup = resolveListener(config);
      return {
        server: {
          host: setup.host,
          // Browser tests pass their own free port.
          port: userConfig.server?.port ?? setup.port,
          ...(setup.tls ? { https: { key: setup.tls.keyPem, cert: setup.tls.certPem } } : {}),
          // On a network address every route answers whatever name the host is reached by, as
          // the server's own Host check does; on loopback Vite keeps blocking other names.
          ...(isLoopbackHost(setup.host) ? {} : { allowedHosts: true as const }),
        },
      };
    },
    configureServer(viteServer) {
      const backend = new Server(setup.token, config);
      const pid = process.pid;

      const httpServer = viteServer.httpServer;
      if (!httpServer) return;

      viteServer.middlewares.use((req, res, next) => {
        void backend
          .handleApi(req, res)
          .then((handled) => {
            if (!handled) next();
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
        backend.handleUpgrade(req, socket, head);
      });

      httpServer.once("listening", () => {
        const addr = httpServer.address() as AddressInfo | null;
        const boundHost = addr?.address ?? setup.host;
        const boundPort = addr?.port ?? setup.port;
        const url = localUrl(setup, boundHost, boundPort);
        backend.setBaseUrl(url);
        backend.setListenHost(boundHost);
        const info = listenerConnectInfo(setup, boundHost, boundPort);
        backend.setConnectInfo(info);
        writeServerConfig({
          url,
          token: setup.token,
          ...(setup.tls ? { fingerprint: setup.tls.fingerprint } : {}),
          pid,
        });
        for (const line of listenerLogLines(url, info)) viteServer.config.logger.info(line);
      });

      const cleanup = () => {
        backend.close();
        removeServerConfig(pid);
      };

      httpServer.once("close", cleanup);
      process.once("SIGINT", () => {
        cleanup();
        process.exit(0);
      });
      process.once("SIGTERM", () => {
        cleanup();
        process.exit(0);
      });
    },
  };
}
