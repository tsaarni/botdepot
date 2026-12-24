/**
 * The server's one listener: `listen.address` (default `127.0.0.1:5173`). Plain HTTP by default;
 * HTTPS with a pinned certificate when `listen.insecure` is `false`.
 * Shared by `botdepot serve` and the Vite plugin.
 */
import { createServer as createHttpServer, type RequestListener, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import os from "node:os";
import { formatAuth } from "../../protocol/connect.ts";
import type { ConnectInfo } from "../../protocol/ws-ui.ts";
import { cliCommand, packageVersion } from "../../shared/cli-command.ts";
import { tildePath } from "../../shared/host-fs.ts";
import { configDir, serverConfigPath, stateDir } from "../../shared/paths.ts";
import type { AppConfig } from "../base/config.ts";
import {
  formatListenUrl,
  formatUrlHost,
  isLoopbackHost,
  type ListenAddress,
  parseListenAddress,
} from "./listen-address.ts";
import { detectConnectHosts, type GeneratedCertificate, loadOrCreateCertificate } from "./tls.ts";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 5173;

/** Where and how the server listens, with the credentials agents attach with. */
export interface ListenerSetup {
  host: string;
  port: number;
  token: string;
  /** Set when the listener serves HTTPS. */
  tls?: GeneratedCertificate;
}

/**
 * Resolve the listener: `override` (`--listen`) > `BOTDEPOT_LISTEN` > `listen.address` >
 * `127.0.0.1:5173`. Throws when `config` has no `auth.token`; call `ensureAuthToken` first.
 */
export function resolveListener(
  config: AppConfig,
  opts: { override?: ListenAddress } = {},
): ListenerSetup {
  const envListen = process.env.BOTDEPOT_LISTEN?.trim();
  const address =
    opts.override ??
    (envListen
      ? parseListenAddress(envListen)
      : config.listen?.address
        ? parseListenAddress(config.listen.address)
        : { host: DEFAULT_HOST });
  const host = address.host;
  const port = address.port ?? DEFAULT_PORT;
  const token = config.auth?.token;
  if (!token) throw new Error("config.yaml has no auth.token");
  if (config.listen?.insecure ?? true) return { host, port, token };
  return { host, port, token, tls: loadOrCreateCertificate({ tls: config.listen?.tls }) };
}

export function createListenerServer(setup: ListenerSetup, handler: RequestListener): Server {
  return setup.tls
    ? createHttpsServer({ key: setup.tls.keyPem, cert: setup.tls.certPem }, handler)
    : createHttpServer(handler);
}

/** The URL this host reaches the bound listener at, for `server.json` and session links. */
export function localUrl(setup: ListenerSetup, boundHost: string, boundPort: number): string {
  return formatListenUrl(boundHost, boundPort, setup.tls ? "https" : "http");
}

/** The `attach --connect` URLs and `--auth` value for the bound listener. */
export function listenerConnectInfo(
  setup: ListenerSetup,
  boundHost: string,
  boundPort: number,
): ConnectInfo {
  const scheme = setup.tls ? "https" : "http";
  const loopbackOnly = isLoopbackHost(boundHost);
  const hosts = loopbackOnly ? [boundHost] : detectConnectHosts(boundHost);
  return {
    urls: hosts.map((h) => `${scheme}://${formatUrlHost(h)}:${boundPort}`),
    auth: setup.tls ? formatAuth(setup.token, setup.tls.fingerprint) : setup.token,
    tls: Boolean(setup.tls),
    insecure: !setup.tls && !loopbackOnly,
    loopbackOnly,
    discoveryFile: tildePath(serverConfigPath(), os.homedir()),
  };
}

/** The browser login URLs, without the token: `url`, plus the network URLs off loopback. */
export function loginUrls(url: string, info: ConnectInfo): string[] {
  return [...new Set([url, ...(info.loopbackOnly ? [] : info.urls)])];
}

/**
 * Startup log lines: version, listening URL, the browser login links with `token`, config/state
 * directories, and remote attach info.
 */
export function listenerLogLines(url: string, info: ConnectInfo, token: string): string[] {
  const home = os.homedir();
  const row = (label: string, value: string) => `  ${`${label}:`.padEnd(9)}${value}`;
  return [
    `BotDepot ${packageVersion}`,
    row("Listen", url),
    ...loginUrls(url, info).map((u) => row("Login", `${u}/?token=${encodeURIComponent(token)}`)),
    row("Config", tildePath(configDir(), home)),
    row("State", tildePath(stateDir(), home)),
    ...(info.loopbackOnly
      ? []
      : info.urls.map((u) =>
          row("Attach", `${cliCommand} attach --connect ${u} --auth ${info.auth} -- <agent>`),
        )),
    ...(info.insecure
      ? [
          row(
            "Warning",
            "plain HTTP on a network address; the token and all traffic are unencrypted",
          ),
        ]
      : []),
  ];
}
