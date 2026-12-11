/** Server-wide Zod-validated configuration registry (loaded from `<configDir>/config.yaml`). */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { TOKEN_RE } from "../protocol/connect.ts";
import { configDir } from "../shared/paths.ts";
import { checkInstructionsTemplate } from "./prompts.ts";

export const listenTlsSchema = z
  .object({
    cert: z.string().min(1).optional(),
    key: z.string().min(1).optional(),
  })
  .refine((v) => Boolean(v.cert) === Boolean(v.key), {
    message: "Both listen.tls.cert and listen.tls.key must be specified together",
  });

export const listenConfigSchema = z
  .object({
    address: z.string().min(1).optional(),
    tls: listenTlsSchema.optional(),
    /**
     * Plain HTTP and WS without TLS (the default): the token and all traffic travel unencrypted,
     * which is fine on loopback. `false` serves HTTPS with `tls` or a generated certificate.
     */
    insecure: z.boolean().default(true),
  })
  .refine((v) => !(v.insecure && v.tls), {
    message: "listen.tls needs listen.insecure: false",
  });

/**
 * One `agents.<id>` entry: an agent the web UI can launch. A built-in id (`claude`, `kiro`, `agy`,
 * `pi`, `copilot`) fills in the fields not set; any other id needs `name` and `command`. `env` is set over
 * the server's environment when the agent starts.
 */
export const agentConfigSchema = z
  .object({
    name: z.string().min(1),
    command: z.string().min(1),
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()),
  })
  .partial()
  .strict();

export const authConfigSchema = z.object({
  token: z.string().regex(TOKEN_RE, "auth.token must be 16-128 letters and digits").optional(),
});

export const appConfigSchema = z.object({
  listen: listenConfigSchema.optional(),
  auth: authConfigSchema.optional(),
  agents: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]*$/), agentConfigSchema).default({}),
  /** Prompts BotDepot sends to agents. */
  prompts: z
    .object({
      /** The agent instructions each new session starts with. */
      instructions: z
        .object({
          enabled: z.boolean().default(true),
          /**
           * The user's own instructions template, which replaces the shipped
           * `prompts/instructions.md`. `{{#mcp}}` and `{{#cli}}` blocks apply only to that tool channel.
           */
          template: z
            .string()
            .trim()
            .min(1)
            .optional()
            .superRefine((template, ctx) => {
              if (template === undefined) return;
              try {
                checkInstructionsTemplate(template);
              } catch (err) {
                ctx.addIssue({
                  code: "custom",
                  message: `prompts.instructions.template: ${String(err instanceof Error ? err.message : err)}`,
                });
              }
            }),
        })
        .default({ enabled: true }),
    })
    .default({ instructions: { enabled: true } }),
  /**
   * How agents reach BotDepot's tools: `mcp` attaches the `botdepot` MCP server to each session;
   * `cli` attaches none and the instructions tell agents to run `botdepot` commands in their shell,
   * for agents without MCP.
   */
  tools: z.enum(["mcp", "cli"]).default("mcp"),
  /** Whether the web UI can start configured agents on the server host, for every browser alike. */
  launch: z
    .object({
      enabled: z.boolean().default(true),
    })
    .default({ enabled: true }),
  /** How the web UI looks and behaves, for every browser. */
  ui: z
    .object({
      /** Light or dark; `system` follows each browser's preference. */
      colorScheme: z.enum(["system", "light", "dark"]).default("system"),
      /** Keys in text fields: `readline` chords, or the browser's own keys. */
      lineEditing: z.enum(["readline", "browser"]).default("readline"),
      /** Default work-trace detail: `folded`, `steps`, or `tools`. */
      workSteps: z.enum(["folded", "steps", "tools"]).default("steps"),
    })
    .default({ colorScheme: "system", lineEditing: "readline", workSteps: "steps" }),
  /** Permission requests BotDepot answers without asking the user. */
  permissions: z
    .object({
      /** MCP tools to allow, as `server/name` patterns where `*` matches within one part. */
      allow: z
        .array(
          z
            .object({
              tool: z
                .string()
                .regex(/^[^/]+\/[^/]+$/, "permissions.allow[].tool must be server/name"),
            })
            .strict(),
        )
        .default([]),
    })
    .default({ allow: [] }),
  /** Team chat limits per host chat, counted from the user's last prompt there. `0` turns one off. */
  teamChat: z
    .object({
      limits: z
        .object({
          /** Posts that wake an agent; posts to the user do not count. */
          posts: z.number().int().min(0).default(16),
          /** Wall-clock minutes. */
          minutes: z.number().int().min(0).default(30),
        })
        .default({ posts: 16, minutes: 30 }),
    })
    .default({ limits: { posts: 16, minutes: 30 } }),
});

export type ListenTlsConfig = Readonly<z.infer<typeof listenTlsSchema>>;
export type ListenConfig = Readonly<z.infer<typeof listenConfigSchema>>;
export type AuthConfig = Readonly<z.infer<typeof authConfigSchema>>;
export type AgentConfig = Readonly<z.infer<typeof agentConfigSchema>>;
export type ToolChannel = AppConfig["tools"];
export type TeamChatLimits = AppConfig["teamChat"]["limits"];
export type AppConfig = Readonly<z.infer<typeof appConfigSchema>>;

export const defaultConfig: AppConfig = appConfigSchema.parse({});

function expandPath(raw: string, baseDir: string): string {
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(baseDir, raw);
}

/** Load and validate the active server configuration from `<configDir>/config.yaml` + optional overrides. */
export function loadConfig(
  overrides: Record<string, unknown> = {},
  overrideConfigDir?: string,
): AppConfig {
  const dir = configDir(overrideConfigDir);
  const file = path.join(dir, "config.yaml");
  let fileData: Record<string, unknown> = {};
  if (existsSync(file)) {
    const parsed = parseYaml(readFileSync(file, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      fileData = parsed as Record<string, unknown>;
    }
  }
  const merged = appConfigSchema.parse({ ...fileData, ...overrides });
  const tls = merged.listen?.tls;
  if (!merged.listen || !tls?.cert || !tls?.key) return merged;
  return {
    ...merged,
    listen: {
      ...merged.listen,
      tls: {
        ...tls,
        cert: expandPath(tls.cert, dir),
        key: expandPath(tls.key, dir),
      },
    },
  };
}
