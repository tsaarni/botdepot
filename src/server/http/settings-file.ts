/**
 * Read and write the `config.yaml` settings the web UI's settings page edits. A save rewrites only
 * the sections that changed, so comments elsewhere in the file stay.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Document, isMap, parseDocument } from "yaml";
import { z } from "zod";
import { generateToken } from "../../protocol/connect.ts";
import type { Settings } from "../../protocol/rest-api.ts";
import { resolveAgentCommands } from "../agent/agent-commands.ts";
import {
  type AppConfig,
  agentConfigSchema,
  appConfigSchema,
  defaultConfig,
  teamChatLimitsSchema,
  uiConfigSchema,
} from "../base/config.ts";

/** The `PUT /api/settings` body. */
const settingsSchema = z.object({
  agents: z.array(agentConfigSchema.extend({ id: z.string() })),
  prompts: z.object({
    instructions: z.object({ enabled: z.boolean(), additions: z.string().optional() }),
  }),
  tools: z.enum(["mcp", "cli"]),
  launch: z.boolean(),
  ui: uiConfigSchema,
  teamChat: teamChatLimitsSchema,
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
  const additions = next.prompts.instructions.additions?.trim();
  const { listen } = next;
  const sections: [keyof Settings, keyof AppConfig, unknown][] = [
    ["agents", "agents", Object.fromEntries(next.agents.map(({ id, ...entry }) => [id, entry]))],
    [
      "prompts",
      "prompts",
      {
        instructions: {
          enabled: next.prompts.instructions.enabled,
          additions: additions ? `${additions}\n` : undefined,
        },
      },
    ],
    ["tools", "tools", next.tools],
    ["launch", "launch", { enabled: next.launch }],
    ["ui", "ui", next.ui],
    ["teamChat", "teamChat", { limits: next.teamChat }],
    [
      "listen",
      "listen",
      {
        address: listen.address || undefined,
        tls: { cert: listen.tlsCert || undefined, key: listen.tlsKey || undefined },
        insecure: listen.insecure,
      },
    ],
    ["authToken", "auth", { token: next.authToken || undefined }],
  ];
  for (const [key, yamlKey, full] of sections) {
    if (isDeepStrictEqual(current[key], next[key])) continue;
    const value = withoutDefaults(full, SECTION_DEFAULTS[yamlKey]);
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

/** What each section holds when it is absent from `config.yaml`. */
const SECTION_DEFAULTS = { ...defaultConfig, listen: { insecure: true, tls: {} }, auth: {} };

/**
 * `value` without the `undefined` fields and those equal to `defaults`, recursing while
 * `defaults` is an object; `undefined` when nothing is left.
 */
function withoutDefaults(value: unknown, defaults: unknown): unknown {
  if (isDeepStrictEqual(value, defaults)) return undefined;
  if (!isObject(value) || !isObject(defaults)) return value;
  const fields = Object.entries(value).flatMap(([key, field]) => {
    const kept = field === undefined ? undefined : withoutDefaults(field, defaults[key]);
    return kept === undefined ? [] : [[key, kept]];
  });
  return fields.length > 0 ? Object.fromEntries(fields) : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
