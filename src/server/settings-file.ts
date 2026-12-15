/**
 * Read and write the `config.yaml` settings the web UI's settings page edits. A save rewrites only
 * the sections that changed, so comments elsewhere in the file stay.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Document, isMap, parseDocument } from "yaml";
import { z } from "zod";
import type { AgentSettings, Settings } from "../protocol/rest-api.ts";
import { resolveAgentCommands } from "./agent-commands.ts";
import { type AppConfig, appConfigSchema, defaultConfig } from "./config.ts";
import { generateToken } from "./tls.ts";

/** The `PUT /api/settings` body. */
const settingsSchema = z.object({
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      command: z.string().optional(),
      args: z.array(z.string()).optional(),
      env: z.record(z.string(), z.string()).optional(),
    }),
  ),
  prompts: z.object({
    instructions: z.object({ enabled: z.boolean(), additions: z.string().optional() }),
  }),
  tools: z.enum(["mcp", "cli"]),
  launch: z.boolean(),
  ui: z.object({
    colorScheme: z.enum(["system", "light", "dark"]),
    lineEditing: z.enum(["readline", "browser"]),
    workSteps: z.enum(["folded", "steps", "tools"]).default("steps"),
  }),
  teamChat: z.object({
    posts: z.number().int().min(0),
    minutes: z.number().int().min(0),
  }),
  listen: z.object({
    address: z.string().optional(),
    tlsCert: z.string().optional(),
    tlsKey: z.string().optional(),
    insecure: z.boolean(),
  }),
  authToken: z.string().optional(),
});

/** The settings in `file`, as written there; defaults when it does not exist. Throws when invalid. */
export function readSettings(file: string): Settings {
  return settingsOf(appConfigSchema.parse(readDocument(file).toJS() ?? {}));
}

/**
 * Validate `input` as settings and save it to `file`. Throws with a readable message when it is
 * invalid, and then leaves the file as it was.
 */
export function writeSettings(file: string, input: unknown): void {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  const next = parsed.data;
  const ids = new Set<string>();
  for (const agent of next.agents) {
    if (ids.has(agent.id)) throw new Error(`Agent id "${agent.id}" is used twice`);
    ids.add(agent.id);
  }

  const doc = readDocument(file);
  const current = readSettings(file);
  const sections: [keyof Settings, string, unknown][] = [
    ["agents", "agents", agentsSection(next.agents)],
    ["prompts", "prompts", promptsSection(next.prompts)],
    ["tools", "tools", next.tools === "mcp" ? undefined : next.tools],
    ["launch", "launch", next.launch ? undefined : { enabled: false }],
    ["ui", "ui", uiSection(next.ui)],
    ["teamChat", "teamChat", teamChatSection(next.teamChat)],
    ["listen", "listen", listenSection(next.listen)],
    ["authToken", "auth", next.authToken ? { token: next.authToken } : undefined],
  ];
  for (const [key, yamlKey, value] of sections) {
    if (isDeepStrictEqual(current[key], next[key])) continue;
    if (value === undefined) doc.delete(yamlKey);
    else doc.set(yamlKey, doc.createNode(value));
  }

  const result = appConfigSchema.safeParse(doc.toJS() ?? {});
  if (!result.success) throw new Error(z.prettifyError(result.error));
  resolveAgentCommands(result.data.agents);

  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, doc.toString(), { mode: 0o600 });
  // The file can hold the auth token.
  chmodSync(file, 0o600);
}

/**
 * Generate `auth.token` into `file` when it has none, keeping the rest of the file. The server
 * calls it at startup, so the token has one home that the settings page shows.
 */
export function ensureAuthToken(file: string): void {
  const doc = readDocument(file);
  if (doc.getIn(["auth", "token"])) return;
  doc.setIn(["auth", "token"], generateToken());
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, doc.toString(), { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** The `ui` section without its defaults, or `undefined` when every value is the default. */
function uiSection(ui: Settings["ui"]): Record<string, string> | undefined {
  const section = {
    ...(ui.colorScheme === "system" ? {} : { colorScheme: ui.colorScheme }),
    ...(ui.lineEditing === "readline" ? {} : { lineEditing: ui.lineEditing }),
    ...(ui.workSteps === "steps" ? {} : { workSteps: ui.workSteps }),
  };
  return Object.keys(section).length > 0 ? section : undefined;
}

/** The `teamChat` section without its defaults, or `undefined` when every value is the default. */
function teamChatSection(teamChat: Settings["teamChat"]): Record<string, unknown> | undefined {
  const defaults = defaultConfig.teamChat.limits;
  const limits = {
    ...(teamChat.posts === defaults.posts ? {} : { posts: teamChat.posts }),
    ...(teamChat.minutes === defaults.minutes ? {} : { minutes: teamChat.minutes }),
  };
  return Object.keys(limits).length > 0 ? { limits } : undefined;
}

/** The `prompts` section without its defaults, or `undefined` when every value is the default. */
function promptsSection(prompts: Settings["prompts"]): Record<string, unknown> | undefined {
  const additions = prompts.instructions.additions?.trim();
  const instructions = {
    ...(prompts.instructions.enabled ? {} : { enabled: false }),
    ...(additions ? { additions: `${additions}\n` } : {}),
  };
  return Object.keys(instructions).length > 0 ? { instructions } : undefined;
}

function readDocument(file: string): Document {
  if (!existsSync(file)) return new Document({});
  const doc = parseDocument(readFileSync(file, "utf8"));
  if (doc.errors.length > 0) throw new Error(`config.yaml: ${doc.errors[0].message}`);
  return isMap(doc.contents) ? doc : new Document({});
}

function settingsOf(config: AppConfig): Settings {
  const listen = config.listen;
  return {
    agents: Object.entries(config.agents).map(([id, entry]) => ({ id, ...entry })),
    prompts: {
      instructions: {
        enabled: config.prompts.instructions.enabled,
        ...(config.prompts.instructions.additions
          ? { additions: config.prompts.instructions.additions }
          : {}),
      },
    },
    tools: config.tools,
    launch: config.launch.enabled,
    ui: config.ui,
    teamChat: config.teamChat.limits,
    listen: {
      ...(listen?.address ? { address: listen.address } : {}),
      ...(listen?.tls?.cert ? { tlsCert: listen.tls.cert } : {}),
      ...(listen?.tls?.key ? { tlsKey: listen.tls.key } : {}),
      insecure: listen?.insecure ?? true,
    },
    ...(config.auth?.token ? { authToken: config.auth.token } : {}),
  };
}

function agentsSection(agents: AgentSettings[]): Record<string, unknown> | undefined {
  if (agents.length === 0) return undefined;
  return Object.fromEntries(agents.map(({ id, ...entry }) => [id, entry]));
}

function listenSection(listen: Settings["listen"]): Record<string, unknown> | undefined {
  const section = {
    ...(listen.address ? { address: listen.address } : {}),
    ...(listen.tlsCert || listen.tlsKey
      ? { tls: { cert: listen.tlsCert || undefined, key: listen.tlsKey || undefined } }
      : {}),
    ...(listen.insecure ? {} : { insecure: false }),
  };
  return Object.keys(section).length > 0 ? section : undefined;
}
