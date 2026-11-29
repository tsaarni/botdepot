/** XDG-compliant config and state directory resolution plus `server.json` discovery. */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ServerConfig } from "../protocol/server-config.ts";

/** Config directory for `server.json`: explicit override > env > $XDG_CONFIG_HOME/botdepot > ~/.config/botdepot. */
export function configDir(override?: string): string {
  if (override) return path.resolve(override);
  if (process.env.BOTDEPOT_CONFIG_DIR) return path.resolve(process.env.BOTDEPOT_CONFIG_DIR);
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdgConfig, "botdepot");
}

/** State directory for session logs/snapshots: env > $XDG_STATE_HOME/botdepot > ~/.local/state/botdepot. */
export function stateDir(): string {
  if (process.env.BOTDEPOT_STATE_DIR) return path.resolve(process.env.BOTDEPOT_STATE_DIR);
  const xdgState = process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  return path.join(xdgState, "botdepot");
}

export function serverConfigPath(override?: string): string {
  return path.join(configDir(override), "server.json");
}

export function sessionsDir(): string {
  return path.join(stateDir(), "sessions");
}

export interface DiscoveredServer {
  config: ServerConfig;
  file: string;
  configDir: string;
}

/**
 * Discover `server.json` for CLI commands:
 * 1. Explicit `--config-dir` or `$BOTDEPOT_CONFIG_DIR`
 * 2. Walk up from `startDir` looking for `.botdepot/server.json`
 * 3. Fall back to `$XDG_CONFIG_HOME/botdepot/server.json` (`~/.config/botdepot/server.json`)
 */
export function discoverServerConfig(startDir: string, overrideDir?: string): DiscoveredServer {
  const explicitDir = overrideDir ?? process.env.BOTDEPOT_CONFIG_DIR;
  if (explicitDir) {
    const resolvedDir = path.resolve(explicitDir);
    const file = path.join(resolvedDir, "server.json");
    if (existsSync(file)) {
      return {
        config: JSON.parse(readFileSync(file, "utf8")) as ServerConfig,
        file,
        configDir: resolvedDir,
      };
    }
    throw new Error(`No server.json found at ${file}.\nStart the server first with \`pnpm dev\`.`);
  }

  for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
    const localDir = path.join(dir, ".botdepot");
    const localFile = path.join(localDir, "server.json");
    if (existsSync(localFile)) {
      return {
        config: JSON.parse(readFileSync(localFile, "utf8")) as ServerConfig,
        file: localFile,
        configDir: localDir,
      };
    }
    if (path.dirname(dir) === dir) break;
  }

  const defaultDir = configDir();
  const defaultFile = path.join(defaultDir, "server.json");
  if (existsSync(defaultFile)) {
    return {
      config: JSON.parse(readFileSync(defaultFile, "utf8")) as ServerConfig,
      file: defaultFile,
      configDir: defaultDir,
    };
  }

  throw new Error(
    `No botdepot server found (checked .botdepot/server.json and ${defaultFile}).\nStart the server first with \`pnpm dev\`.`,
  );
}
