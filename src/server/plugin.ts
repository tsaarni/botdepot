/** Vite plugin mounting BotDepot on local HTTP (127.0.0.1) + optional network HTTPS via `--listen`/`BOTDEPOT_LISTEN`. */
import { randomBytes } from "node:crypto";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import type { Plugin } from "vite";
import { formatAuth } from "../protocol/connect.ts";
import { loadConfig } from "./config.ts";
import { formatHostPort, formatListenUrl, formatUrlHost, parseListenAddress } from "./listen.ts";
import { type ListenerContext, Server } from "./server.ts";
import { removeServerConfig, writeServerConfig } from "./store.ts";
import { detectConnectHosts, loadOrCreateServerCredentials } from "./tls.ts";

const DEFAULT_HTTPS_PORT = 5174;

export function botdepotPlugin(): Plugin {
  return {
    name: "botdepot:server",
    configureServer(viteServer) {
      const config = loadConfig();
      const envListenRaw = process.env.BOTDEPOT_LISTEN?.trim();
      const httpsParsed = envListenRaw
        ? parseListenAddress(envListenRaw)
        : config.listen?.address
          ? parseListenAddress(config.listen.address)
          : undefined;

      const creds = httpsParsed
        ? loadOrCreateServerCredentials({
            tls: config.listen?.tls,
            token: config.auth?.token,
            rotate: process.env.BOTDEPOT_ROTATE_CREDENTIALS === "1",
          })
        : undefined;
      const token = creds?.token ?? config.auth?.token ?? randomBytes(32).toString("base64url");
      const backend = new Server(token, config);
      const pid = process.pid;

      const httpServer = viteServer.httpServer;
      if (!httpServer) return;

      const localCtx: ListenerContext = {
        allowAgents: true,
        allowUi: true,
        allowLaunch: true,
        listenHost: "127.0.0.1",
      };

      viteServer.middlewares.use((req, res, next) => {
        void backend
          .handleApi(req, res, localCtx)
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
        backend.handleUpgrade(req, socket, head, localCtx);
      });

      let httpsServer: HttpsServer | undefined;

      httpServer.once("listening", () => {
        const addr = httpServer.address() as AddressInfo | null;
        const localPort = addr?.port ?? 5173;
        const localUrl = formatListenUrl("127.0.0.1", localPort, "http");
        backend.setBaseUrl(localUrl);
        const file = writeServerConfig({ url: localUrl, token, pid });
        viteServer.config.logger.info(`  botdepot server.json -> ${file}`);

        if (!httpsParsed || !creds) return;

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
              if (!handled) viteServer.middlewares(req, res);
            })
            .catch((err) => {
              if (!res.headersSent) {
                res.statusCode = 500;
                res.setHeader("content-type", "application/json");
                res.end(
                  JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
                );
              }
            });
        });

        httpsServer.on("upgrade", (req, socket, head) => {
          if (!backend.handleUpgrade(req, socket, head, httpsCtx)) {
            socket.destroy();
          }
        });

        httpsServer.on("error", (err) => {
          viteServer.config.logger.error(
            `  botdepot HTTPS listener error: ${err instanceof Error ? err.message : String(err)}`,
          );
        });

        httpsServer.listen(httpsPort, httpsParsed.host, () => {
          const hAddr = httpsServer?.address() as AddressInfo | null;
          const boundHost = hAddr?.address ?? httpsParsed.host;
          const boundPort = hAddr?.port ?? httpsPort;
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

          viteServer.config.logger.info(
            `  botdepot HTTPS -> https://${formatHostPort(boundHost, boundPort)}`,
          );
          for (const connectUrl of connectUrls) {
            viteServer.config.logger.info(
              `  botdepot attach -> botdepot attach --connect ${connectUrl} --auth ${auth} -- <agent>`,
            );
          }
        });
      });

      const cleanup = () => {
        httpsServer?.close();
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
