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
 * Read `server.json` from the config directory (`overrideDir`, else `configDir()`) for CLI
 * commands. Throws when the server is not running there.
 */
export function discoverServerConfig(overrideDir?: string): DiscoveredServer {
  const dir = configDir(overrideDir);
  const file = path.join(dir, "server.json");
  if (!existsSync(file)) {
    throw new Error(`No BotDepot server found: ${file} does not exist.\nStart the server first.`);
  }
  return { config: JSON.parse(readFileSync(file, "utf8")) as ServerConfig, file, configDir: dir };
}
