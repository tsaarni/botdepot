/** The routes behind the web UI itself: settings, the launch dialog's directories, and the animation frame. */
import os from "node:os";
import path from "node:path";
import {
  ANIMATION_FRAME_URL,
  type DirListResponse,
  type SettingsResponse,
} from "../../protocol/rest-api.ts";
import { tildePath } from "../../shared/host-fs.ts";
import { configDir } from "../../shared/paths.ts";
import { builtinAgents } from "../agent/agent-commands.ts";
import { type AppConfig, loadConfig } from "../base/config.ts";
import { listSubdirectories, resolveHomePath } from "../base/home-path.ts";
import { agentInstructions } from "../prompts/prompts.ts";
import { animationFramePage } from "./animation-frame.ts";
import type { Route } from "./request-checks.ts";
import { readJsonBody } from "./requests.ts";
import { rawFileHeaders, sendFile, sendJson } from "./responses.ts";
import { readSettings, writeSettings } from "./settings-file.ts";

/**
 * `config` returns the config in use, and `applyConfig` puts a saved one to use. `startConfig` is
 * what the server started with: its listener and auth settings stay until a restart.
 */
export function appRoutes(opts: {
  startConfig: AppConfig;
  config: () => AppConfig;
  applyConfig: (config: AppConfig) => void;
}): Route[] {
  const settingsFile = path.join(configDir(), "config.yaml");
  return [
    {
      method: "GET",
      pattern: /^\/api\/settings$/,
      access: "ui",
      handle: (_req, res) => {
        sendJson(res, 200, settingsResponse(settingsFile, opts.startConfig));
      },
    },
    {
      method: "PUT",
      pattern: /^\/api\/settings$/,
      access: "ui",
      handle: async (req, res) => {
        try {
          writeSettings(settingsFile, await readJsonBody(req));
          opts.applyConfig(loadConfig());
          sendJson(res, 200, settingsResponse(settingsFile, opts.startConfig));
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
        }
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/dirs$/,
      access: "ui",
      handle: (_req, res, _params, url) => {
        if (!opts.config().launch.enabled) {
          sendJson(res, 403, { error: "Forbidden" });
          return;
        }
        const raw = url.searchParams.get("path") ?? "";
        const dir = resolveHomePath(raw);
        if (!dir) {
          sendJson(res, 400, { error: "Path must be absolute or start with ~/." });
          return;
        }
        sendJson(res, 200, { path: raw, names: listSubdirectories(dir) } satisfies DirListResponse);
      },
    },
    {
      method: "GET",
      pattern: new RegExp(`^${ANIMATION_FRAME_URL}$`),
      access: "raw",
      handle: (_req, res) => {
        const page = { mimeType: "text/html", inlineAllowed: true, fileName: "animation.html" };
        sendFile(res, rawFileHeaders(page), animationFramePage());
      },
    },
  ];
}

function settingsResponse(file: string, startConfig: AppConfig): SettingsResponse {
  const saved = loadConfig();
  return {
    settings: readSettings(file),
    builtinAgents: Object.entries(builtinAgents).map(([id, agent]) => ({ id, ...agent })),
    displayPath: tildePath(file, os.homedir()),
    builtinInstructions: { mcp: agentInstructions("mcp"), cli: agentInstructions("cli") },
    restartNeeded:
      JSON.stringify([saved.listen, saved.auth]) !==
      JSON.stringify([startConfig.listen, startConfig.auth]),
  };
}
