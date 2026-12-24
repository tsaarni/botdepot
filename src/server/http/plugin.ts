/**
 * Vite plugin mounting BotDepot on Vite's own server, which it sets up as the one listener
 * (`listen.address` or `BOTDEPOT_LISTEN`, `127.0.0.1:5173` by default).
 */
import type { Plugin } from "vite";
import type { AppConfig } from "../base/config.ts";
import { isLoopbackHost } from "./listen-address.ts";
import { type ListenerSetup, resolveListener } from "./listener.ts";
import { loadServerSettings, MountedBackend } from "./mounted-backend.ts";

export function botdepotPlugin(): Plugin {
  let config: AppConfig;
  let setup: ListenerSetup;
  return {
    name: "botdepot:server",
    config(userConfig) {
      config = loadServerSettings();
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
      const httpServer = viteServer.httpServer;
      if (!httpServer) return;
      const backend = new MountedBackend(setup, config);
      viteServer.middlewares.use((req, res, next) => backend.handle(req, res, next));
      httpServer.on("upgrade", (req, socket, head) => {
        backend.server.handleUpgrade(req, socket, head);
      });
      httpServer.once("listening", () => {
        backend.announce(httpServer, (line) => viteServer.config.logger.info(line));
      });
      httpServer.once("close", () => backend.close());
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.once(signal, () => {
          backend.close();
          process.exit(0);
        });
      }
    },
  };
}
